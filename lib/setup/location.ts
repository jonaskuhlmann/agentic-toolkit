// The personal worktree location.
import { join } from "node:path";

import { expandHome, isWithin, resolveLoose } from "../profiles.ts";
import { describeWorkspace, readWorkspace, selfRepository } from "../workspace-config.ts";
import { WORKTREE_LOCATIONS, WORKTREE_SKILL, readRepoBootstraps, resolveLocation } from "../worktree-config.ts";
import { confirmBootstrap, confirmRepoBootstraps } from "./bootstrap.ts";
import { CliError } from "./errors.ts";
import { valueOr } from "./prompts.ts";
import { sameDirectory, workspaceSettings } from "./workspace.ts";

const LOCATION_HINTS = {
  repo: "inside the repository, in a folder Git ignores",
  home: "in a folder under your home directory",
  custom: "in a folder you choose",
  workspace: "in the worktrees/ folder of your team workspace",
};

/** Ask the personal worktree location; single mode offers no workspace location (R1). */
async function promptLocation(ui, nonInteractive, mode) {
  if (nonInteractive) return "repo";
  const locations = mode === "single" ? WORKTREE_LOCATIONS.filter((value) => value !== "workspace") : WORKTREE_LOCATIONS;
  return ui.select({
    message: "Where should task working copies go?",
    choices: locations.map((value) => ({ value, hint: LOCATION_HINTS[value] })),
    initial: "repo",
  });
}

/**
 * Resolve location, base and bootstrap steps for optional setup-worktree; null without it.
 * The location and base are personal (local.json); bootstrap steps are shared.
 */
export async function worktreeSettings(root, profile, preferences, args, ui, out, mode) {
  if (!args.includeOptional.includes(WORKTREE_SKILL)) return null;
  const workspaceFlags = args.workspaceRoot !== undefined || args.workspaceRepo.length > 0 ||
    Boolean(args.removeWorkspaceRepo?.length) || Boolean(args.addRepositories?.length) || args.primaryRole !== undefined ||
    args.workspaceIndexFile !== undefined;
  // An explicit single mode leaves a saved workspace location behind.
  const saved = mode === "single" && preferences.worktree_location === "workspace" ? undefined : preferences.worktree_location;
  const location = args.worktreeLocation
    ?? (args.worktreeBase ? "custom" : workspaceFlags ? "workspace" : saved)
    ?? (await promptLocation(ui, args.nonInteractive, mode));
  let base = null;
  let workspace = null;
  if (location === "workspace") {
    workspace = await workspaceSettings(root, preferences, args, ui, out);
    base = workspace.root;
  } else if (location === "custom") {
    const saved = preferences.worktree_location === "custom" ? preferences.worktree_base : undefined;
    const given = await valueOr(args.worktreeBase || saved, "custom worktree base", args.nonInteractive,
      () => ui.input({ message: "custom worktree base" }));
    base = resolveLoose(expandHome(given));
    if (isWithin(base, root)) throw new CliError("custom worktree base must be outside the target working tree");
  } else if (args.worktreeBase) {
    throw new CliError("--worktree-base applies only to --worktree-location custom");
  }
  const self = workspace ? selfRepository(workspace.repositories, root, workspace.root) : undefined;
  const repository = self?.name;
  const directory = resolveLocation({ root, worktreesDir: profile.worktreesDir, location, base, repository });
  const rootLayout = Boolean(workspace) && sameDirectory(workspace.root, root);
  if (location !== "repo" && !rootLayout && isWithin(resolveLoose(directory), root)) {
    throw new CliError(`worktree location ${location} resolves inside the target working tree: ${directory}`);
  }
  // The documentation repository never gets a task worktree; only its code repositories do.
  out(self?.role === "documentation"
    ? `Worktree location: workspace (${join(workspace.root, "worktrees")}/<repository>/<slug>; ` +
      `code repositories only: worktree.ts <slug> --repo <repository>)\n`
    : `Worktree location: ${location} (${directory}/<slug>)\n`);
  if (workspace) out(describeWorkspace(workspace.root, root, workspace.repositories, workspace.indexFile));
  const bootstrap = await confirmBootstrap(root, args, ui, out);
  // Another location keeps an existing shared workspace.json and its script as they
  // are, so a teammate's personal location choice never proposes deleting them.
  const kept = workspace ? null : readWorkspace(root);
  // The code repositories' bootstrap steps belong to a documentation workspace; another
  // location keeps existing files unchanged for the same reason.
  const documentation = self?.role === "documentation";
  const repoBootstraps = workspace
    ? (documentation ? await confirmRepoBootstraps(root, workspace, args, ui, out) : new Map())
    : readRepoBootstraps(root);
  return {
    location, base, directory, bootstrap, repoBootstraps,
    workspace: workspace ?? (kept && { kept: true, repositories: kept.repositories, indexFile: kept.index_file }),
  };
}
