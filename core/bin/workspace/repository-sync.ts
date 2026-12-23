import { dirname } from "node:path";

import { entryExists, realOrSelf } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import type { WorkspaceRepository } from "./context.ts";
import { WorkspaceError } from "./errors.ts";
import type { Pin } from "./lock-file.ts";

/** Clone a missing repository or fast-forward an existing clone; return a result line or throw. */
export function syncRepository(entry: WorkspaceRepository) {
  const label = `${entry.name} (${entry.role})`;
  if (!entryExists(entry.path)) {
    if (git(dirname(entry.path), "check-ref-format", "--branch", entry.branch).status !== 0) {
      throw new WorkspaceError(`${label}: invalid branch name: ${entry.branch}`);
    }
    const clone = git(dirname(entry.path), "clone", "--quiet", "--branch", entry.branch, "--", entry.url, entry.path);
    if (clone.status !== 0) throw new WorkspaceError(`${label}: git clone failed: ${clone.stderr || clone.stdout}`);
    return `cloned: ${label} -> ${entry.path} (${entry.branch} at ${git(entry.path, "rev-parse", "HEAD").stdout})`;
  }
  const top = git(entry.path, "rev-parse", "--show-toplevel");
  if (top.status !== 0 || realOrSelf(top.stdout) !== realOrSelf(entry.path)) {
    throw new WorkspaceError(`${label}: ${entry.path} exists but is not the root of a Git working tree`);
  }
  // This checkout keeps its own state: setup has just written files into it and a
  // task may run from it, so its problems are reported, never fixed or blocking.
  const skip = (reason: string) => {
    if (entry.self) return `not fast-forwarded: ${label} (this repository) ${reason}`;
    throw new WorkspaceError(`${label}: ${reason}; nothing changed in ${entry.path}`);
  };
  // A repository setup has just created has no commit and no remote yet: nothing to sync.
  if (entry.self && git(entry.path, "rev-parse", "--verify", "--quiet", "HEAD^{commit}").status !== 0) {
    return `new repository: ${label} (this repository) has no commits yet; nothing to fast-forward`;
  }
  const branch = git(entry.path, "branch", "--show-current").stdout;
  if (branch !== entry.branch) return skip(`is on ${branch ? `branch ${branch}` : "a detached HEAD"}, not ${entry.branch}`);
  if (git(entry.path, "status", "--porcelain").stdout) return skip("has local changes");
  const origin = git(entry.path, "config", "--get", "remote.origin.url");
  if (origin.status !== 0) {
    if (entry.self) return `no remote yet: ${label} (this repository) has no origin remote; nothing to fast-forward`;
    return skip("has no origin remote");
  }
  const fetch = git(entry.path, "fetch", "--quiet", "origin");
  if (fetch.status !== 0) return skip(`git fetch failed: ${fetch.stderr || fetch.stdout}`);
  const upstream = `refs/remotes/origin/${entry.branch}`;
  const remote = git(entry.path, "rev-parse", "--verify", "--quiet", `${upstream}^{commit}`);
  if (remote.status !== 0) return skip(`has no origin/${entry.branch} after fetch`);
  const head = git(entry.path, "rev-parse", "HEAD").stdout;
  const note = origin.stdout !== entry.url ? ` (origin is ${origin.stdout}; workspace.json lists ${entry.url})` : "";
  if (head === remote.stdout) return `current: ${label} ${entry.branch} at ${head}${note}`;
  if (git(entry.path, "merge-base", "--is-ancestor", head, remote.stdout).status === 0) {
    const merge = git(entry.path, "merge", "--ff-only", "--quiet", remote.stdout);
    if (merge.status !== 0) return skip(`fast-forward failed: ${merge.stderr || merge.stdout}`);
    return `fast-forwarded: ${label} ${head.slice(0, 12)}..${remote.stdout.slice(0, 12)}${note}`;
  }
  if (git(entry.path, "merge-base", "--is-ancestor", remote.stdout, head).status === 0) {
    return `ahead of origin, unchanged: ${label} ${entry.branch} at ${head}${note}`;
  }
  return skip(`has diverged from origin/${entry.branch}`);
}

