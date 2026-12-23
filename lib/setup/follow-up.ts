// After the writes: first commit, workspace sync, bootstrap of new clones.
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { Out } from "../../core/bin/shared/output.ts";
import { checkIgnore, commitPaths } from "../git.ts";
import type { InstallPlan } from "../install-plan.ts";
import { runProcess } from "../process.ts";
import type { ProcessResult } from "../process.ts";
import type { Profile } from "../profiles.ts";
import { resolveDestination } from "../state/paths.ts";
import type { ApplyWrite } from "../state/writes.ts";
import type { Ui } from "../ui/index.ts";
import { WORKSPACE_SCRIPT_PATH, planFolders, planRepositories } from "../workspace-config.ts";
import { readRepoBootstraps, repoBootstrapOutputs } from "../worktree-config.ts";
import { applyPlan } from "./apply.ts";
import type { CliArgs } from "./args.ts";
import { confirmRepoBootstraps } from "./bootstrap.ts";
import type { WorkspaceWorktree } from "./location.ts";
import { buildPlanOrStop, isNoOp, previewPlan, requestInteractiveApprovals, summarizeNewFilesFor } from "./review.ts";
import type { SetupPlanOptions } from "./review.ts";

/** What followUpBootstraps needs of the setup that ran before it. */
type FollowUpOptions = {
  root: string;
  profile: Profile;
  worktree: WorkspaceWorktree;
  args: CliArgs;
  ui: Ui;
  out: Out;
  applyWrite: ApplyWrite;
  planOptions: () => SetupPlanOptions;
  candidates: string[];
};

/** The first commit of a repository that setup created: the commit made or why it failed. */
export type InitialCommit = { commit?: string | null; message?: string; failed?: string };

/**
 * Bootstrap steps of source repositories whose clone appeared in this run (cloned by the
 * sync or moved to repos/): proposed after the sync, stored through one follow-up plan
 * that contains only these files and gets the usual preview and approval. Repositories
 * with a stored file are skipped; nothing is stored unconfirmed.
 * Resolves to the destinations written.
 */
export async function followUpBootstraps(
  { root, profile, worktree, args, ui, out, applyWrite, planOptions, candidates }: FollowUpOptions,
): Promise<string[]> {
  const stored = readRepoBootstraps(root);
  const names = candidates.filter((name) => !stored.has(name)
    && worktree.workspace.repositories.some((entry) => entry.name === name && entry.role === "own"));
  if (!names.length) return [];
  const added = await confirmRepoBootstraps(root, worktree.workspace, args, ui, out, names);
  if (!added.size) return [];
  const options = planOptions();
  const extraOutputs = new Map(options.extraOutputs);
  for (const [path, content] of repoBootstrapOutputs(added)) extraOutputs.set(path, content);
  const followOptions = { ...options, extraOutputs, ignoreContent: null, localWrites: new Map() };
  let plan = buildPlanOrStop(root, profile, followOptions);
  if (isNoOp(plan, false)) return [];
  const reviewFollows = !args.nonInteractive && (plan.reviewWrites.length > 0 || plan.reviewDeletions.length > 0);
  const changedOf = (value: InstallPlan) => ({ ...value, writes: value.writes.filter((write) => write.action !== "unchanged") });
  const hideNew = await summarizeNewFilesFor(changedOf(plan), args, ui, out);
  previewPlan(changedOf(plan), out, { reviewFollows, colorize: ui.diff, hideNew });
  if (reviewFollows) {
    await requestInteractiveApprovals(plan, followOptions.approvals, followOptions.deletionApprovals, ui, out);
    plan = buildPlanOrStop(root, profile, followOptions);
  }
  const changed = changedOf(plan);
  if (plan.pending.length) {
    for (const pending of plan.pending) out(`approval or resolution required: ${pending}\n`);
    out("Bootstrap steps not stored; resolve the listed items and rerun.\n");
    return [];
  }
  if (!args.authorize && (args.nonInteractive || !(await ui.confirm({ message: "Write these toolkit files now?" })))) {
    out("Bootstrap steps not stored.\n");
    return [];
  }
  applyPlan(root, plan, applyWrite, out);
  return changed.writes.map((write) => write.destination);
}

