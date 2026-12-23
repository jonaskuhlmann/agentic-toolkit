import { entryExists, realOrSelf } from "../shared/files.ts";
import { git, worktreeList } from "../shared/git.ts";
import { lsRemote } from "./check-git.ts";
import type { FixOption } from "./check.ts";

/** The fix for a missing bound worktree: from the local branch, else from the pushed branch, never fresh. */
export function missingWorktreeFix(
  mainPath: string, worktree: string, branch: string, name: string | null, responsible: string, shown: (path: string) => string,
): FixOption {
  const registered = worktreeList(mainPath);
  const busy = registered.find((item) => item.branch === branch && realOrSelf(item.path) !== realOrSelf(worktree) && entryExists(item.path));
  if (busy) return { notes: [`branch ${branch} is checked out at ${shown(busy.path)}; free it there, then rerun the check`] };
  // A worktree folder deleted by hand stays registered; --force reuses that registration.
  const stale = registered.some((item) => item.path === worktree || realOrSelf(item.path) === realOrSelf(worktree));
  const force = stale ? ["--force"] : [];
  if (git(mainPath, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`).status === 0) {
    return {
      fix: {
        description: `recreate ${shown(worktree)} from the local branch ${branch}`,
        commands: [{ cwd: mainPath, args: ["worktree", "add", ...force, worktree, branch] }],
      },
    };
  }
  const remote = lsRemote(mainPath, branch);
  if (!remote.reachable) {
    return { notes: [`whether ${branch} was pushed is unknown (${remote.reason}); rerun the check when origin is reachable`] };
  }
  if (!remote.commit) {
    return {
      notes: [
        `branch ${branch} is neither on origin nor in ${shown(mainPath)}: it exists only on the machine that created the worktree;` +
        ` ask ${responsible} to push it. A fresh branch of that name is never created.`,
      ],
    };
  }
  return {
    fix: {
      description: `take over the pushed branch: create ${shown(worktree)} from origin/${branch}`,
      commands: [
        { cwd: mainPath, args: ["fetch", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`] },
        { cwd: mainPath, args: ["worktree", "add", ...force, "--track", "-b", branch, worktree, `origin/${branch}`] },
      ],
    },
    notes: name ? [`the worktree bootstrap of .agentic-toolkit/worktree-repos/${name}.json is not run by the check`] : [],
  };
}

/** The fix for a bound worktree on another branch: switch back, only with a clean tree. */
export function switchFix(mainPath: string, worktree: string, branch: string, shown: (path: string) => string): FixOption {
  if (git(worktree, "--no-optional-locks", "status", "--porcelain").stdout) {
    return { notes: [`${shown(worktree)} has local changes; commit or stash them, then rerun the check`] };
  }
  const busy = worktreeList(mainPath).find((item) => item.branch === branch && realOrSelf(item.path) !== realOrSelf(worktree) && entryExists(item.path));
  if (busy) return { notes: [`branch ${branch} is checked out at ${shown(busy.path)}; free it there, then rerun the check`] };
  return {
    fix: { description: `switch ${shown(worktree)} back to ${branch}`, commands: [{ cwd: worktree, args: ["switch", branch] }] },
  };
}
