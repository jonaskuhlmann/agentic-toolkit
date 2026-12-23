// Worktree bootstrap steps of the repository and its code repositories.
import { existsSync } from "node:fs";

import type { Out } from "../../core/bin/shared/output.ts";
import type { RepositoryEntry } from "../../core/bin/workspace/config.ts";
import type { Ui } from "../ui/index.ts";
import { repositoryPath } from "../workspace-config.ts";
import {
  WORKTREE_CONFIG_PATH,
  describeBootstrap,
  detectBootstrap,
  readBootstrap,
  readRepoBootstraps,
  repoBootstrapPath,
  validateBootstrap,
} from "../worktree-config.ts";
import type { Bootstrap } from "../worktree-config.ts";
import type { CliArgs, SetupArgs } from "./args.ts";

const NO_BOOTSTRAP: Bootstrap = Object.freeze({ copy: [], commands: [] });

/**
 * Resolve the bootstrap steps stored in shared .agentic-toolkit/worktree.json.
 * --worktree-copy / --worktree-command each replace only their own list; an absent
 * flag keeps the existing list, or stores none on first setup (detected steps are
 * never stored unconfirmed). Without flags an existing configuration is kept
 * without a question; only first setup asks to confirm the detected proposal.
 */
export async function confirmBootstrap(root: string, args: SetupArgs, ui: Ui, out: Out): Promise<Bootstrap> {
  // Steps confirmed in the rerun menu's "change settings" replace the stored ones.
  if (args.bootstrapOverride) return args.bootstrapOverride;
  const existing = readBootstrap(root);
  if (args.worktreeCopy.length || args.worktreeCommand.length) {
    const base = existing ?? NO_BOOTSTRAP;
    const given = validateBootstrap({
      copy: args.worktreeCopy.length ? [...new Set(args.worktreeCopy)] : base.copy,
      commands: args.worktreeCommand.length ? args.worktreeCommand : base.commands,
    });
    out(`Worktree bootstrap steps (from --worktree-copy / --worktree-command):\n${describeBootstrap(given)}`);
    return given;
  }
  if (existing) {
    const list = (items: string[]) => (items.length ? items.join(", ") : "none");
    out(`Worktree bootstrap: keeping ${WORKTREE_CONFIG_PATH} (copy: ${list(existing.copy)}; commands: ${list(existing.commands)})\n`);
    return existing;
  }
  const proposal = detectBootstrap(root);
  if (isEmptyBootstrap(proposal)) {
    // Nothing to confirm: no question, nothing stored.
    out("Worktree bootstrap: no worktree bootstrap steps detected; none stored " +
      "(add them later with --worktree-copy / --worktree-command or the settings menu)\n");
    return NO_BOOTSTRAP;
  }
  out(`Worktree bootstrap proposal (detected in the repository):\n${describeBootstrap(proposal)}`);
  if (args.nonInteractive) {
    if (proposal.copy.length || proposal.commands.length) {
      out("Detected steps are not stored without confirmation; confirm them interactively or pass --worktree-copy / --worktree-command.\n");
    }
    return NO_BOOTSTRAP;
  }
  return askBootstrap(proposal, ui, out);
}

export const isEmptyBootstrap = (config: Bootstrap): boolean => !config.copy.length && !config.commands.length;

/**
 * Bootstrap steps of each own (code) repository of a documentation workspace, stored
 * in the documentation repository as worktree-repos/<name>.json. An existing file is
 * kept without a question. Without one, steps detected in the repository's clone are
 * proposed like the Primary Repository's (a clone appears only after the sync, so the
 * follow-up after the sync proposes the steps of repositories added in the same run);
 * nothing is stored unconfirmed. Files of repositories no longer listed as own are left out. With
 * `only`, just those repositories are looked at (the follow-up after a sync).
 */
export async function confirmRepoBootstraps(
  root: string,
  workspace: { root: string; repositories: RepositoryEntry[] },
  args: CliArgs,
  ui: Ui,
  out: Out,
  only: string[] | null = null,
): Promise<Map<string, Bootstrap>> {
  const existing = readRepoBootstraps(root);
  const configs = new Map<string, Bootstrap>();
  const list = (items: string[]) => (items.length ? items.join(", ") : "none");
  for (const entry of workspace.repositories.filter((item) => item.role === "own" && (!only || only.includes(item.name)))) {
    const path = repoBootstrapPath(entry.name);
    const kept = existing.get(entry.name);
    if (kept) {
      out(`Worktree bootstrap for ${entry.name}: keeping ${path} (copy: ${list(kept.copy)}; commands: ${list(kept.commands)})\n`);
      configs.set(entry.name, kept);
      continue;
    }
    const clone = repositoryPath(workspace.root, entry);
    if (!existsSync(clone)) continue;
    const proposal = detectBootstrap(clone);
    if (isEmptyBootstrap(proposal)) continue;
    out(`Worktree bootstrap proposal for ${entry.name} (detected in ${clone}):\n${describeBootstrap(proposal)}`);
    if (args.nonInteractive) {
      out(`Detected steps are not stored without confirmation; confirm them in an interactive run, or write ${path}.\n`);
      continue;
    }
    const confirmed = await askBootstrap(proposal, ui, out);
    if (!isEmptyBootstrap(confirmed)) configs.set(entry.name, confirmed);
  }
  return configs;
}

/** Ask to store, edit or drop the proposed bootstrap steps; returns the confirmed steps. */
export async function askBootstrap(proposal: Bootstrap, ui: Ui, out: Out): Promise<Bootstrap> {
  const answer = await ui.select({
    message: "Prepare new working copies with these steps?",
    choices: [
      { value: "yes", key: "y", label: "yes, use these steps" },
      { value: "edit", key: "e", label: "edit the steps" },
      { value: "no", key: "n", label: "no, prepare nothing" },
    ],
    initial: "yes",
    plain: "Prepare new working copies with these steps? [y]es / [e]dit / [n]o, prepare nothing: ",
    fallback: "no",
  });
  if (answer === "yes") return proposal;
  if (answer !== "edit") return NO_BOOTSTRAP;
  return editBootstrap(ui, out);
}

/** Ask the bootstrap steps one by one; returns the confirmed steps. */
export async function editBootstrap(ui: Ui, out: Out): Promise<Bootstrap> {
  const copy = [...new Set((await ui.input({ message: "files to copy, comma-separated", optional: true, hint: "blank for none" }))
    .split(",").map((item) => item.trim()).filter(Boolean))];
  const commands = await ui.editList({ message: (index) => `command ${index} to run in new worktrees` });
  const confirmed = validateBootstrap({ copy, commands });
  out(`Confirmed bootstrap steps:\n${describeBootstrap(confirmed)}`);
  return confirmed;
}