/** Commit message of the first-commit offer (R11). */
function initialCommitMessage(profile: Profile): string {
  return `Add agentic-toolkit setup for ${profile.profileId}`;
}

/**
 * Offer committing the written toolkit files as the first commit of a repository
 * that this run created with git init (R11). The commit is limited to the toolkit
 * paths that are not Git-ignored; it needs its own approval (--initial-commit or
 * an interactive yes). Returns the commit, a failure, or null when declined.
 */
export async function offerInitialCommit(
  root: string,
  plan: InstallPlan,
  profile: Profile,
  args: CliArgs,
  ui: Ui,
  out: Out,
): Promise<InitialCommit | null> {
  const paths = [...new Set(plan.writes.map((write) => write.destination))]
    .filter((path) => existsSync(resolveDestination(root, path)) && !checkIgnore(root, path))
    .sort();
  if (!paths.length) return null;
  const message = initialCommitMessage(profile);
  const tops = [...new Set(paths.map((path) => (path.includes("/") ? `${path.split("/")[0]}/` : path)))];
  ui.box([
    `git commit -m "${message}"`,
    `${paths.length} toolkit files: ${tops.join(", ")}`,
    "other files in the repository are not committed",
  ], { title: "First commit" });
  const approved = args.initialCommit ||
    (!args.nonInteractive && await ui.confirm({ message: "Create this first commit?" }));
  if (!approved) {
    out(args.nonInteractive ? "First commit not created (pass --initial-commit to approve it).\n" : "First commit not created.\n");
    return null;
  }
  const result = commitPaths(root, paths, message);
  if (result.status !== 0) {
    out(`First commit failed: ${result.detail}\n`);
    return { failed: result.detail };
  }
  out(`First commit created: ${result.commit}\n`);
  return { commit: result.commit, message };
}

/** After an unchanged rerun, name a pending workspace sync instead of running it. */
export function workspaceHint(root: string, worktree: WorkspaceWorktree, out: Out): void {
  const pending = planFolders(worktree.base).length ||
    planRepositories(worktree.base, root, worktree.workspace.repositories).some(({ action }) => action === "clone");
  if (pending) out(`Workspace folders or clones are missing; run: bun ${WORKSPACE_SCRIPT_PATH} sync\n`);
}

/**
 * Run the installed workspace script once after an approved workspace setup: it creates
 * the folders, clones the listed repositories, fast-forwards existing clones and writes
 * INDEX.md. Returns nonzero when a repository could not be synced. On a terminal a
 * spinner runs and the script's lines appear as they arrive; plain output prints them
 * when the script ends. Ctrl+C terminates the script and throws CancelledError (R18).
 */
export async function runWorkspaceSync(root: string, out: Out, ui: Ui): Promise<number> {
  out(`Workspace sync: bun ${WORKSPACE_SCRIPT_PATH} sync\n`);
  const command = [join(root, ...WORKSPACE_SCRIPT_PATH.split("/")), "sync"];
  const sync = (signal: AbortSignal | undefined, onOutput?: (chunk: string) => void) => runProcess(process.execPath, command, { cwd: root, signal, onStdout: onOutput, onStderr: onOutput });
  let result: ProcessResult;
  if (ui?.tty) {
    const progress = ui.spinner("syncing the workspace");
    let partial = "";
    const onOutput = (chunk: string) => {
      partial += chunk;
      const end = partial.lastIndexOf("\n");
      if (end < 0) return;
      progress.log(partial.slice(0, end + 1));
      partial = partial.slice(end + 1);
    };
    result = await progress.run((signal) => sync(signal, onOutput));
    if (partial) progress.log(`${partial}\n`);
    const ok = !result.error && result.status === 0;
    progress.stop(ok ? "workspace sync finished" : "workspace sync did not complete", { ok });
  } else {
    const interruptible = ui?.interruptible ?? ((work: (signal?: AbortSignal) => Promise<ProcessResult>) => work());
    result = await interruptible((signal) => sync(signal));
    if (result.stdout) out(result.stdout);
    if (result.stderr) out(result.stderr);
  }
  if (result.error || result.status !== 0) {
    out(`Setup files were applied, but the workspace sync did not complete; resolve the reported repositories and rerun: bun ${WORKSPACE_SCRIPT_PATH} sync\n`);
    return 1;
  }
  return 0;
}
