// The setup of an installation: settings, plan, approvals, writes.
import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";

import { errorMessage } from "../../core/bin/shared/errors.ts";
import type { Out } from "../../core/bin/shared/output.ts";
import { DEFAULT_INDEX_FILE } from "../../core/bin/workspace.ts";
import { checkIgnore } from "../git.ts";
import { renderNextSteps } from "../next-steps.ts";
import { previewWrite } from "../preview.ts";
import type { Profile } from "../profiles.ts";
import { PROJECT_CONFIG_PATH, projectFor, projectOutputs, readProject } from "../project-config.ts";
import { parseApprovals, parseDeletionApprovals } from "../state/approvals.ts";
import { LOCAL_PATH } from "../state/paths.ts";
import type { Preferences } from "../state/preferences.ts";
import { loadRecord } from "../state/record.ts";
import type { ApplyWrite } from "../state/writes.ts";
import type { Mode } from "../structure-plan.ts";
import { CancelledError } from "../ui/index.ts";
import type { Ui } from "../ui/index.ts";
import {
  WORKSPACE_CONFIG_PATH,
  WORKSPACE_SCRIPT_PATH,
  repositoryPath,
  selfRepository,
  taskOutputs,
  teamWrites,
  workspaceOutputs,
} from "../workspace-config.ts";
import { WORKTREE_IGNORE_CONTENT, repoBootstrapOutputs, worktreeIgnorePath, worktreeOutputs } from "../worktree-config.ts";
import { applyPlan, savePreferences } from "./apply.ts";
import type { SetupArgs } from "./args.ts";
import { CliError } from "./errors.ts";
import { followUpBootstraps, offerInitialCommit, runWorkspaceSync, workspaceHint } from "./follow-up.ts";
import type { InitialCommit } from "./follow-up.ts";
import { ensureIgnores } from "./ignore-rules.ts";
import { worktreeSettings } from "./location.ts";
import { describeOldCalls, findOldCalls } from "./old-calls.ts";
import { samePreferences, updatedPreferencesFor } from "./preferences.ts";
import type { PrimaryEntry } from "./primary.ts";
import type { Progress } from "./progress.ts";
import {
  approveHostSwitch,
  buildPlanOrStop,
  isNoOp,
  previewPlan,
  reportSkipped,
  requestInteractiveApprovals,
  summarizeNewFilesFor,
  summarizePlan,
} from "./review.ts";
import type { SetupPlanOptions } from "./review.ts";
import { sameDirectory } from "./workspace.ts";

/** What a setup needs of its caller: the prompt layer, the output and the write hook (tests inject failures). */
export type SetupIo = { ui: Ui; out?: Out; applyWrite?: ApplyWrite };

/** The caller's io plus what the steps before the setup already settled. */
export type SetupContext = Required<SetupIo> & {
  mode: Mode;
  /** The executed steps of stage 1. */
  structure?: string[];
  /** This run created the repository with git init. */
  initialized?: boolean;
  primaryEntry?: PrimaryEntry | null;
  progress?: Progress | null;
};

