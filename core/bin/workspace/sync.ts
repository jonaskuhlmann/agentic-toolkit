// Layout below the workspace root:
//   INDEX.md                        generated map (name set by index_file), rewritten by every sync
// (Root layout: when the workspace root is the documentation repository's own checkout,
// the folders below lie inside it and must be Git-ignored; sync checks that first.)
//   repos/<repository>/             documentation and own repositories (main checkouts)
//   refs/<repository>/              reference repositories (read-only for agents)
//   worktrees/<repository>/<slug>/  one worktree per task
// Clone and fetch use the person's own Git credentials. The script never pushes,
// deletes, resets or rewrites history: existing clones are only fast-forwarded.

import { mkdirSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import { ScriptError } from "../shared/errors.ts";
import type { Out } from "../shared/output.ts";
import { WORKSPACE_FOLDERS } from "./config.ts";
import type { WorkspaceContext } from "./context.ts";
import { WorkspaceError } from "./errors.ts";
import { leftBehindMaps, writeIndex } from "./index-map.ts";
import { WORKSPACE_LOCK_PATH, readWorkspaceLock, writeWorkspaceLock } from "./lock-file.ts";
import { syncRepository, syncToLocked } from "./repository-sync.ts";
import { requireIgnored, rootLayoutProbes } from "./root-layout.ts";

/**
 * Create the workspace folders, clone missing repositories, fast-forward existing ones
 * and regenerate the workspace map (INDEX.md or index_file). Each failing repository is reported and left unchanged.
 * mode "lock" then writes workspace.lock.json when every repository synced; mode
 * "locked" brings every locked repository to its recorded commit instead of the tip.
 * Returns the count of failed repositories (and, for "lock", unlockable ones).
 */
export function sync(
  context: WorkspaceContext,
  { out = (text) => process.stdout.write(text), mode = null, now = new Date() }: { out?: Out; mode?: "lock" | "locked" | null; now?: Date } = {},
) {
  if (isWithinPath(context.workspaceRoot, context.root) && !context.rootLayout) {
    throw new WorkspaceError(`workspace root must be outside this repository: ${context.workspaceRoot}`);
  }
  if (context.rootLayout) requireIgnored(context.root, rootLayoutProbes(context.indexFile), context.indexFile);
  const pins = mode === "locked" ? readWorkspaceLock(context.root).repositories : null;
  for (const folder of WORKSPACE_FOLDERS) mkdirSync(join(context.workspaceRoot, folder), { recursive: true });
  let failures = 0;
  for (const entry of context.repositories) {
    try {
      const pin = pins && !entry.self ? pins[entry.name] : undefined;
      if (pin && pin.branch !== entry.branch) {
        throw new WorkspaceError(`${entry.name} (${entry.role}): locked on ${pin.branch}, but workspace.json lists ${entry.branch}; nothing changed in ${entry.path}`);
      }
      if (pin) out(`${syncToLocked(entry, pin)}\n`);
      else out(`${syncRepository(entry)}${pins && !entry.self ? ` (not in ${WORKSPACE_LOCK_PATH})` : ""}\n`);
    } catch (error) {
      if (!(error instanceof ScriptError)) throw error;
      failures += 1;
      out(`sync stopped for ${error.message}\n`);
    }
  }
  if (pins) {
    const listed = new Set(context.repositories.map((entry) => entry.name));
    for (const name of Object.keys(pins).filter((item) => !listed.has(item))) {
      out(`ignored: ${name} is in ${WORKSPACE_LOCK_PATH} but not listed in workspace.json\n`);
    }
  }
  writeIndex(context);
  out(`workspace index: ${join(context.workspaceRoot, context.indexFile)}\n`);
  for (const name of leftBehindMaps(context)) {
    out(`old workspace map ${name} left in place; delete it when nothing uses it\n`);
  }
  if (mode === "lock") {
    if (failures) out(`${WORKSPACE_LOCK_PATH} not written: sync stopped for ${failures} repositor${failures === 1 ? "y" : "ies"}\n`);
    else failures += writeWorkspaceLock(context, out, now);
  }
  return failures;
}

export function isWithinPath(child: string, parent: string) {
  const rest = relative(parent, child);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
}
