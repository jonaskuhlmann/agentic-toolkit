// The personal worktree location.
import { join } from "node:path";

import type { Out } from "../../core/bin/shared/output.ts";
import type { RepositoryEntry } from "../../core/bin/workspace/config.ts";
import { expandHome, isWithin, resolveLoose } from "../profiles.ts";
import type { Profile } from "../profiles.ts";
import { WORKTREE_LOCATIONS } from "../state/preferences.ts";
import type { Preferences, WorktreeLocation } from "../state/preferences.ts";
import type { Mode } from "../structure-plan.ts";
import type { Ui } from "../ui/index.ts";
import { describeWorkspace, readWorkspace, selfRepository } from "../workspace-config.ts";
import { WORKTREE_SKILL, readRepoBootstraps, resolveLocation } from "../worktree-config.ts";
import type { Bootstrap } from "../worktree-config.ts";
import type { SetupArgs } from "./args.ts";
import { confirmBootstrap, confirmRepoBootstraps } from "./bootstrap.ts";
import { CliError } from "./errors.ts";
import { valueOr } from "./prompts.ts";
import { sameDirectory, workspaceSettings } from "./workspace.ts";
import type { WorkspaceSettings } from "./workspace.ts";

/** The workspace.json of a setup that does not use the workspace location; it and its script stay as they are. */
export type KeptWorkspace = { kept: true; repositories: RepositoryEntry[]; indexFile: string | undefined };

/** Where the worktrees go: the workspace location carries the workspace settings, the others at most the kept list. */
type Placement =
  | { location: "workspace"; base: string; workspace: WorkspaceSettings }
  | { location: Exclude<WorktreeLocation, "workspace">; base: string | null; workspace: null };

/** The settings of the workspace location, which carry the workspace the setup works with. */
export type WorkspaceWorktree = Extract<WorktreeSettings, { location: "workspace" }>;

/** The worktree location with its base, the bootstrap steps and the workspace the setup works with. */
export type WorktreeSettings = {
  directory: string;
  bootstrap: Bootstrap;
  repoBootstraps: Map<string, Bootstrap | null>;
} & (
  | { location: "workspace"; base: string; workspace: WorkspaceSettings }
  | { location: Exclude<WorktreeLocation, "workspace">; base: string | null; workspace: KeptWorkspace | null }
);

const LOCATION_HINTS: Record<WorktreeLocation, string> = {
  repo: "inside the repository, in a folder Git ignores",
  home: "in a folder under your home directory",
  custom: "in a folder you choose",
  workspace: "in the worktrees/ folder of your team workspace",
};

/** Ask the personal worktree location; single mode offers no workspace location (R1). */
async function promptLocation(ui: Ui, nonInteractive: boolean, mode: Mode): Promise<WorktreeLocation> {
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
export async function worktreeSettings(
  root: string,
  profile: Profile,
  preferences: Preferences,
  args: SetupArgs,
  ui: Ui,
  out: Out,
  mode: Mode,
): Promise<WorktreeSettings | null> {
  if (!args.includeOptional.includes(WORKTREE_SKILL)) return null;
  const workspaceFlags = args.workspaceRoot !== undefined || args.workspaceRepo.length > 0 ||
    Boolean(args.removeWorkspaceRepo?.length) || Boolean(args.addRepositories?.length) || args.primaryRole !== undefined ||
    args.workspaceIndexFile !== undefined;
  // An explicit single mode leaves a saved workspace location behind.
  const saved = mode === "single" && preferences.worktree_location === "workspace" ? undefined : preferences.worktree_location;
  const location = args.worktreeLocation
    ?? (args.worktreeBase ? "custom" : workspaceFlags ? "workspace" : saved)
    ?? (await promptLocation(ui, args.nonInteractive, mode));
  let placement: Placement;
  if (location === "workspace") {
    const workspace = await workspaceSettings(root, preferences, args, ui, out);
    placement = { location, base: workspace.root, workspace };
  } else if (location === "custom") {
    const saved = preferences.worktree_location === "custom" ? preferences.worktree_base : undefined;
    const given = await valueOr(args.worktreeBase || saved || undefined, "custom worktree base", args.nonInteractive,
      () => ui.input({ message: "custom worktree base" }));
    const base = resolveLoose(expandHome(given));
    if (isWithin(base, root)) throw new CliError("custom worktree base must be outside the target working tree");
    placement = { location, base, workspace: null };
  } else {
    if (args.worktreeBase) throw new CliError("--worktree-base applies only to --worktree-location custom");
    placement = { location, base: null, workspace: null };
  }
  const { base, workspace } = placement;
  const self = workspace ? selfRepository(workspace.repositories, root, workspace.root) : undefined;
  const repository = self?.name;
  const directory = resolveLocation({ root, worktreesDir: profile.worktreesDir, location, base, repository });
  const rootLayout = workspace !== null && sameDirectory(workspace.root, root);
  if (location !== "repo" && !rootLayout && isWithin(resolveLoose(directory), root)) {
    throw new CliError(`worktree location ${location} resolves inside the target working tree: ${directory}`);
  }
  // The documentation repository never gets a task worktree; only its code repositories do.
  out(workspace && self?.role === "documentation"
    ? `Worktree location: workspace (${join(workspace.root, "worktrees")}/<repository>/<slug>; ` +
      `code repositories only: worktree.ts <slug> --repo <repository>)\n`
    : `Worktree location: ${location} (${directory}/<slug>)\n`);
  if (workspace) out(describeWorkspace(workspace.root, root, workspace.repositories, workspace.indexFile));
  const bootstrap = await confirmBootstrap(root, args, ui, out);
  if (placement.location === "workspace") {
    // The code repositories' bootstrap steps belong to a documentation workspace.
    const repoBootstraps = self?.role === "documentation"
      ? await confirmRepoBootstraps(root, placement.workspace, args, ui, out)
      : new Map<string, Bootstrap>();
    return { ...placement, directory, bootstrap, repoBootstraps };
  }
  // Another location keeps an existing shared workspace.json and its script as they
  // are, so a teammate's personal location choice never proposes deleting them; for the
  // same reason it keeps existing files of the code repositories unchanged.
  const kept = readWorkspace(root);
  const repoBootstraps = readRepoBootstraps(root);
  return {
    ...placement, directory, bootstrap, repoBootstraps,
    workspace: kept && { kept: true, repositories: kept.repositories, indexFile: kept.index_file },
  };
}
