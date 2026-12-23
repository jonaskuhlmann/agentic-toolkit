// Settings files. The installer's registry (lib/settings.mjs) reuses these rows and
// swaps in its full validators; the shape checks here stay self-contained so the
// installed script can report broken settings without the toolkit package.

import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { isObject } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import { STATE_DIR, validBranch, validateWorkspace } from "./config.ts";
import { WorkspaceError } from "./errors.ts";
import { WORKSPACE_LOCK_PATH, validateWorkspaceLock } from "./lock-file.ts";
import { sync } from "./sync.ts";
import { TEST_MANAGEMENT_PATH, nonEmpty, sameKeys, validateTestManagement } from "./test-management.ts";

/** Shape of the team settings (the installer also checks hosts and skills against its profiles). */
export function projectShape(value) {
  if (!isObject(value) || !sameKeys(value, ["schema_version", "hosts", "skills", "branch_prefix"])) {
    throw new WorkspaceError("team settings require exactly the fields branch_prefix, hosts, schema_version, skills");
  }
  if (value.schema_version !== 1) throw new WorkspaceError("team settings schema_version must be 1");
  if (!Array.isArray(value.hosts) || value.hosts.length !== 1 || !nonEmpty(value.hosts[0])) {
    throw new WorkspaceError("team settings hosts must list exactly one host");
  }
  if (!Array.isArray(value.skills) || !value.skills.every(nonEmpty) || new Set(value.skills).size !== value.skills.length) {
    throw new WorkspaceError("team settings skills must be a list of unique optional skill names");
  }
  if (typeof value.branch_prefix !== "string" || (value.branch_prefix && !validBranch(`${value.branch_prefix}task`))) {
    throw new WorkspaceError("team settings branch_prefix must be empty or form a valid branch name with a task slug");
  }
  return value;
}

/** Shape of the worktree bootstrap steps. */
export function bootstrapShape(value) {
  if (!isObject(value) || !sameKeys(value, ["copy", "commands"])) {
    throw new WorkspaceError("worktree configuration requires exactly the fields copy and commands");
  }
  if (!Array.isArray(value.copy) || !value.copy.every(nonEmpty) || !Array.isArray(value.commands) || !value.commands.every(nonEmpty)) {
    throw new WorkspaceError("worktree copy and commands must be lists of nonempty strings");
  }
  return value;
}

/** Folder of the per-repository worktree bootstrap steps (<name>.json per own repository). */
export const WORKTREE_REPOS_DIR = `${STATE_DIR}/worktree-repos`;

/**
 * Every file in .agentic-toolkit/ that holds settings: who writes it, whether it is
 * shared (committed) or personal (Git-ignored), and its check. Personal files are
 * only checked for being ignored. `writer` names the skill that creates an optional,
 * skill-owned file. A row with `pattern` stands for every `*.json` file in its folder
 * (one row each when inspected; none when the folder holds none).
 */
export const SETTINGS_FILES = Object.freeze([
  { path: `${STATE_DIR}/workspace.json`, owner: "installer", scope: "shared", validate: validateWorkspace },
  { path: `${STATE_DIR}/project.json`, owner: "installer", scope: "shared", validate: projectShape },
  { path: `${STATE_DIR}/worktree.json`, owner: "installer", scope: "shared", validate: bootstrapShape },
  { path: `${WORKTREE_REPOS_DIR}/*.json`, owner: "installer", scope: "shared", validate: bootstrapShape, pattern: true },
  { path: TEST_MANAGEMENT_PATH, owner: "skill", scope: "shared", validate: validateTestManagement, optional: true, writer: "create-test-plan" },
  { path: WORKSPACE_LOCK_PATH, owner: "script", scope: "shared", validate: validateWorkspaceLock, optional: true, writer: "workspace.ts sync --lock" },
  { path: `${STATE_DIR}/local.json`, owner: "installer", scope: "personal", validate: null },
]);

export const MANAGED_PATH = `${STATE_DIR}/managed.json`;

export const PROJECT_PATH = `${STATE_DIR}/project.json`;

export const WORKSPACE_PATH = `${STATE_DIR}/workspace.json`;