/** True when commit is an ancestor of (or equal to) target in the repository at path. */
export function isAncestor(path: string, commit: string, target: string) {
  return git(path, "merge-base", "--is-ancestor", commit, target).status === 0;
}

/** The locked commit when it exists locally and is on origin/<branch>; else null. */
export function lockedCommitOnOrigin(path: string, branch: string, commit: string) {
  if (git(path, "cat-file", "-e", `${commit}^{commit}`).status !== 0) return null;
  const upstream = `refs/remotes/origin/${branch}`;
  if (git(path, "rev-parse", "--verify", "--quiet", `${upstream}^{commit}`).status !== 0) return null;
  return isAncestor(path, commit, upstream) ? commit : null;
}

/**
 * Bring another listed repository to its locked commit: a missing clone starts its
 * branch there; an existing clone on the listed branch is fast-forwarded up to it.
 * A clone ahead of the lock or diverged from it is reported and left unchanged.
 */
export function syncToLocked(entry: WorkspaceRepository, pin: Pin) {
  const label = `${entry.name} (${entry.role})`;
  const short = pin.commit.slice(0, 12);
  if (!entryExists(entry.path)) {
    if (git(dirname(entry.path), "check-ref-format", "--branch", entry.branch).status !== 0) {
      throw new WorkspaceError(`${label}: invalid branch name: ${entry.branch}`);
    }
    const clone = git(dirname(entry.path), "clone", "--quiet", "--no-checkout", "--branch", entry.branch, "--", entry.url, entry.path);
    if (clone.status !== 0) throw new WorkspaceError(`${label}: git clone failed: ${clone.stderr || clone.stdout}`);
    // A fresh clone holds no local work: its branch may start at the locked commit.
    if (lockedCommitOnOrigin(entry.path, entry.branch, pin.commit)) {
      const checkout = git(entry.path, "checkout", "--quiet", "-B", entry.branch, pin.commit);
      if (checkout.status === 0) return `cloned at lock: ${label} -> ${entry.path} (${entry.branch} at ${pin.commit})`;
    }
    git(entry.path, "checkout", "--quiet", entry.branch);
    throw new WorkspaceError(`${label}: locked commit ${short} is not on origin/${entry.branch}; cloned at the branch tip instead`);
  }
  const top = git(entry.path, "rev-parse", "--show-toplevel");
  if (top.status !== 0 || realOrSelf(top.stdout) !== realOrSelf(entry.path)) {
    throw new WorkspaceError(`${label}: ${entry.path} exists but is not the root of a Git working tree`);
  }
  const unchanged = (reason: string) => new WorkspaceError(`${label}: ${reason}; nothing changed in ${entry.path}`);
  const branch = git(entry.path, "branch", "--show-current").stdout;
  if (branch !== entry.branch) throw unchanged(`is on ${branch ? `branch ${branch}` : "a detached HEAD"}, not ${entry.branch}`);
  if (git(entry.path, "status", "--porcelain").stdout) throw unchanged("has local changes");
  if (git(entry.path, "config", "--get", "remote.origin.url").status !== 0) throw unchanged("has no origin remote");
  const fetch = git(entry.path, "fetch", "--quiet", "origin");
  if (fetch.status !== 0) throw unchanged(`git fetch failed: ${fetch.stderr || fetch.stdout}`);
  if (!lockedCommitOnOrigin(entry.path, entry.branch, pin.commit)) throw unchanged(`locked commit ${short} is not on origin/${entry.branch}`);
  const head = git(entry.path, "rev-parse", "HEAD").stdout;
  if (head === pin.commit) return `at lock: ${label} ${entry.branch} at ${head}`;
  if (isAncestor(entry.path, head, pin.commit)) {
    const merge = git(entry.path, "merge", "--ff-only", "--quiet", pin.commit);
    if (merge.status !== 0) throw unchanged(`fast-forward failed: ${merge.stderr || merge.stdout}`);
    return `fast-forwarded to lock: ${label} ${head.slice(0, 12)}..${short}`;
  }
  if (isAncestor(entry.path, pin.commit, head)) {
    throw unchanged(`is ahead of the locked commit ${short} (at ${head.slice(0, 12)}); the script never moves a branch back`);
  }
  throw unchanged(`has diverged from the locked commit ${short}`);
}
