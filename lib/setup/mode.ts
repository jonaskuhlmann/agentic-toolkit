// Single repository or team workspace.
import type { Preferences } from "../state/preferences.ts";
import type { Mode } from "../structure-plan.ts";
import type { TargetState } from "../target-state.ts";
import type { Ui } from "../ui/index.ts";
import type { CliArgs } from "./args.ts";
import { CliError } from "./errors.ts";

const MODE_HINTS: Record<Mode, string> = {
  workspace: "recommended: one folder for your whole team with a Documentation Repo, source code and read-only references",
  single: "advanced: the toolkit lives in this one repository only",
};
/** Mode choices in display order: the team workspace first (D2). */
const MODE_CHOICES: Mode[] = ["workspace", "single"];
const MODE_LABELS: Record<Mode, string> = { workspace: "Team workspace (recommended)", single: "Single repository (advanced)" };

/** The mode a flag fixes or implies; undefined when no flag decides it. */
export function flagMode(args: CliArgs): Mode | undefined {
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
export async function resolveMode(
  state: TargetState,
  root: string | null | undefined,
  args: CliArgs,
  preferences: Preferences,
  ui: Ui,
): Promise<Mode> {
  const fixed = flagMode(args);
  if (fixed) return fixed;
  const repository = Boolean(root);
  if (repository && preferences.worktree_location) return preferences.worktree_location === "workspace" ? "workspace" : "single";
  if (args.nonInteractive) {
    if (repository) return "single";
    throw new CliError("missing required value: mode (pass --mode single|workspace)");
  }
  const initial = repository
    ? ("workspaceRoot" in state && state.workspaceRoot ? "workspace" : "single")
    : ("repositories" in state && state.repositories.length ? "workspace" : undefined);
  return ui.select({
    message: "How do you want to set up?",
    choices: MODE_CHOICES.map((value) => ({ value, label: MODE_LABELS[value], hint: MODE_HINTS[value] })),
    initial,
    unsupported: "mode",
  });
}
