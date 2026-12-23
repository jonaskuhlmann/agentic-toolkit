// sync --lock records the commit of every other listed repository in the shared
// .agentic-toolkit/workspace.lock.json; sync --locked fast-forwards each clone up to its
// recorded commit (never past it, never back) and starts missing clones there.

import { closeSync, constants, existsSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";

import { isObject } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import type { Out } from "../shared/output.ts";
import { validBranch, validName } from "./config.ts";
import { inspect, readJson } from "./context.ts";
import type { WorkspaceContext } from "./context.ts";
import { WorkspaceError } from "./errors.ts";
import { isAncestor } from "./repository-sync.ts";

export const WORKSPACE_LOCK_PATH = ".agentic-toolkit/workspace.lock.json";

export const WORKSPACE_LOCK_SCHEMA_VERSION = 1;

export const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export type Pin = { branch: string; commit: string };
export type WorkspaceLock = { schema_version: number; locked_at: string; repositories: Record<string, Pin> };

/**
 * Validate a parsed workspace.lock.json: schema version, lock time, and per repository
 * its branch and full commit id. Throws WorkspaceError on the first problem.
 */
export function validateWorkspaceLock(value: unknown): WorkspaceLock {
  const keys = ["schema_version", "locked_at", "repositories"];
  if (!isObject(value) || Object.keys(value).length !== keys.length || !keys.every((key) => key in value)) {
    throw new WorkspaceError("workspace.lock.json must hold exactly schema_version, locked_at and repositories");
  }
  if (value.schema_version !== WORKSPACE_LOCK_SCHEMA_VERSION) {
    throw new WorkspaceError(`workspace.lock.json schema_version must be ${WORKSPACE_LOCK_SCHEMA_VERSION}`);
  }
  if (typeof value.locked_at !== "string" || !value.locked_at) throw new WorkspaceError("workspace.lock.json locked_at must be a time");
  if (!isObject(value.repositories)) throw new WorkspaceError("workspace.lock.json repositories must map names to branch and commit");
  for (const [name, pin] of Object.entries(value.repositories)) {
    if (!validName(name)) throw new WorkspaceError(`workspace.lock.json: invalid repository name: ${name}`);
    if (!isObject(pin) || Object.keys(pin).length !== 2 || !validBranch(pin.branch) || typeof pin.commit !== "string" || !COMMIT.test(pin.commit)) {
      throw new WorkspaceError(`workspace.lock.json: ${name} needs exactly a branch and a full commit id`);
    }
  }
  return value as WorkspaceLock;
}

/** Parsed and validated workspace.lock.json of the checkout; WorkspaceError when absent or invalid. */
export function readWorkspaceLock(root: string) {
  const path = join(root, ...WORKSPACE_LOCK_PATH.split("/"));
  if (!existsSync(path)) throw new WorkspaceError(`no ${WORKSPACE_LOCK_PATH}; run workspace.ts sync --lock first`);
  return validateWorkspaceLock(readJson(path, WORKSPACE_LOCK_PATH));
}

/**
 * Write workspace.lock.json with the commit of every listed repository except this
 * checkout, which holds the lock. Every commit must be on origin/<branch>, so others
 * can fetch it. A lock with the same commits stays untouched.
 * Returns the count of repositories that block the lock (0: written or unchanged).
 */
export function writeWorkspaceLock(context: WorkspaceContext, out: Out, now: Date) {
  const repositories: Record<string, Pin> = {};
  let blocked = 0;
  for (const entry of context.repositories.filter((item) => !item.self)) {
    const state = inspect(entry);
    const upstream = `refs/remotes/origin/${entry.branch}`;
    if (!state.commit || state.branch !== entry.branch) {
      blocked += 1;
      out(`not locked: ${entry.name} is not on ${entry.branch} with a commit\n`);
    } else if (git(entry.path, "rev-parse", "--verify", "--quiet", `${upstream}^{commit}`).status !== 0 || !isAncestor(entry.path, state.commit, upstream)) {
      blocked += 1;
      out(`not locked: ${entry.name} at ${state.commit.slice(0, 12)} has commits that are not on origin/${entry.branch}; push them first\n`);
    } else {
      repositories[entry.name] = { branch: entry.branch, commit: state.commit };
    }
  }
  if (blocked) {
    out(`${WORKSPACE_LOCK_PATH} not written: ${blocked} repositor${blocked === 1 ? "y" : "ies"} cannot be locked\n`);
    return blocked;
  }
  const path = join(context.root, ...WORKSPACE_LOCK_PATH.split("/"));
  let previous: WorkspaceLock | null = null;
  try {
    previous = validateWorkspaceLock(readJson(path, WORKSPACE_LOCK_PATH));
  } catch {
    // absent or invalid: written anew
  }
  const count = Object.keys(repositories).length;
  if (previous && JSON.stringify(previous.repositories) === JSON.stringify(repositories)) {
    out(`${WORKSPACE_LOCK_PATH} unchanged: ${count} repositor${count === 1 ? "y" : "ies"} locked at the same commits\n`);
    return 0;
  }
  const record = { schema_version: WORKSPACE_LOCK_SCHEMA_VERSION, locked_at: isoWithOffset(now), repositories };
  writeFileNew(path, `${JSON.stringify(record, null, 2)}\n`, { replace: true });
  out(`wrote ${WORKSPACE_LOCK_PATH}: ${count} repositor${count === 1 ? "y" : "ies"} locked; commit it to share the lock\n`);
  return 0;
}

/** Local time as ISO 8601 with offset, for example 2026-11-12T14:03:00+01:00. */
export function isoWithOffset(date = new Date()) {
  const offset = -date.getTimezoneOffset();
  const pad = (value: number) => String(Math.floor(Math.abs(value))).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:` +
    `${pad(date.getMinutes())}:${pad(date.getSeconds())}${offset >= 0 ? "+" : "-"}${pad(offset / 60)}:${pad(offset % 60)}`;
}

export function writeFileNew(path: string, text: string, { replace = false } = {}) {
  const flags = replace
    ? constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0)
    : constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
  const descriptor = openSync(path, flags, 0o644);
  try {
    writeSync(descriptor, text);
  } finally {
    closeSync(descriptor);
  }
}
