import { realpathSync } from "node:fs";

import { entryExists } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import type { Out } from "../shared/output.ts";
import { WorktreeError } from "./errors.ts";
import { gitOrFail } from "./plan.ts";
import type { StalePlan } from "./plan.ts";
import type { WorkspaceHandle } from "./siblings.ts";

/**
 * Default branch for --list-stale: the listed branch of this checkout in a workspace,
 * else origin/HEAD, else main or master, else the main checkout's current branch.
 */
export function defaultBranch(root: string, workspace: WorkspaceHandle | null) {
  if (workspace) return workspace.context.self.branch;
  const remoteHead = git(root, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
  if (remoteHead.status === 0 && remoteHead.stdout.startsWith("origin/")) return remoteHead.stdout.slice("origin/".length);
  for (const name of ["main", "master"]) {
    if (git(root, "show-ref", "--verify", "--quiet", `refs/heads/${name}`).status === 0) return name;
  }
  return gitOrFail(root, "branch", "--show-current");
}

/** Print linked worktrees whose branch is merged into the default branch; deletes nothing. */
export function listStale(planned: StalePlan, { out = (text) => process.stdout.write(text) }: { out?: Out } = {}) {
  const base = planned.defaultBranch;
  const baseCommit = git(planned.root, "rev-parse", "--verify", "--quiet", `refs/heads/${base}^{commit}`);
  if (baseCommit.status !== 0) throw new WorktreeError(`default branch does not exist locally: ${base}`);
  const merged = new Set(gitOrFail(planned.root, "branch", "--merged", base, "--format=%(refname:short)").split("\n").filter(Boolean));
  const worktrees = gitOrFail(planned.root, "worktree", "list", "--porcelain").split("\n\n").map((block) => {
    const lines = block.split("\n");
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    const branch = lines.find((line) => line.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
    return { path, branch };
  });
  let count = 0;
  for (const { path, branch } of worktrees) {
    if (!path || !branch || branch === base || !merged.has(branch)) continue;
    if (entryExists(path) && realpathSync(path) === planned.root) continue;
    count += 1;
    const notes = [`branch ${branch} merged into ${base}`];
    if (git(planned.root, "rev-parse", `refs/heads/${branch}`).stdout === baseCommit.stdout) {
      notes.push(`no commits beyond ${base}: fast-forward merged, or a task that has not started`);
    }
    if (entryExists(path) && git(path, "status", "--porcelain").stdout) notes.push("has uncommitted changes");
    out(`git worktree remove ${JSON.stringify(path)}   # ${notes.join("; ")}\n`);
  }
  out(count
    ? `${count} stale worktree(s) listed; nothing was removed. Review each before running its command.\n`
    : `No stale worktrees: no linked worktree branch is merged into ${base}.\n`);
  return 0;
}
