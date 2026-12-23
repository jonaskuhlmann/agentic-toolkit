// Git queries for target operations; execFile only, never a shell.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";

import { ManagedStateError } from "./state/errors.ts";
import { runProcess } from "./process.ts";
import type { ProcessResult } from "./process.ts";
import { expandHome, resolveLoose } from "./profiles.ts";

export type GitResult = { status: number | null; stdout: string; stderr: string };

/** Run git -C root with arguments; return {status, stdout, stderr}. */
export function git(root: string, ...args: string[]): GitResult {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new ManagedStateError(`cannot run git: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Resolve the Git working-tree root that contains target. */
export function findGitRoot(target: string): string {
  const targetPath = resolveLoose(expandHome(target));
  const result = git(targetPath, "rev-parse", "--show-toplevel");
  if (result.status !== 0) {
    throw new ManagedStateError(`target is not inside a Git working tree: ${targetPath}`);
  }
  return realpathSync(result.stdout.trim());
}

/** True when Git ignores path. noIndex also considers tracked files' ignore rules. */
export function checkIgnore(root: string, path: string, { noIndex = false }: { noIndex?: boolean } = {}): boolean {
  const args = ["check-ignore", "-q", ...(noIndex ? ["--no-index"] : []), "--", path];
  return git(root, ...args).status === 0;
}

/** True when path is tracked in the index. */
export function isTracked(root: string, path: string): boolean {
  return git(root, "ls-files", "--error-unmatch", "--", path).status === 0;
}

/** Root of the Git working tree that contains path, or null outside a working tree. */
export function gitRootOf(path: string): string | null {
  const result = git(path, "rev-parse", "--show-toplevel");
  return result.status === 0 ? realpathSync(result.stdout.trim()) : null;
}

/** True when path is the root of a Git working tree. */
export function isRepositoryRoot(path: string): boolean {
  try {
    return gitRootOf(path) === realpathSync(path);
  } catch {
    return false;
  }
}

/** Create a repository at path (git init -b branch); path may exist and be empty. */
export function initRepository(path: string, branch = "main"): GitResult {
  const result = spawnSync("git", ["init", "-q", "-b", branch, "--", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new ManagedStateError(`cannot run git: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * Run git asynchronously without a shell, so a spinner can animate meanwhile; an
 * aborted signal terminates git (result.cancelled).
 */
async function gitAsync(args: string[], { signal }: { signal?: AbortSignal } = {}): Promise<ProcessResult> {
  const result = await runProcess("git", args, { signal });
  if (result.error && !result.cancelled) throw new ManagedStateError(`cannot run git: ${result.error.message}`);
  return result;
}

/**
 * Clone url into path without a shell; asynchronous so a spinner can animate.
 * Without a branch the remote default branch is checked out.
 */
export function cloneRepository(
  url: string,
  path: string,
  { branch, signal }: { branch?: string; signal?: AbortSignal } = {},
): Promise<ProcessResult> {
  return gitAsync(["clone", "--quiet", ...(branch ? ["--branch", branch] : []), "--", url, path], { signal });
}

export type RemoteHead = { status: number | null; branch: string | null; detail: string; cancelled: boolean };

/**
 * The branch HEAD of a remote points to (git ls-remote --symref url HEAD).
 * Status 0 with branch null: reachable, but no default branch (empty remote).
 */
export async function remoteHead(url: string, { signal }: { signal?: AbortSignal } = {}): Promise<RemoteHead> {
  const result = await gitAsync(["ls-remote", "--symref", "--", url, "HEAD"], { signal });
  const match = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(result.stdout);
  return {
    status: result.status,
    branch: result.status === 0 && match ? match[1] : null,
    detail: (result.stderr || result.stdout).trim(),
    cancelled: result.cancelled,
  };
}

export type CommitResult = { status: number | null; detail: string; commit: string | null };

/**
 * Commit exactly the given paths (git add, then git commit limited to them); other
 * staged or untracked files stay out of the commit.
 */
export function commitPaths(root: string, paths: string[], message: string): CommitResult {
  const add = git(root, "add", "--", ...paths);
  if (add.status !== 0) return { status: add.status, detail: (add.stderr || add.stdout).trim(), commit: null };
  const commit = git(root, "commit", "--quiet", "-m", message, "--", ...paths);
  if (commit.status !== 0) return { status: commit.status, detail: (commit.stderr || commit.stdout).trim(), commit: null };
  return { status: 0, detail: "", commit: git(root, "rev-parse", "HEAD").stdout.trim() };
}
