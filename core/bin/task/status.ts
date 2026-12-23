// The status lives in tasks/<slug>/status.json of the working tree the script is run
// from (the documentation repository's main checkout, or the task worktree of a
// single repository). Identities are Git user names; no email address is written.
// A task without status.json whose numbered task artifact (01-task.md) still carries
// a `status:` frontmatter key is read as that state and reported as legacy; its
// status.json is written on the next explicit status change.

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { ScriptError, errorMessage } from "../shared/errors.ts";
import { isObject, isRegularFile } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import type { Out } from "../shared/output.ts";
import { TaskError, TaskUsageError } from "./errors.ts";

export const SCHEMA_VERSION = 1;

/** The task lifecycle in order; a task moves forward along it, never back. */
export const LIFECYCLE = ["captured", "research", "design", "outline", "plan", "implementing", "acceptance", "done"] as const;

/** States outside the lifecycle: blocked pauses an open task, cancelled closes it. */
export const SIDE_STATES = ["blocked", "cancelled"] as const;

export const STATES = [...LIFECYCLE, ...SIDE_STATES] as const;

export type TaskState = (typeof STATES)[number];
export type Binding = { branch: string | null; repositories: string[] };
export type HistoryEntry = { state: TaskState; on: string; by: string; change?: string };
export type TaskStatus = {
  schema_version: number; state: TaskState; responsible: string; assignees: string[];
  binding: Binding; updated: string; history: HistoryEntry[];
};
export type StatusRead =
  | { source: "file"; status: TaskStatus }
  | { source: "legacy"; state: TaskState; artifact: string }
  | { source: "none" };

export function isState(value: unknown): value is TaskState {
  const states: readonly unknown[] = STATES;
  return states.includes(value);
}

export const CLOSED: readonly TaskState[] = ["done", "cancelled"];

export const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const STATUS_KEYS = ["assignees", "binding", "history", "responsible", "schema_version", "state", "updated"];

export const BINDING_KEYS = ["branch", "repositories"];

export const TASK_ARTIFACT = /^(\d{2,})-task\.md$/;

export function sameKeys(value: object, keys: readonly string[]) {
  return Object.keys(value).sort().join(",") === keys.join(",");
}

/**
 * A Git user name as stored in status.json: a nonempty single line without an email
 * address and without the comma that separates --assignees entries.
 */
export function validIdentity(value: unknown): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && !/[\r\n,@<>]/.test(value);
}

