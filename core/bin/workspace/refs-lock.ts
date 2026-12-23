import { existsSync, lstatSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";

import { entryExists, toPosix } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import type { Out } from "../shared/output.ts";
import { inspect } from "./context.ts";
import type { WorkspaceContext } from "./context.ts";
import { WorkspaceError } from "./errors.ts";
import { isoWithOffset, writeFileNew } from "./lock-file.ts";

export const LOCK_NAME = "refs.lock";

/**
 * Write <task-dir>/refs.lock with the current commit of every reference repository and
 * its path relative to the task's working-tree root. An existing lock stays untouched.
 */
export function lock(
  context: WorkspaceContext, taskDirectory: string,
  { out = (text) => process.stdout.write(text), now = new Date() }: { out?: Out; now?: Date } = {},
): "written" | "unchanged" {
  if (!existsSync(taskDirectory) || !lstatSync(taskDirectory).isDirectory()) {
    throw new WorkspaceError(`task directory does not exist: ${taskDirectory}`);
  }
  const top = git(taskDirectory, "rev-parse", "--show-toplevel");
  if (top.status !== 0) throw new WorkspaceError(`task directory is not inside a Git working tree: ${taskDirectory}`);
  const worktreeRoot = realpathSync(top.stdout);
  const path = join(realpathSync(taskDirectory), LOCK_NAME);
  const shown = toPosix(relative(worktreeRoot, path));
  if (entryExists(path)) {
    out(`${LOCK_NAME} exists, unchanged: ${shown}\n`);
    return "unchanged";
  }
  const repositories: Record<string, string> = {};
  const paths: Record<string, string> = {};
  for (const entry of context.repositories.filter((item) => item.role === "reference")) {
    const state = inspect(entry);
    if (!state.commit) throw new WorkspaceError(`reference repository ${entry.name} is missing at ${entry.path}; run workspace.ts sync`);
    repositories[entry.name] = state.commit;
    paths[entry.name] = toPosix(relative(worktreeRoot, entry.path));
  }
  const record = { synced_at: isoWithOffset(now), repositories, paths };
  writeFileNew(path, `${JSON.stringify(record, null, 2)}\n`);
  out(`wrote ${shown}: ${Object.keys(repositories).length} reference commit(s) pinned\n`);
  return "written";
}
