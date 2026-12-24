import { isAbsolute } from "node:path";

import { isObject } from "../shared/files.ts";
import { WorkspaceError } from "./errors.ts";

export const ROLES = ["documentation", "own", "reference"] as const;

export type Role = (typeof ROLES)[number];
/** `account` is the GitHub login the repository belongs to; task.ts list uses its token for pull requests. */
export type RepositoryEntry = { name: string; url: string; branch: string; role: Role; account?: string };
export type WorkspaceConfig = { index_file?: string; repositories: RepositoryEntry[] };

export function isRole(value: unknown): value is Role {
  const roles: readonly unknown[] = ROLES;
  return roles.includes(value);
}

export const ROLE_DIRS: Readonly<Record<Role, string>> = { documentation: "repos", own: "repos", reference: "refs" };

/** Roles of a Primary Repository (the checkout carrying the toolkit files). */
export const PRIMARY_ROLES: readonly Role[] = ["documentation", "own"];

export const WORKSPACE_FOLDERS = ["repos", "refs", "worktrees"];

export const STATE_DIR = ".agentic-toolkit";

export const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * True for a repository location git can clone without a working-directory context:
 * a URL with scheme (https://, ssh://, file://), scp-like `host:path`, or an absolute
 * local path. Relative local paths are rejected because they depend on the caller's cwd.
 */
export function validUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value || value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (value.startsWith("-")) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/./.test(value)) return true;
  if (isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)) return true;
  return /^[^/\\:]{2,}:./.test(value);
}

/** Basic branch-name check; git check-ref-format --branch runs again before use. */
export function validBranch(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && !value.startsWith("-") && !value.startsWith("/") &&
    !value.endsWith("/") && !value.endsWith(".") && !value.endsWith(".lock") && !value.includes("..") &&
    !value.includes("@{") && !/[\u0000- \u007f~^:?*[\\]/.test(value)
  );
}

/** A GitHub login: letters, digits, '-' and '_', up to 39 characters, not starting with '-' or '_'. */
export function validAccount(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/.test(value);
}

export function validName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 100 && NAME.test(value) && value !== "." && value !== "..";
}

export const DEFAULT_INDEX_FILE = "INDEX.md";

/**
 * A valid name for the generated workspace map: a plain file name ending in .md, no
 * path separator, and not index.md or README.md (any case), which belong to the repositories.
 */
export function validIndexFile(name: unknown): name is string {
  return typeof name === "string" && /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.md$/i.test(name) &&
    !["index.md", "readme.md"].includes(name.toLowerCase());
}

/** Why a name is no valid index_file; the default name gets a hint that the field can be omitted. */
export function indexFileProblem(name: unknown) {
  const rule = "must be a plain file name of letters, digits, '.', '_' or '-' that ends in .md, does not start with '.', and is not index.md or README.md (any case)";
  if (name === DEFAULT_INDEX_FILE) return `${rule}; ${DEFAULT_INDEX_FILE} is already the default, omit the field`;
  return rule;
}

/** Validate a workspace configuration object; return a normalized copy. */
export function validateWorkspace(value: unknown): WorkspaceConfig {
  const keys = isObject(value) ? Object.keys(value).join(",") : "";
  if (!isObject(value) || (keys !== "repositories" && keys !== "index_file,repositories" && keys !== "repositories,index_file") ||
    !Array.isArray(value.repositories)) {
    throw new WorkspaceError("workspace configuration requires the field repositories (a list) and allows the optional field index_file");
  }
  if ("index_file" in value && !validIndexFile(value.index_file)) {
    throw new WorkspaceError(
      `index_file ${indexFileProblem(value.index_file)}: ${JSON.stringify(value.index_file)}`,
    );
  }
  const seen = new Set<string>();
  let documentation: string | null = null;
  const repositories = value.repositories.map((entry: unknown, index: number): RepositoryEntry => {
    const label = `workspace repository ${index + 1}`;
    const entryKeys = isObject(entry) ? Object.keys(entry).sort().join(",") : "";
    if (!isObject(entry) || (entryKeys !== "branch,name,role,url" && entryKeys !== "account,branch,name,role,url")) {
      throw new WorkspaceError(`${label} requires exactly the fields name, url, branch and role, and allows the optional field account`);
    }
    if ("account" in entry && !validAccount(entry.account)) {
      throw new WorkspaceError(`${label}: account must be a GitHub login of letters, digits, '-' or '_' (not ${JSON.stringify(entry.account)})`);
    }
    if (!validName(entry.name)) {
      throw new WorkspaceError(`${label}: name must use letters, digits, '.', '_' or '-' and start with a letter or digit`);
    }
    if (seen.has(entry.name.toLowerCase())) throw new WorkspaceError(`duplicate workspace repository name: ${entry.name}`);
    seen.add(entry.name.toLowerCase());
    if (!validUrl(entry.url)) {
      throw new WorkspaceError(`${entry.name}: url must be a remote URL, file:// URL or absolute local path (not ${JSON.stringify(entry.url)})`);
    }
    if (!validBranch(entry.branch)) throw new WorkspaceError(`${entry.name}: invalid branch name: ${JSON.stringify(entry.branch)}`);
    if (!isRole(entry.role)) throw new WorkspaceError(`${entry.name}: role must be documentation, own or reference`);
    if (entry.role === "documentation") {
      if (documentation) throw new WorkspaceError(`at most one documentation repository may be listed (${documentation}, ${entry.name})`);
      documentation = entry.name;
    }
    const checked: RepositoryEntry = { name: entry.name, url: entry.url, branch: entry.branch, role: entry.role };
    return validAccount(entry.account) ? { ...checked, account: entry.account } : checked;
  });
  return validIndexFile(value.index_file) ? { index_file: value.index_file, repositories } : { repositories };
}
