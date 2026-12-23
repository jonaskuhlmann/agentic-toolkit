#!/usr/bin/env bun
// Create a ready Git worktree for a task, installed by agentic-toolkit setup as
// .agentic-toolkit/bin/worktree.ts with its modules in worktree/ and shared/. Node
// standard library only.
//
// usage: bun .agentic-toolkit/bin/worktree.ts <slug> [--repo <name>] [--from <ref>] [--dry-run] [--no-sync]
//        bun .agentic-toolkit/bin/worktree.ts --list-stale

import { ScriptError } from "./shared/errors.ts";
import { execute } from "./worktree/create.ts";
import { WorktreeUsageError } from "./worktree/errors.ts";
import { plan } from "./worktree/plan.ts";
import { listStale } from "./worktree/stale.ts";
export { HOST_DIRS } from "./shared/team-settings.ts";
export { execute } from "./worktree/create.ts";
export { plan, repoBootstrapPath } from "./worktree/plan.ts";
export { listStale } from "./worktree/stale.ts";

const USAGE = "usage: worktree.ts <slug> [--repo <name>] [--from <ref>] [--dry-run] [--no-sync] | --list-stale\n";

export async function main(argv = process.argv.slice(2)) {
  try {
    const planned = await plan(argv);
    if (planned.help) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (planned.listStale) return listStale(planned);
    return execute(planned);
  } catch (error) {
    if (error instanceof ScriptError) {
      process.stderr.write(`${error instanceof WorktreeUsageError ? USAGE : ""}worktree: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exitCode = await main();
