import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ScriptError } from "../shared/errors.ts";
import type { WorkspaceContext } from "../workspace/context.ts";
import { WorktreeError } from "./errors.ts";

export type TaskModule = typeof import("../task.ts");
export type WorkspaceModule = typeof import("../workspace.ts");
/** The loaded sibling workspace script with this checkout's context. */
export type WorkspaceHandle = { module: WorkspaceModule; context: WorkspaceContext };

/** The sibling workspace script, required only for the workspace location. */
export async function loadWorkspaceModule(): Promise<WorkspaceModule> {
  const url = new URL("../workspace.ts", import.meta.url);
  if (!existsSync(fileURLToPath(url))) {
    throw new WorktreeError("workspace location requires .agentic-toolkit/bin/workspace.ts; rerun agentic-toolkit setup");
  }
  return import(url.href);
}

/** Workspace context (repositories, this checkout's entry), or null for other locations. */
export async function workspaceContext(root: string, local: Record<string, unknown>): Promise<WorkspaceHandle | null> {
  if (local.worktree_location !== "workspace") return null;
  const workspace = await loadWorkspaceModule();
  try {
    return { module: workspace, context: workspace.loadContext(root, local) };
  } catch (error) {
    if (error instanceof ScriptError) throw new WorktreeError(error.message);
    throw error;
  }
}

/** The sibling task script, which writes the task binding. */
export async function loadTaskModule(): Promise<TaskModule> {
  const url = new URL("../task.ts", import.meta.url);
  if (!existsSync(fileURLToPath(url))) {
    throw new WorktreeError("binding a code worktree requires .agentic-toolkit/bin/task.ts; rerun agentic-toolkit setup");
  }
  return import(url.href);
}

/** Run a task script function, mapping its errors to WorktreeError. */
export function taskCall<T>(module: TaskModule, action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof ScriptError) throw new WorktreeError(error.message);
    throw error;
  }
}

/** Run a workspace script function, mapping its errors to WorktreeError. */
export function workspaceCall<T>(handle: WorkspaceHandle, action: (module: WorkspaceModule, context: WorkspaceContext) => T): T {
  try {
    return action(handle.module, handle.context);
  } catch (error) {
    if (error instanceof ScriptError) throw new WorktreeError(error.message);
    throw error;
  }
}
