// Classify a setup target before any question (PRD R2): missing, empty folder,
// non-empty folder without repository, inside a repository, or an existing
// installation (a repository with managed state, or a Workspace Root whose
// repos/*/ holds a Primary Repository with a shared workspace.json).
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";

import { gitRootOf, isRepositoryRoot } from "./git.mjs";
import { RECORD_PATH } from "./managed-state.mjs";
import { expandHome, resolveLoose } from "./profiles.mjs";
import { ROLE_DIRS } from "../core/bin/workspace.mjs";
import { WORKSPACE_CONFIG_PATH, defaultRoot } from "./workspace-config.mjs";

export class TargetError extends Error {}

/** Subdirectories of <folder>/repos/ that are repository roots, sorted by name. */
export function repositoriesIn(folder) {
  const repos = join(folder, ROLE_DIRS.own);
  let names;
  try {
    names = readdirSync(repos, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
  return names.sort().map((name) => join(repos, name)).filter((path) => isRepositoryRoot(path));
}

/** Primary Repository candidates below a Workspace Root: repos/<x>/ with a shared workspace.json. */
export function primaryCandidates(workspaceRoot) {
  return repositoriesIn(workspaceRoot).filter((path) => existsSync(join(path, ...WORKSPACE_CONFIG_PATH.split("/"))));
}

/**
 * Classify a target path.
 * @returns {{kind: "missing"|"empty"|"folder"|"repo"|"installation", target: string,
 *   root?: string, workspaceRoot?: string|null, candidates?: string[], repositories?: string[]}}
 *   root: the repository root (repo, installation with one candidate);
 *   workspaceRoot: the parent of repos/ for a repository there, or the target for a Workspace Root;
 *   candidates: Primary Repository candidates of a Workspace Root installation;
 *   repositories: repository roots already in <folder>/repos/ (partial stage 1).
 */
export function detectTarget(path) {
  const resolved = resolveLoose(expandHome(path));
  let stat;
  try {
    stat = statSync(resolved);
  } catch {
    return { kind: "missing", target: resolved };
  }
  if (!stat.isDirectory()) throw new TargetError(`target exists but is not a directory: ${resolved}`);
  const target = realpathSync(resolved);
  const root = gitRootOf(target);
  if (root) {
    const kind = existsSync(join(root, ...RECORD_PATH.split("/"))) ? "installation" : "repo";
    return { kind, target, root, workspaceRoot: defaultRoot(root) };
  }
  if (!readdirSync(target).length) return { kind: "empty", target };
  const candidates = primaryCandidates(target);
  if (candidates.length) {
    return { kind: "installation", target, workspaceRoot: target, candidates, ...(candidates.length === 1 && { root: candidates[0] }) };
  }
  return { kind: "folder", target, repositories: repositoriesIn(target) };
}

/** One line describing the detected state, printed before the first question. */
export function describeTarget(state) {
  switch (state.kind) {
    case "missing":
      return `Target: ${state.target} (does not exist yet; it is created after your approval)`;
    case "empty":
      return `Target: ${state.target} (empty folder)`;
    case "folder":
      return `Target: ${state.target} (a folder without a Git repository; its existing files are never changed)`;
    case "repo":
      return `Target: ${state.target} (inside the Git repository ${state.root})`;
    default:
      return state.root
        ? `Target: ${state.target} (toolkit already installed in ${state.root})`
        : `Target: ${state.target} (a team workspace folder with ${state.candidates.length} repositories to choose from)`;
  }
}
