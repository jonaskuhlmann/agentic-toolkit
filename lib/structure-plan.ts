// Stage 1 of setup (PRD R3-R6, R10, R14): the structure changes that precede any
// toolkit file. Each step is previewed and runs only after approval; a step whose
// result already exists is shown as present and skipped, so a cancelled or failed
// run continues from the structure it left.
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { cloneRepository, initRepository, isRepositoryRoot } from "./git.ts";
import { errorMessage } from "../core/bin/shared/errors.ts";
import { CancelledError } from "./ui/terminal.ts";
import type { Out } from "../core/bin/shared/output.ts";
import type { Spinner } from "./ui/render.ts";
import { DEFAULT_BRANCH, WORKSPACE_FOLDERS } from "./workspace-config.ts";

export const MODES = ["single", "workspace"] as const;
export type Mode = (typeof MODES)[number];

export function isMode(value: unknown): value is Mode {
  return MODES.some((mode) => mode === value);
}

export class StructureError extends Error {
  /** Descriptions of the executed steps. */
  completed: string[];

  constructor(message: string, completed: string[] = []) {
    super(message);
    this.completed = completed;
  }
}

/** A step of stage 1 before it is checked against the disk. */
export type PlannedStep =
  | { kind: "mkdir"; path: string }
  | { kind: "init"; path: string; branch: string }
  | { kind: "clone"; path: string; url: string; branch?: string };

/** A step with its state: present steps already exist and are skipped. */
export type Step = PlannedStep & { present: boolean };

function isEmptyDirectory(path: string): boolean {
  return statSync(path).isDirectory() && readdirSync(path).length === 0;
}

/**
 * A repository step: present when path is a repository root; refused on a non-empty
 * other folder unless its files may stay (single mode: git init beside them, R4).
 */
function repositoryStep(step: PlannedStep, { keepFiles = false }: { keepFiles?: boolean } = {}): Step {
  if (isRepositoryRoot(step.path)) return { ...step, present: true };
  if (!keepFiles && existsSync(step.path) && !isEmptyDirectory(step.path)) {
    throw new StructureError(`${step.path} exists and is not an empty folder or a Git repository; choose another name`);
  }
  return { ...step, present: false };
}

/**
 * Plan the structure for a mode.
 * workspace: <target>, repos/, refs/, worktrees/ and the Primary Repository in
 * repos/<name>/ (git init -b main without a URL, else a clone of primary.branch, or of
 * the remote default branch when it is unset); never a repository
 * at the Workspace Root. single: <target> and git init -b main in the target itself.
 * root of the result is the Primary Repository path.
 */
export function planStructure({
  mode,
  target,
  primary,
}: {
  mode: Mode;
  target: string;
  primary?: { name: string; url?: string; branch?: string };
}): { steps: Step[]; root: string } {
  const folder = (path: string): Step => ({ kind: "mkdir", path, present: existsSync(path) });
  if (mode === "single") {
    return { steps: [folder(target), repositoryStep({ kind: "init", path: target, branch: DEFAULT_BRANCH }, { keepFiles: true })], root: target };
  }
  if (mode !== "workspace") throw new StructureError(`unknown mode: ${mode}`);
  if (!primary?.name) throw new StructureError("missing required value: primary repository name");
  const root = join(target, "repos", primary.name);
  const repository = primary.url
    ? repositoryStep({ kind: "clone", path: root, url: primary.url, branch: primary.branch })
    : repositoryStep({ kind: "init", path: root, branch: DEFAULT_BRANCH });
  return { steps: [folder(target), ...WORKSPACE_FOLDERS.map((name) => folder(join(target, name))), repository], root };
}

function describeAction(step: Step): string {
  switch (step.kind) {
    case "mkdir":
      return `create folder ${step.path}`;
    case "init":
      return `create a new Git repository in ${step.path} (branch ${step.branch})`;
    case "clone":
      return `download ${step.url} into ${step.path}${step.branch ? ` (branch ${step.branch})` : ""}`;
  }
}

/** One preview line per step; present steps are named as kept. */
export function describeStep(step: Step): string {
  const action = describeAction(step);
  if (!step.present) return action;
  return step.kind === "mkdir" ? `already there: ${step.path}` : `already there, kept as is: repository ${step.path}`;
}

/** True when no step needs to run. */
export function isComplete(steps: Step[]): boolean {
  return steps.every((step) => step.present);
}

/** What a clone step needs of a spinner: it stops, and it may run work that Ctrl+C can cancel. */
export type StepSpinner = Pick<Spinner, "stop"> & Partial<Pick<Spinner, "run">>;

/**
 * Run the pending steps in order. A failure throws StructureError naming the
 * failed step and listing the executed ones; nothing is rolled back.
 * Resolves to the descriptions of the executed steps.
 */
export async function executeStructure(
  steps: Step[],
  { spinner, out = () => {} }: { spinner?: (message: string) => StepSpinner; out?: Out } = {},
): Promise<string[]> {
  const completed: string[] = [];
  const fail = (step: Step, detail: string): never => {
    throw new StructureError(`creating folders and repositories stopped: ${describeStep(step)} failed: ${detail}`, completed);
  };
  for (const step of steps) {
    if (step.present) continue;
    if (step.kind === "mkdir") {
      try {
        mkdirSync(step.path, { recursive: true });
      } catch (error) {
        fail(step, errorMessage(error));
      }
    } else if (step.kind === "init") {
      const result = initRepository(step.path, step.branch);
      if (result.status !== 0) fail(step, (result.stderr || result.stdout).trim());
    } else if (step.kind === "clone") {
      const progress = spinner?.(`cloning ${step.url}`);
      const clone = (signal?: AbortSignal) => cloneRepository(step.url, step.path, { branch: step.branch, signal });
      let result;
      try {
        // Ctrl+C during the clone terminates git and cancels like a prompt (R18).
        result = progress?.run ? await progress.run(clone) : await clone();
      } catch (error) {
        if (error instanceof CancelledError) error.completed = [...completed];
        throw error;
      }
      progress?.stop(result.status === 0 ? `cloned ${step.url}` : `clone failed: ${step.url}`, { ok: result.status === 0 });
      if (result.status !== 0) fail(step, (result.stderr || result.stdout).trim() || `git exited with ${result.status}`);
    }
    completed.push(describeStep(step));
    out(`done: ${describeStep(step)}\n`);
  }
  return completed;
}
