// The repositories are listed in the shared, committed .agentic-toolkit/workspace.json;
// being listed there is the authorization to clone. The personal workspace root is
// workspace_root in .agentic-toolkit/local.json.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

import { entryExists, isObject, realOrSelf } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import { DEFAULT_INDEX_FILE, PRIMARY_ROLES, ROLE_DIRS, validateWorkspace } from "./config.ts";
import { WorkspaceError } from "./errors.ts";

/** Directory of a listed repository below the workspace root. */
export function repositoryPath(workspaceRoot, entry) {
  return join(workspaceRoot, ROLE_DIRS[entry.role], entry.name);
}

/**
 * The listed Primary Repository entry that is this checkout: the one whose
 * repos/<name> is this root, else the one named like this root's directory. The
 * documentation entry is matched first, then the own entries.
 */
export function findSelf(repositories, root, workspaceRoot) {
  // Root layout: the workspace root is this checkout, which is the documentation repository.
  if (isRootLayout(workspaceRoot, root)) return documentationEntry(repositories);
  for (const role of PRIMARY_ROLES) {
    const candidates = repositories.filter((entry) => entry.role === role);
    const match = candidates.find((entry) => realOrSelf(repositoryPath(workspaceRoot, entry)) === root) ??
      candidates.find((entry) => entry.name === basename(root));
    if (match) return match;
  }
  return null;
}

/** True when the workspace root is the checkout itself (the documentation repository as root). */
export function isRootLayout(workspaceRoot, root) {
  return realOrSelf(workspaceRoot) === realOrSelf(root);
}

/** The listed documentation repository, or null (1.1.0 workspaces list none). */
export function documentationEntry(repositories) {
  return repositories.find((entry) => entry.role === "documentation") ?? null;
}

/** Main working-tree root, also when invoked from a linked worktree. */
export function mainRoot(cwd) {
  const top = git(cwd, "rev-parse", "--show-toplevel");
  if (top.status !== 0) throw new WorkspaceError(`not inside a Git working tree: ${cwd}`);
  const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common.status !== 0 || basename(common.stdout) !== ".git") {
    throw new WorkspaceError(`unsupported repository layout (bare or separate Git dir): ${common.stdout}`);
  }
  return realpathSync(dirname(common.stdout));
}

export function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new WorkspaceError(`cannot read ${label}: ${error.message}`);
  }
}

/**
 * Load the workspace context of the main checkout: personal workspace root, listed
 * repositories with their paths, and the entry for this checkout.
 */
export function loadContext(root, local = null) {
  const localPath = join(root, ".agentic-toolkit", "local.json");
  if (local === null) {
    if (!existsSync(localPath)) throw new WorkspaceError("no .agentic-toolkit/local.json; run agentic-toolkit setup with --worktree-location workspace");
    local = readJson(localPath, ".agentic-toolkit/local.json");
  }
  if (!isObject(local) || local.worktree_location !== "workspace") {
    throw new WorkspaceError("worktree_location in .agentic-toolkit/local.json is not workspace; rerun agentic-toolkit setup with --worktree-location workspace");
  }
  if (typeof local.workspace_root !== "string" || !isAbsolute(local.workspace_root)) {
    throw new WorkspaceError("workspace location requires an absolute workspace_root in .agentic-toolkit/local.json");
  }
  const configPath = join(root, ".agentic-toolkit", "workspace.json");
  if (!existsSync(configPath)) throw new WorkspaceError("no .agentic-toolkit/workspace.json; rerun agentic-toolkit setup with --worktree-location workspace");
  const { repositories, index_file: indexFile = DEFAULT_INDEX_FILE } = validateWorkspace(readJson(configPath, ".agentic-toolkit/workspace.json"));
  const rootLayout = isRootLayout(local.workspace_root, root);
  const workspaceRoot = rootLayout ? root : local.workspace_root;
  const self = findSelf(repositories, root, workspaceRoot);
  if (!self) {
    throw new WorkspaceError(`this repository (${root}) is not listed as a documentation or own repository in .agentic-toolkit/workspace.json`);
  }
  const documentation = documentationEntry(repositories);
  if (rootLayout && !documentation) {
    throw new WorkspaceError("the workspace root is this repository, which must be listed as the documentation repository in .agentic-toolkit/workspace.json");
  }
  if (documentation && documentation !== self) {
    throw new WorkspaceError(`the documentation repository ${documentation.name} is the Primary Repository; run this script from its checkout`);
  }
  const entries = repositories.map((entry) => ({
    ...entry,
    self: entry === self,
    path: entry === self ? root : repositoryPath(workspaceRoot, entry),
  }));
  return { root, workspaceRoot, rootLayout, indexFile, repositories: entries, self: entries.find((entry) => entry.self) };
}

/** Current commit, branch, and ahead/behind against origin/<branch> from local refs only. */
export function inspect(entry) {
  if (!entryExists(entry.path)) return { state: "missing" };
  const head = git(entry.path, "rev-parse", "--verify", "--quiet", "HEAD^{commit}");
  const branch = git(entry.path, "branch", "--show-current");
  const counts = git(entry.path, "rev-list", "--left-right", "--count", `HEAD...refs/remotes/origin/${entry.branch}`);
  const [ahead, behind] = counts.status === 0 ? counts.stdout.split(/\s+/).map(Number) : [null, null];
  return { state: "present", commit: head.status === 0 ? head.stdout : null, branch: branch.stdout || "(detached)", ahead, behind };
}
