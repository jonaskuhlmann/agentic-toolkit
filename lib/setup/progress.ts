// The step header of a setup.
import type { Ui } from "../ui/index.ts";

/** Progress labels of a setup on a target without an installation (R18). */
export const SETUP_STEPS = ["Host", "Mode", "Documentation Repo", "Structure", "Settings", "Toolkit files", "Finish"];
/** A clone from --primary-repo asks the host after stage 1 (a joined project.json may decide it). */
export const DEFERRED_HOST_STEPS = ["Mode", "Documentation Repo", "Structure", "Host", "Settings", "Toolkit files", "Finish"];

/** Reports the step a setup has reached; ui.step prints only on a terminal. */
export type Progress = { skip(...names: string[]): void; enter(label: string): void };

/**
 * Progress header over a list of step labels (R18; ui.step prints only on a
 * terminal). Labels that do not apply are skipped before they are reached, so the
 * total stays exact; entering a label that is not listed prints nothing.
 */
export function createProgress(ui: Ui, labels: readonly string[]): Progress {
  const steps = [...labels];
  return {
    skip(...names: string[]) {
      for (const name of names) {
        const index = steps.indexOf(name);
        if (index >= 0) steps.splice(index, 1);
      }
    },
    enter(label: string) {
      const index = steps.indexOf(label);
      if (index >= 0) ui.step?.(index + 1, steps.length, label);
    },
  };
}
