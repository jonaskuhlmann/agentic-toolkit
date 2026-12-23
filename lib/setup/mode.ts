// Single repository or team workspace.
import { CliError } from "./errors.ts";

const MODE_HINTS = {
  workspace: "recommended: one folder for your whole team with a Documentation Repo, source code and read-only references",
  single: "advanced: the toolkit lives in this one repository only",
};
/** Mode choices in display order: the team workspace first (D2). */
const MODE_CHOICES = ["workspace", "single"];
const MODE_LABELS = { workspace: "Team workspace (recommended)", single: "Single repository (advanced)" };

/** The mode a flag fixes or implies; undefined when no flag decides it. */
export function flagMode(args) {
  if (args.mode) return args.mode;
  const workspace = args.worktreeLocation === "workspace" || args.workspaceRoot !== undefined || args.workspaceRepo.length > 0 ||
    args.removeWorkspaceRepo?.length > 0 || args.workspaceIndexFile !== undefined ||
    args.primaryRepo !== undefined || args.primaryName !== undefined || args.primaryRole !== undefined;
  if (workspace) return "workspace";
  if (args.noWorktree || args.worktreeBase !== undefined || args.worktreeLocation !== undefined) return "single";
  return undefined;
}

/**
 * Resolve the mode (R1). A repository target keeps a saved location without a
 * question and proposes single, or workspace when it lies in <workspace>/repos/;
 * a target without a repository needs an answer (R4: also for a non-empty folder).
 */
export async function resolveMode(state, root, args, preferences, ui) {
  const fixed = flagMode(args);
  if (fixed) return fixed;
  const repository = Boolean(root);
  if (repository && preferences.worktree_location) return preferences.worktree_location === "workspace" ? "workspace" : "single";
  if (args.nonInteractive) {
    if (repository) return "single";
    throw new CliError("missing required value: mode (pass --mode single|workspace)");
  }
  const initial = repository
    ? (state.workspaceRoot ? "workspace" : "single")
    : (state.repositories?.length ? "workspace" : undefined);
  return ui.select({
    message: "How do you want to set up?",
    choices: MODE_CHOICES.map((value) => ({ value, label: MODE_LABELS[value], hint: MODE_HINTS[value] })),
    initial,
    unsupported: "mode",
  });
}
