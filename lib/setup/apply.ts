// Writing an approved plan and the personal preferences.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync } from "node:fs";
import { dirname } from "node:path";

import type { Out } from "../../core/bin/shared/output.ts";
import { errorMessage } from "../../core/bin/shared/errors.ts";
import { checkIgnore, isTracked } from "../git.ts";
import type { InstallPlan } from "../install-plan.ts";
import { LOCAL_PATH, RECORD_PATH, resolveDestination } from "../state/paths.ts";
import { serializePreferences } from "../state/preferences.ts";
import type { Preferences } from "../state/preferences.ts";
import { loadRecord, saveRecord, sha256 } from "../state/record.ts";
import { writeBytes } from "../state/write-bytes.ts";
import { applyDeletion } from "../state/writes.ts";
import type { ApplyWrite } from "../state/writes.ts";
import { CliError } from "./errors.ts";

/**
 * Remove the folders that the given deletions left empty, deepest first, up to but
 * excluding root. Each folder contained a deleted file, so it was not empty before;
 * a folder with any remaining entry (a user file) stays (rmdir never removes content).
 * Returns the removed folders, target-relative.
 */
function removeEmptiedFolders(root: string, destinations: string[]): string[] {
  const folders = new Set<string>();
  for (const destination of destinations) {
    const parts = destination.split("/");
    for (let depth = parts.length - 1; depth > 0; depth -= 1) folders.add(parts.slice(0, depth).join("/"));
  }
  const removed: string[] = [];
  for (const folder of [...folders].sort((a, b) => b.split("/").length - a.split("/").length || (a < b ? -1 : 1))) {
    try {
      const path = resolveDestination(root, folder);
      if (!lstatSync(path).isDirectory() || readdirSync(path).length) continue;
      rmdirSync(path);
      removed.push(folder);
    } catch {
      // gone, not a folder or not removable: leave it
    }
  }
  return removed;
}

/** Apply an approved plan; the management record is written last. */
export function applyPlan(root: string, plan: InstallPlan, applyWrite: ApplyWrite, out: Out): void {
  const stateWrite = plan.writes.find((write) => write.destination === RECORD_PATH);
  const applied: string[] = [];
  const removed: string[] = [];
  try {
    for (const write of plan.writes) {
      if (write === stateWrite) continue;
      if (applyWrite(root, write) !== "unchanged") applied.push(write.destination);
    }
    for (const deletion of plan.deletions) {
      applyDeletion(root, deletion);
      removed.push(deletion.destination);
    }
    if (stateWrite) applyWrite(root, stateWrite);
  } catch (error) {
    removeEmptiedFolders(root, removed);
    try {
      const partial = loadRecord(root);
      for (const destination of applied) {
        const entry = plan.proposedRecord.get(destination);
        const path = resolveDestination(root, destination);
        if (entry && existsSync(path) && lstatSync(path).isFile()) {
          partial.set(destination, { profile_id: entry.profile_id, output_sha256: sha256(readFileSync(path)) });
        }
      }
      for (const destination of removed) partial.delete(destination);
      saveRecord(root, partial);
    } catch (recordError) {
      out(`partial operation: management state recovery also failed: ${errorMessage(recordError)}\n`);
    }
    out(`partial operation: applied=${JSON.stringify(applied)}; removed=${JSON.stringify(removed)}; failed=${errorMessage(error)}\n`);
    throw new CliError("operation stopped after a write failure; inspect the reported partial state");
  }
  const folders = removeEmptiedFolders(root, removed);
  if (folders.length) {
    const tops = [...new Set(folders.map((folder) => `${folder.split("/")[0]}/`))].sort();
    out(`removed ${folders.length} folder${folders.length === 1 ? "" : "s"} left empty by the deletions (under ${tops.join(", ")})\n`);
  }
}

export function savePreferences(root: string, preferences: Preferences): void {
  if (!checkIgnore(root, LOCAL_PATH) || isTracked(root, LOCAL_PATH)) {
    throw new CliError("local settings are not effectively Git-ignored; preferences were not saved");
  }
  const path = resolveDestination(root, LOCAL_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeBytes(path, existsSync(path) ? readFileSync(path) : null, serializePreferences(preferences));
}
