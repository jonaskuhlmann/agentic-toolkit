// Stage 1: the folders and repositories of a new target.
import type { Out } from "../../core/bin/shared/output.ts";
import { StructureError, describeStep, executeStructure, isComplete, planStructure } from "../structure-plan.ts";
import type { Mode } from "../structure-plan.ts";
import type { TargetState } from "../target-state.ts";
import type { Ui } from "../ui/index.ts";
import type { CliArgs } from "./args.ts";
import { CliError } from "./errors.ts";
import type { PrimaryEntry } from "./primary.ts";

/** What stage 1 produced: the Primary Repository root and the executed steps. */
export type StructureResult = { root: string; completed: string[]; initialized: boolean; cloned: boolean };

/**
 * Stage 1 (R10): preview the structure, ask for approval, execute. Returns the
 * Primary Repository root, the executed steps and whether this run created the
 * repository with git init, or null when not approved.
 */
export async function runStructure(
  state: TargetState,
  mode: Mode,
  primary: PrimaryEntry | undefined,
  args: CliArgs,
  ui: Ui,
  out: Out,
): Promise<StructureResult | null> {
  let planned;
  try {
    planned = planStructure({ mode, target: state.target, primary });
  } catch (error) {
    if (error instanceof StructureError) throw new CliError(error.message);
    throw error;
  }
  const { steps, root } = planned;
  if (isComplete(steps)) {
    out(`Folders and repositories: already in place (${root})\n`);
    return { root, completed: [], initialized: false, cloned: false };
  }
  const lines = steps.map(describeStep);
  if (state.kind === "folder") lines.push(`existing files in ${state.target} stay unchanged`);
  ui.box(lines, { title: "Folders and repositories to create" });
  if (!args.authorize && (args.nonInteractive || !(await ui.confirm({ message: "Create these folders and repositories?" })))) {
    out(args.nonInteractive
      ? "Creating folders and repositories requires approval: rerun with --authorize. Nothing created.\n"
      : "Cancelled; nothing created.\n");
    return null;
  }
  try {
    const completed = await executeStructure(steps, { spinner: ui.spinner, out });
    // The first-commit offer (R11) applies only to a repository this run created.
    const initialized = steps.some((step) => step.kind === "init" && !step.present && step.path === root);
    const cloned = steps.some((step) => step.kind === "clone" && !step.present && step.path === root);
    return { root, completed, initialized, cloned };
  } catch (error) {
    if (!(error instanceof StructureError)) throw error;
    throw new CliError([
      error.message,
      "  No toolkit files were written.",
      error.completed.length ? `  Created and kept: ${error.completed.join("; ")}` : "  Nothing was created.",
      "  Fix the cause and rerun setup; the existing structure is reused.",
    ].join("\n"));
  }
}