export function validRepositoryName(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

/** Validate a parsed status.json; return it unchanged or throw TaskError naming the problem. */
export function validateStatus(value: unknown): TaskStatus {
  if (!isObject(value)) throw new TaskError("status must be a JSON object");
  if (!sameKeys(value, STATUS_KEYS)) throw new TaskError(`status requires exactly the fields ${STATUS_KEYS.join(", ")}`);
  if (value.schema_version !== SCHEMA_VERSION) {
    throw new TaskError(`unsupported schema_version ${JSON.stringify(value.schema_version)}; this toolkit reads ${SCHEMA_VERSION}`);
  }
  if (!isState(value.state)) throw new TaskError(`unknown state ${JSON.stringify(value.state)}`);
  if (!validIdentity(value.responsible)) throw new TaskError("responsible must be one Git user name");
  if (!Array.isArray(value.assignees) || !value.assignees.every(validIdentity)) {
    throw new TaskError("assignees must be a list of Git user names");
  }
  if (new Set(value.assignees).size !== value.assignees.length) throw new TaskError("assignees must be unique");
  const { binding } = value;
  if (!isObject(binding) || !sameKeys(binding, BINDING_KEYS)) {
    throw new TaskError(`binding requires exactly the fields ${BINDING_KEYS.join(", ")}`);
  }
  if (binding.branch !== null && (typeof binding.branch !== "string" || !binding.branch)) {
    throw new TaskError("binding.branch must be a branch name or null");
  }
  if (!Array.isArray(binding.repositories) || !binding.repositories.every(validRepositoryName)) {
    throw new TaskError("binding.repositories must be a list of repository names");
  }
  if (new Set(binding.repositories).size !== binding.repositories.length) {
    throw new TaskError("binding.repositories must be unique");
  }
  if (binding.repositories.length && binding.branch === null) {
    throw new TaskError("binding.branch must name the branch of the bound repositories");
  }
  if (typeof value.updated !== "string" || !DATE.test(value.updated)) throw new TaskError("updated must be a YYYY-MM-DD date");
  if (!Array.isArray(value.history) || value.history.length === 0) throw new TaskError("history must be a nonempty list");
  const history: unknown[] = value.history;
  for (const entry of history) {
    const keys = isObject(entry) ? Object.keys(entry).sort().join(",") : "";
    if (!isObject(entry) || (keys !== "by,on,state" && keys !== "by,change,on,state")) {
      throw new TaskError("history entries hold exactly state, on and by, plus an optional change");
    }
    if (!isState(entry.state)) throw new TaskError(`unknown state in history: ${JSON.stringify(entry.state)}`);
    if (typeof entry.on !== "string" || !DATE.test(entry.on)) throw new TaskError("history dates must be YYYY-MM-DD");
    if (!validIdentity(entry.by)) throw new TaskError("history entries name a Git user name in by");
    if ("change" in entry && (typeof entry.change !== "string" || !entry.change || /[\r\n]/.test(entry.change))) {
      throw new TaskError("history change must be a nonempty single line");
    }
  }
  const last = history.at(-1);
  if (!isObject(last) || last.state !== value.state) throw new TaskError("the last history entry must name the current state");
  return value as TaskStatus;
}

export function serializeStatus(value: TaskStatus) {
  const { schema_version, state, responsible, assignees, binding, updated, history } = validateStatus(value);
  const ordered = {
    schema_version,
    state,
    responsible,
    assignees,
    binding: { branch: binding.branch, repositories: binding.repositories },
    updated,
    history,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** Local calendar date as YYYY-MM-DD. */
export function localDate(now = new Date()) {
  const pad = (number: number) => String(number).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * State from the `status:` frontmatter key of the lowest numbered task artifact, or
 * null. Only the first frontmatter block is read; quotes around the value are dropped.
 */
export function legacyState(taskDirectory: string): { state: TaskState; artifact: string } | null {
  const artifacts = readdirSync(taskDirectory)
    .filter((name) => TASK_ARTIFACT.test(name) && isRegularFile(join(taskDirectory, name)))
    .sort((a, b) => Number(TASK_ARTIFACT.exec(a)?.[1]) - Number(TASK_ARTIFACT.exec(b)?.[1]));
  if (!artifacts.length) return null;
  const text = readFileSync(join(taskDirectory, artifacts[0]), "utf8").replace(/\r\n/g, "\n");
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!frontmatter) return null;
  const line = frontmatter[1].split("\n").find((entry) => /^status\s*:/.test(entry));
  if (!line) return null;
  const raw = line.slice(line.indexOf(":") + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!isState(raw)) throw new TaskError(`${artifacts[0]} frontmatter names an unknown status: ${JSON.stringify(raw)}`);
  return { state: raw, artifact: artifacts[0] };
}

/**
 * Read the status of a task: { source: "file", status } from status.json,
 * { source: "legacy", state, artifact } from the task artifact's frontmatter, or
 * { source: "none" }. An unreadable or invalid status.json throws.
 */
export function readStatus(taskDirectory: string): StatusRead {
  const path = join(taskDirectory, "status.json");
  if (existsSync(path)) {
    if (!isRegularFile(path)) throw new TaskError("status.json must be a regular file");
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      throw new TaskError(`cannot read status.json: ${errorMessage(error)}`);
    }
    try {
      return { source: "file", status: validateStatus(parsed) };
    } catch (error) {
      throw new TaskError(`invalid status.json: ${errorMessage(error)}`);
    }
  }
  const legacy = legacyState(taskDirectory);
  return legacy ? { source: "legacy", ...legacy } : { source: "none" };
}

/**
 * Outcome of a state change request: "set" (write), "unchanged" (same state) or
 * "kept" (the task is already further along). Throws for a closed task.
 */
export function transition(current: TaskState, target: TaskState): "set" | "unchanged" | "kept" {
  if (!isState(target)) throw new TaskUsageError(`unknown state: ${target} (choices: ${STATES.join(", ")})`);
  if (current === target) return "unchanged";
  if (CLOSED.includes(current)) throw new TaskError(`task is ${current}; its state is not changed`);
  const side: readonly TaskState[] = SIDE_STATES;
  const order: readonly TaskState[] = LIFECYCLE;
  if (current === "blocked" || side.includes(target)) return "set";
  return order.indexOf(target) < order.indexOf(current) ? "kept" : "set";
}

export function writeStatus(taskDirectory: string, slug: string, status: TaskStatus) {
  const path = join(taskDirectory, "status.json");
  const temporary = join(taskDirectory, `.status.json.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, serializeStatus(status), { flag: "wx" });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    if (error instanceof ScriptError) throw error;
    throw new TaskError(`cannot write tasks/${slug}/status.json: ${errorMessage(error)}`);
  }
}

/**
 * The first status.json of a task: a new task at captured, or a legacy task whose
 * frontmatter state becomes its first history entry.
 */
export function newStatus(
  read: StatusRead, by: string, today: string, { responsible, assignees }: { responsible?: string; assignees?: string[] } = {},
): TaskStatus {
  const start = read.source === "legacy" ? read.state : "captured";
  const first: HistoryEntry = { state: start, on: today, by };
  if (read.source === "legacy") first.change = `adopted from ${read.artifact} frontmatter`;
  return {
    schema_version: SCHEMA_VERSION,
    state: start,
    responsible: responsible ?? by,
    assignees: assignees ?? [by],
    binding: { branch: null, repositories: [] },
    updated: today,
    history: [first],
  };
}

/** Root of the working tree the script runs in (task worktrees included). */
export function workingRoot(cwd: string) {
  const top = git(cwd, "rev-parse", "--show-toplevel");
  if (top.status !== 0) throw new TaskError(`not inside a Git working tree: ${cwd}`);
  return realpathSync(top.stdout);
}

/** The Git user name of the person running the script. */
export function gitUser(root: string): string {
  const name = git(root, "config", "user.name").stdout;
  if (!name) throw new TaskError("Git user.name is not set; set it with git config user.name <name>");
  if (!validIdentity(name)) throw new TaskError(`Git user.name cannot be stored as an identity: ${JSON.stringify(name)}`);
  return name;
}

/** The task directory tasks/<slug>/ of a working tree; throws when it is missing. */
export function taskDirectoryOf(root: string, slug: string) {
  const taskDirectory = join(root, "tasks", slug);
  if (!existsSync(taskDirectory) || !lstatSync(taskDirectory).isDirectory()) {
    throw new TaskError(`task directory not found: ${join("tasks", slug)}/ in ${root}`);
  }
  return taskDirectory;
}

export function describeStatus(slug: string, read: Exclude<StatusRead, { source: "none" }>, out: Out) {
  if (read.source === "legacy") {
    out(`tasks/${slug}/${read.artifact} (legacy: status from frontmatter; no status.json yet)\n`);
    out(`  state        ${read.state}\n`);
    out("  status.json is written on the next explicit status change.\n");
    return;
  }
  const { status } = read;
  const binding = status.binding.repositories.length
    ? `${status.binding.repositories.join(", ")} on branch ${status.binding.branch ?? "(none)"}`
    : status.binding.branch
      ? `no repository yet, branch ${status.binding.branch}`
      : "(none)";
  out(`tasks/${slug}/status.json\n`);
  out(`  state        ${status.state}\n`);
  out(`  responsible  ${status.responsible}\n`);
  out(`  assignees    ${status.assignees.length ? status.assignees.join(", ") : "(nobody)"}\n`);
  out(`  binding      ${binding}\n`);
  out(`  updated      ${status.updated}\n`);
  const last = status.history[status.history.length - 1];
  out(`  last change  ${last.state} on ${last.on} by ${last.by}${last.change ? ` (${last.change})` : ""}\n`);
}
