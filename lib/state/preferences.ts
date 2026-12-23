// Personal preferences in .agentic-toolkit/local.json (Git-ignored).
import { existsSync, lstatSync } from "node:fs";
import { isAbsolute } from "node:path";

import { InvalidRecord } from "./errors.ts";
import { LOCAL_PATH, resolveDestination } from "./paths.ts";
import { isObject, readJsonFile } from "./strict-json.ts";

export const WORKTREE_LOCATIONS = ["repo", "home", "custom", "workspace"];

/**
 * Load .agentic-toolkit/local.json. Allowed keys: nonempty `host`, `worktree_location`
 * (repo | home | custom | workspace), `worktree_base` (a nonempty path, or null unless
 * custom) and `workspace_root` (an absolute path, required for the workspace location).
 */
export function loadLocalPreferences(root) {
  const path = resolveDestination(root, LOCAL_PATH);
  if (!existsSync(path)) return {};
  if (!lstatSync(path).isFile()) throw new InvalidRecord("local preferences must be a regular file");
  const values = readJsonFile(path, "local preferences");
  if (!isObject(values)) throw new InvalidRecord("local preferences must be an object");
  const preferences = {};
  for (const [key, value] of Object.entries(values)) {
    const valid =
      key === "host" ? typeof value === "string" && value
        : key === "worktree_location" ? WORKTREE_LOCATIONS.includes(value)
          : key === "worktree_base" ? value === null || (typeof value === "string" && value)
            : key === "workspace_root" ? typeof value === "string" && isAbsolute(value)
              : false;
    if (!valid) {
      throw new InvalidRecord(
        "local preferences may contain only nonempty host, worktree_location (repo, home, custom or workspace), " +
          "worktree_base and absolute workspace_root values",
      );
    }
    preferences[key] = value;
  }
  if (preferences.worktree_location === "custom" && typeof preferences.worktree_base !== "string") {
    throw new InvalidRecord("custom worktree location requires a worktree_base path");
  }
  if (preferences.worktree_location === "workspace" && typeof preferences.workspace_root !== "string") {
    throw new InvalidRecord("workspace location requires a workspace_root path");
  }
  return preferences;
}

export function serializePreferences(preferences) {
  return Buffer.from(`${JSON.stringify(preferences, null, 2)}\n`, "utf8");
}
