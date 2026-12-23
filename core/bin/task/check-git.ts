import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { entryExists, realOrSelf } from "../shared/files.ts";
import { git } from "../shared/git.ts";

export const REMOTE_TIMEOUT_MS = 20000;

/** True when path is the root of a working tree whose Git common dir is <mainPath>/.git. */
export function worktreeOf(path, mainPath) {
  if (!entryExists(path)) return false;
  const top = git(path, "rev-parse", "--show-toplevel");
  if (top.status !== 0 || realOrSelf(top.stdout) !== realOrSelf(path)) return false;
  const common = git(path, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return common.status === 0 && realOrSelf(common.stdout) === realOrSelf(join(mainPath, ".git"));
}

export function currentBranch(path) {
  return git(path, "branch", "--show-current").stdout;
}

export function count(cwd, range) {
  const result = git(cwd, "rev-list", "--count", range);
  return result.status === 0 ? Number(result.stdout) : null;
}

export function hasCommit(cwd, commit) {
  return git(cwd, "cat-file", "-e", `${commit}^{commit}`).status === 0;
}

/**
 * The commit of refs/heads/<branch> on origin, read with `git ls-remote` (changes no
 * local state). { reachable, commit } or { reachable: false, reason }.
 */
export function lsRemote(cwd, branch) {
  if (git(cwd, "config", "--get", "remote.origin.url").status !== 0) return { reachable: false, reason: "no origin remote" };
  const result = spawnSync("git", ["-C", cwd, "ls-remote", "--heads", "origin", `refs/heads/${branch}`], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: REMOTE_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.error || result.status !== 0) {
    const reason = result.error ? result.error.message : (result.stderr || "").trim().split("\n").at(-1) || `exit ${result.status}`;
    return { reachable: false, reason: `origin not reachable: ${reason}` };
  }
  const line = result.stdout.split("\n").find((entry) => entry.endsWith(`\trefs/heads/${branch}`));
  return { reachable: true, commit: line ? line.split("\t")[0] : null };
}

export const VERSION = /^(\d+)\.(\d+)\.(\d+)/;

/** -1, 0 or 1 by major.minor.patch; null when either version is not of that form. */
export function compareVersions(left, right) {
  const a = VERSION.exec(left ?? "");
  const b = VERSION.exec(right ?? "");
  if (!a || !b) return null;
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(a[index]) - Number(b[index]);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/** toolkit_version of .agentic-toolkit/managed.json at a commit, else null. */
export function managedVersionAt(cwd, commit) {
  const shown = git(cwd, "show", `${commit}:.agentic-toolkit/managed.json`);
  if (shown.status !== 0) return null;
  try {
    const version = JSON.parse(shown.stdout)?.toolkit_version;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}