/** Settings, plan, approvals and writes of one setup; returns the exit code. */
export async function runSetup(
  root: string,
  profile: Profile,
  preferences: Preferences,
  args: SetupArgs,
  { ui, out, applyWrite, mode, structure = [], initialized = false, primaryEntry = null, progress = null }: SetupContext,
): Promise<number> {
  // The notice opens the output of a setup, so it shows when nothing changes or a conflict stops the run.
  out(describeOldCalls(findOldCalls(root, profile, loadRecord(root))));
  progress?.enter("Settings");
  const worktree = await worktreeSettings(root, profile, preferences, args, ui, out, mode);
  const project = readProject(root);
  const self = worktree?.location === "workspace" ? selfRepository(worktree.workspace.repositories, root, worktree.base) : null;
  // Team settings are written for a Documentation Repo and kept wherever they exist.
  const shared = Boolean(project) || self?.role === "documentation";
  const updatedPreferences = updatedPreferencesFor(preferences, profile.profileId, worktree, shared);
  const preferencesChanged = !samePreferences(preferences, updatedPreferences);
  const rootLayout = worktree?.location === "workspace" && sameDirectory(worktree.base, root);
  // The session map is local too, and every setup installs the hook that writes it: check its rule each time.
  const ignoreContent = ensureIgnores(root, { local: preferencesChanged, rootLayout, indexFile: worktree?.workspace?.indexFile ?? DEFAULT_INDEX_FILE });
  const approvals = parseApprovals(args.approveChange, "setup");
  const deletionApprovals = parseDeletionApprovals(args.approveDelete, "setup");
  // Every setup installs the task status script; every task skill records its state.
  const extraOutputs = taskOutputs();
  if (worktree) for (const [path, content] of worktreeOutputs(worktree.bootstrap)) extraOutputs.set(path, content);
  if (worktree) for (const [path, content] of repoBootstrapOutputs(worktree.repoBootstraps)) extraOutputs.set(path, content);
  if (worktree?.workspace) {
    for (const [path, content] of workspaceOutputs({ indexFile: worktree.workspace.indexFile, repositories: worktree.workspace.repositories })) extraOutputs.set(path, content);
  }
  if (shared) {
    for (const [path, content] of projectOutputs(projectFor(profile.profileId, args.includeOptional, project))) extraOutputs.set(path, content);
  }
  const worktreeIgnore = worktree?.location === "repo" ? worktreeIgnorePath(profile) : null;
  const localWrites: SetupPlanOptions["localWrites"] = worktreeIgnore ? new Map([[worktreeIgnore, WORKTREE_IGNORE_CONTENT]]) : new Map();
  if (worktree?.location === "workspace") {
    // A new Documentation Repo gets its free team area and orientation file once; neither is recorded.
    for (const [path, content] of teamWrites(root, self, worktree.workspace.previous, profile.profileId)) localWrites.set(path, content);
  }
  const planOptions = (): SetupPlanOptions => ({
    approvals, deletionApprovals, ignoreContent, includeOptional: args.includeOptional, extraOutputs, localWrites,
  });
  let plan = buildPlanOrStop(root, profile, planOptions());
  if (isNoOp(plan, preferencesChanged)) {
    out(`Nothing to change: ${plan.proposedRecord.size} managed files are current.\n`);
    if (worktree?.location === "workspace") workspaceHint(root, worktree, out);
    return 0;
  }
  const reviewFollows = !args.nonInteractive && (plan.reviewWrites.length > 0 || plan.reviewDeletions.length > 0);
  // A host switch from the settings menu approves its managed changes together.
  const hostSwitch = Boolean(args.hostSwitch) && !args.nonInteractive;
  progress?.enter("Toolkit files");
  if (hostSwitch) {
    if (reviewFollows) {
      await approveHostSwitch(root, plan, approvals, deletionApprovals, ui, out);
      plan = buildPlanOrStop(root, profile, planOptions());
    }
    out(summarizePlan(plan));
    // The team settings change is committed for everyone: show its exact diff.
    const team = plan.writes.find((write) => write.destination === PROJECT_CONFIG_PATH && write.action !== "unchanged");
    if (team) previewWrite(out, team.destination, team.content, team.before, `team settings ${team.action}`, { colorize: ui.diff });
  } else {
    const hideNew = await summarizeNewFilesFor(plan, args, ui, out);
    previewPlan(plan, out, { reviewFollows, colorize: ui.diff, hideNew });
    if (reviewFollows) {
      await requestInteractiveApprovals(plan, approvals, deletionApprovals, ui, out);
      plan = buildPlanOrStop(root, profile, planOptions());
    }
  }
  reportSkipped(plan, out, args.nonInteractive);
  for (const pending of plan.pending) out(`approval or resolution required: ${pending}\n`);
  if (plan.pending.length) {
    out("Operation stopped before writes; resolve the listed items and rerun.\n");
    return 2;
  }
  if (!args.authorize && (args.nonInteractive || !(await ui.confirm({ message: "Write these toolkit files now?" })))) {
    out(structure.length
      ? `Cancelled; no toolkit files written. The folders and repositories created before stay (${structure.join("; ")}); rerun setup to continue.\n`
      : "Cancelled; no target files written.\n");
    return 2;
  }
  // Clones of repositories whose role changed move between repos/ and refs/ (D6); the
  // sync below rewrites the workspace map.
  const movedToOwn: string[] = [];
  const sourcesToClone = worktree?.location === "workspace" && self?.role === "documentation"
    ? worktree.workspace.repositories
      .filter((entry) => entry.role === "own" && entry !== self && !existsSync(repositoryPath(worktree.base, entry))).map((entry) => entry.name)
    : [];
  applyPlan(root, plan, applyWrite, out);
  if (worktree?.location === "workspace") {
    for (const move of worktree.workspace.roleMoves) {
      try {
        renameSync(move.from, move.to);
      } catch (error) {
        throw new CliError(`${WORKSPACE_CONFIG_PATH} lists the new role of ${move.name}, but its clone could not be moved (${errorMessage(error)}); move ${move.from} to ${move.to} by hand`);
      }
      out(`moved: ${move.from} -> ${move.to}\n`);
      if (move.to.startsWith(join(worktree.base, "repos"))) movedToOwn.push(move.name);
    }
  }
  if (preferencesChanged) savePreferences(root, updatedPreferences);
  if (worktreeIgnore && !checkIgnore(root, `${worktreeIgnore.slice(0, -".gitignore".length)}x`)) {
    throw new CliError(`in-repository worktree directory is not Git-ignored: ${worktreeIgnore}`);
  }
  progress?.enter("Finish");
  out(`Setup complete for ${root}; runtime behavior in ${profile.profileId} was not tested.\n`);
  const written = plan.writes.filter((write) => write.action !== "unchanged").map((write) => write.destination);
  let commit: InitialCommit | null = null;
  if (initialized && written.length) {
    try {
      commit = await offerInitialCommit(root, plan, profile, args, ui, out);
    } catch (error) {
      // Cancelling after the stage 2 approval names what is already done (R18).
      if (error instanceof CancelledError) error.done = [...structure, `toolkit files written to ${root} (not committed)`];
      throw error;
    }
  }
  let failures = 0;
  if (worktree?.location === "workspace") {
    try {
      failures = await runWorkspaceSync(root, out, ui);
    } catch (error) {
      // Ctrl+C during the sync (R18): the applied setup stays; name it and the rerun.
      if (error instanceof CancelledError) {
        error.done = [
          ...structure,
          `toolkit files written to ${root} (${commit?.commit ? `committed: ${commit.commit}` : "not committed"})`,
          `workspace sync interrupted (finished clones stay); rerun: bun ${WORKSPACE_SCRIPT_PATH} sync`,
        ];
      }
      throw error;
    }
  }
  let followUp: string[] = [];
  if (worktree?.location === "workspace" && self?.role === "documentation") {
    followUp = await followUpBootstraps({
      root, profile, worktree, args, ui, out, applyWrite, planOptions, candidates: [...sourcesToClone, ...movedToOwn],
    });
    written.push(...followUp);
  }
  const workspaceRoot = worktree?.location === "workspace" ? worktree.base : null;
  out(renderNextSteps({
    root,
    host: profile.profileId,
    workspaceRoot,
    indexFile: worktree?.workspace?.indexFile,
    commit,
    uncommitted: (!commit?.commit && written.some((path) => path !== LOCAL_PATH)) || followUp.length > 0,
    newSources: worktree?.location === "workspace" && self?.role === "documentation"
      ? [...new Set([...sourcesToClone, ...movedToOwn])].filter((name) => worktree.workspace.repositories.some((entry) => entry.name === name && entry.role === "own"))
      : [],
    worktree: Boolean(worktree),
    localUrl: Boolean(initialized && primaryEntry && self && !primaryEntry.url && self.url === root),
    primaryName: self?.name ?? null,
    primaryRole: self?.role ?? "own",
    failures,
  }));
  return failures || commit?.failed ? 1 : 0;
}