export function parseUtf8Json(bytes) {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/** Parsed managed.json, or null when absent or unreadable (reported elsewhere). */
export function readManagedRecord(root) {
  try {
    const value = parseUtf8Json(readFileSync(join(root, ...MANAGED_PATH.split("/"))));
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Inspect every settings file of a checkout. Never throws for a broken file: each
 * row reports ok, missing or invalid with a detail. An installer-owned shared file is
 * required when managed.json records it, and project.json also when workspace.json
 * lists a documentation repository; a missing file that is not required is normal.
 * @param {string} root checkout holding .agentic-toolkit/
 * @param {{registry?: object[], parse?: (bytes: Buffer) => unknown}} [options]
 * @returns {{path: string, owner: string, scope: string, optional: boolean, writer: string|null,
 *   required: boolean, state: "ok"|"missing"|"invalid", detail: string}[]}
 */
export function inspectSettingsFiles(root, { registry = SETTINGS_FILES, parse = parseUtf8Json } = {}) {
  const recorded = new Set(Object.keys(readManagedRecord(root)?.files ?? {}));
  const valid = new Map();
  const rows = expandSettings(root, registry, recorded).map((setting) => {
    const path = join(root, ...setting.path.split("/"));
    const row = {
      path: setting.path, owner: setting.owner, scope: setting.scope,
      optional: Boolean(setting.optional), writer: setting.writer ?? null, required: false, state: "ok", detail: "",
    };
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      return { ...row, state: "missing", detail: "not present" };
    }
    if (stat.isSymbolicLink() || !stat.isFile()) return { ...row, state: "invalid", detail: "must be a regular file" };
    if (setting.scope === "personal") {
      if (git(root, "ls-files", "--error-unmatch", "--", setting.path).status === 0) {
        return { ...row, state: "invalid", detail: "tracked by Git; personal settings must stay out of commits" };
      }
      if (git(root, "check-ignore", "-q", "--", setting.path).status !== 0) {
        return { ...row, state: "invalid", detail: "not ignored by Git; add it to .gitignore" };
      }
      return { ...row, detail: "ignored by Git" };
    }
    try {
      valid.set(setting.path, setting.validate(parse(readFileSync(path))));
    } catch (error) {
      return { ...row, state: "invalid", detail: error.message };
    }
    return row;
  });
  const documentation = valid.get(WORKSPACE_PATH)?.repositories?.some((entry) => entry.role === "documentation") ?? false;
  return rows.map((row) => ({
    ...row,
    required: row.owner === "installer" && row.scope === "shared" &&
      (recorded.has(row.path) || (row.path === PROJECT_PATH && documentation)),
  }));
}

/**
 * Replace each pattern row by one row per matching file: the `*.json` files present
 * in its folder and those managed.json records (a recorded one may be missing).
 */
export function expandSettings(root, registry, recorded) {
  return registry.flatMap((setting) => {
    if (!setting.pattern) return [setting];
    const folder = setting.path.slice(0, setting.path.lastIndexOf("/"));
    const suffix = setting.path.slice(setting.path.lastIndexOf("*") + 1);
    const matches = (name) => name.endsWith(suffix) && name.length > suffix.length && !name.includes("/");
    let present = [];
    try {
      present = readdirSync(join(root, ...folder.split("/"))).filter(matches);
    } catch {
      // no folder: no files
    }
    const paths = new Set(present.map((name) => `${folder}/${name}`));
    for (const path of recorded) {
      if (path.startsWith(`${folder}/`) && matches(path.slice(folder.length + 1))) paths.add(path);
    }
    const { pattern: _, ...row } = setting;
    return [...paths].sort().map((path) => ({ ...row, path }));
  });
}

/** Rows that need attention: every invalid file and every missing required one. */
export function settingsFindings(rows) {
  return rows.filter((row) => row.state === "invalid" || (row.state === "missing" && row.required));
}

/** One status line per settings row. */
export function describeSettingsRow(row) {
  const writer = row.owner === "installer" ? "the installer" : row.writer ?? `a ${row.owner}`;
  const notes = [`written by ${writer}`, row.scope];
  if (row.state === "missing") notes.push(row.required ? "required" : row.optional ? "optional" : "not required here");
  const detail = row.state === "invalid" || (row.state === "ok" && row.detail) ? `: ${row.detail}` : "";
  return `${row.state.padEnd(7)} ${row.path} (${notes.join(", ")})${detail}`;
}
