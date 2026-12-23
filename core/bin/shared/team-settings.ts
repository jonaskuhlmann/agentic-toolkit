import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ScriptError, errorMessage } from "./errors.ts";
import { isObject } from "./files.ts";

/** Parse a team settings file of .agentic-toolkit/, or null when it does not exist. */
export function readSetting(root: string, name: string): unknown {
  const path = join(root, ".agentic-toolkit", name);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ScriptError(`cannot read .agentic-toolkit/${name}: ${errorMessage(error)}`);
  }
}

/** The task branch prefix: branch_prefix of .agentic-toolkit/project.json, else empty. */
export function branchPrefix(root: string): string {
  const project = readSetting(root, "project.json");
  if (project === null) return "";
  if (!isObject(project) || typeof project.branch_prefix !== "string") {
    throw new ScriptError(".agentic-toolkit/project.json must hold branch_prefix as a string");
  }
  return project.branch_prefix;
}

// Host directory of in-repository worktrees; matches profiles/<host>/profile.json worktrees_dir.
export const HOST_DIRS: Readonly<Record<string, string>> = { "claude-code": ".claude", "copilot-vscode": ".github", "codex-cli": ".codex" };
