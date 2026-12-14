// Git queries for target operations; execFile only, never a shell.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";

import { ManagedStateError } from "./managed-state.mjs";
import { runProcess } from "./process.mjs";
import { expandHome, resolveLoose } from "./profiles.mjs";

/** Run git -C root with arguments; return {status, stdout, stderr}. */
export function git(root, ...args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new ManagedStateError(`cannot run git: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Resolve the Git working-tree root that contains target. */
export function findGitRoot(target) {
  const targetPath = resolveLoose(expandHome(target));
  const result = git(targetPath, "rev-parse", "--show-toplevel");
  if (result.status !== 0) {
    throw new ManagedStateError(`target is not inside a Git working tree: ${targetPath}`);
  }
  return realpathSync(result.stdout.trim());
}

/** True when Git ignores path. noIndex also considers tracked files' ignore rules. */
export function checkIgnore(root, path, { noIndex = false } = {}) {
  const args = ["check-ignore", "-q", ...(noIndex ? ["--no-index"] : []), "--", path];
  return git(root, ...args).status === 0;
}

/** True when path is tracked in the index. */
export function isTracked(root, path) {
  return git(root, "ls-files", "--error-unmatch", "--", path).status === 0;
}

/** Root of the Git working tree that contains path, or null outside a working tree. */
export function gitRootOf(path) {
  const result = git(path, "rev-parse", "--show-toplevel");
  return result.status === 0 ? realpathSync(result.stdout.trim()) : null;
}

/** True when path is the root of a Git working tree. */
export function isRepositoryRoot(path) {
  try {
    return gitRootOf(path) === realpathSync(path);
  } catch {
    return false;
  }
}

/** Create a repository at path (git init -b branch); path may exist and be empty. */
export function initRepository(path, branch = "main") {
  const result = spawnSync("git", ["init", "-q", "-b", branch, "--", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new ManagedStateError(`cannot run git: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * Run git asynchronously without a shell, so a spinner can animate meanwhile; an
 * aborted signal terminates git (result.cancelled).
 */
async function gitAsync(args, { signal } = {}) {
  const result = await runProcess("git", args, { signal });
  if (result.error && !result.cancelled) throw new ManagedStateError(`cannot run git: ${result.error.message}`);
  return result;
}

/**
 * Clone url into path without a shell; asynchronous so a spinner can animate.
 * Without a branch the remote default branch is checked out.
 * @returns {Promise<{status: number|null, stdout: string, stderr: string, cancelled: boolean}>}
 */
export function cloneRepository(url, path, { branch, signal } = {}) {
  return gitAsync(["clone", "--quiet", ...(branch ? ["--branch", branch] : []), "--", url, path], { signal });
}

/**
 * The branch HEAD of a remote points to (git ls-remote --symref url HEAD).
 * @returns {Promise<{status: number|null, branch: string|null, detail: string, cancelled: boolean}>}
 *   status 0 with branch null: reachable, but no default branch (empty remote)
 */
export async function remoteHead(url, { signal } = {}) {
  const result = await gitAsync(["ls-remote", "--symref", "--", url, "HEAD"], { signal });
  const match = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(result.stdout);
  return {
    status: result.status,
    branch: result.status === 0 && match ? match[1] : null,
    detail: (result.stderr || result.stdout).trim(),
    cancelled: result.cancelled,
  };
}

/**
 * Commit exactly the given paths (git add, then git commit limited to them); other
 * staged or untracked files stay out of the commit.
 * @returns {{status: number|null, detail: string, commit: string|null}}
 */
export function commitPaths(root, paths, message) {
  const add = git(root, "add", "--", ...paths);
  if (add.status !== 0) return { status: add.status, detail: (add.stderr || add.stdout).trim(), commit: null };
  const commit = git(root, "commit", "--quiet", "-m", message, "--", ...paths);
  if (commit.status !== 0) return { status: commit.status, detail: (commit.stderr || commit.stdout).trim(), commit: null };
  return { status: 0, detail: "", commit: git(root, "rev-parse", "HEAD").stdout.trim() };
}
