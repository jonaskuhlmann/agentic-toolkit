import { spawnSync } from "node:child_process";

import { ScriptError } from "./errors.ts";

export type GitResult = { status: number | null; stdout: string; stderr: string };
export type Worktree = { path: string; branch: string | null };

export function git(cwd: string, ...args: string[]): GitResult {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new ScriptError(`cannot run git: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

/** Linked and main worktrees of a repository: [{ path, branch }] from `git worktree list --porcelain`. */
export function worktreeList(mainPath: string): Worktree[] {
  const result = git(mainPath, "worktree", "list", "--porcelain");
  if (result.status !== 0) return [];
  return result.stdout.split("\n\n").map((block) => {
    const lines = block.split("\n");
    return {
      path: lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length) ?? null,
      branch: lines.find((line) => line.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length) ?? null,
    };
  }).filter((entry): entry is Worktree => Boolean(entry.path));
}
