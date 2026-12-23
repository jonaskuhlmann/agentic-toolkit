#!/usr/bin/env bun
// Keep a team workspace in sync, installed by agentic-toolkit setup as
// .agentic-toolkit/bin/workspace.ts with its modules in workspace/ and shared/. Node
// standard library only.
//
// usage: bun .agentic-toolkit/bin/workspace.ts sync [--lock | --locked] | lock <task-dir> | status

import { resolve } from "node:path";

import { ScriptError } from "./shared/errors.ts";
import { loadContext, mainRoot } from "./workspace/context.ts";
import { WorkspaceUsageError } from "./workspace/errors.ts";
import { lock } from "./workspace/refs-lock.ts";
import { status } from "./workspace/status.ts";
import { sync } from "./workspace/sync.ts";
export { DEFAULT_INDEX_FILE, PRIMARY_ROLES, ROLES, ROLE_DIRS, STATE_DIR, WORKSPACE_FOLDERS, indexFileProblem, validBranch, validIndexFile, validName, validUrl, validateWorkspace } from "./workspace/config.ts";
export { documentationEntry, findSelf, isRootLayout, loadContext, mainRoot, repositoryPath } from "./workspace/context.ts";
export { WorkspaceError } from "./workspace/errors.ts";
export { renderIndex } from "./workspace/index-map.ts";
export { WORKSPACE_LOCK_PATH, WORKSPACE_LOCK_SCHEMA_VERSION, isoWithOffset, readWorkspaceLock, validateWorkspaceLock } from "./workspace/lock-file.ts";
export { LOCK_NAME, lock } from "./workspace/refs-lock.ts";
export { rootLayoutProbes, trackedRootLayoutMessage, trackedRootLayoutPaths } from "./workspace/root-layout.ts";
export { SETTINGS_FILES, WORKTREE_REPOS_DIR, describeSettingsRow, inspectSettingsFiles, readManagedRecord, settingsFindings } from "./workspace/settings.ts";
export { status } from "./workspace/status.ts";
export { sync } from "./workspace/sync.ts";
export { TEST_MANAGEMENT_PATH, TEST_MANAGEMENT_SCHEMA_VERSION, validateTestManagement } from "./workspace/test-management.ts";

const USAGE = "usage: workspace.ts sync [--lock | --locked] | lock <task-dir> | status\n";

export function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  try {
    const [command, ...rest] = argv;
    if (command === "-h" || command === "--help") {
      process.stdout.write(USAGE);
      return 0;
    }
    if (!["sync", "lock", "status"].includes(command)) throw new WorkspaceUsageError("a command is required: sync, lock or status");
    if (command === "sync") {
      if (rest.length > 1 || (rest.length === 1 && !["--lock", "--locked"].includes(rest[0]))) {
        throw new WorkspaceUsageError("sync takes at most one option: --lock or --locked");
      }
    } else if (command === "lock" ? rest.length !== 1 || rest[0].startsWith("-") : rest.length !== 0) {
      throw new WorkspaceUsageError(command === "lock" ? "lock requires exactly one task directory" : `${command} takes no arguments`);
    }
    const context = loadContext(mainRoot(cwd));
    if (command === "status") {
      status(context);
      return 0;
    }
    if (command === "lock") {
      lock(context, resolve(cwd, rest[0]));
      return 0;
    }
    const failures = sync(context, { mode: rest[0] === "--lock" ? "lock" : rest[0] === "--locked" ? "locked" : null });
    if (failures) {
      process.stdout.write(`Workspace sync stopped for ${failures} repositor${failures === 1 ? "y" : "ies"}; resolve and rerun.\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    if (error instanceof ScriptError) {
      process.stderr.write(`${error instanceof WorkspaceUsageError ? USAGE : ""}workspace: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exitCode = await main();
