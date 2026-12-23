// Personal preferences in .agentic-toolkit/local.json (Git-ignored).
import { existsSync, lstatSync } from "node:fs";
import { isAbsolute } from "node:path";

import { isObject } from "../../core/bin/shared/files.ts";
import { InvalidRecord } from "./errors.ts";
import { LOCAL_PATH, resolveDestination } from "./paths.ts";
import { readJsonFile } from "./strict-json.ts";

export const WORKTREE_LOCATIONS = ["repo", "home", "custom", "workspace"] as const;
export type WorktreeLocation = (typeof WORKTREE_LOCATIONS)[number];

export type Preferences = {
  host?: string;
  worktree_location?: WorktreeLocation;
  worktree_base?: string | null;
  workspace_root?: string;
};

export function isWorktreeLocation(value: unknown): value is WorktreeLocation {
  return WORKTREE_LOCATIONS.some((location) => location === value);
}

/**
 * Load .agentic-toolkit/local.json. Allowed keys: nonempty `host`, `worktree_location`
 * (repo | home | custom | workspace), `worktree_base` (a nonempty path, or null unless
 * custom) and `workspace_root` (an absolute path, required for the workspace location).
 */
export function loadLocalPreferences(root: string): Preferences {
  const path = resolveDestination(root, LOCAL_PATH);
  if (!existsSync(path)) return {};
  if (!lstatSync(path).isFile()) throw new InvalidRecord("local preferences must be a regular file");
  const values = readJsonFile(path, "local preferences");
  if (!isObject(values)) throw new InvalidRecord("local preferences must be an object");
  const preferences: Preferences = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === "host" && typeof value === "string" && value) preferences.host = value;
    else if (key === "worktree_location" && isWorktreeLocation(value)) preferences.worktree_location = value;
    else if (key === "worktree_base" && (value === null || (typeof value === "string" && value))) preferences.worktree_base = value;
    else if (key === "workspace_root" && typeof value === "string" && isAbsolute(value)) preferences.workspace_root = value;
    else {
      throw new InvalidRecord(
        "local preferences may contain only nonempty host, worktree_location (repo, home, custom or workspace), " +
          "worktree_base and absolute workspace_root values",
      );
    }
  }
  if (preferences.worktree_location === "custom" && typeof preferences.worktree_base !== "string") {
    throw new InvalidRecord("custom worktree location requires a worktree_base path");
  }
  if (preferences.worktree_location === "workspace" && typeof preferences.workspace_root !== "string") {
    throw new InvalidRecord("workspace location requires a workspace_root path");
  }
  return preferences;
}

export function serializePreferences(preferences: Preferences): Buffer {
  return Buffer.from(`${JSON.stringify(preferences, null, 2)}\n`, "utf8");
}
