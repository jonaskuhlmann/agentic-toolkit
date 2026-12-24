// `task.ts list`: the open tasks, the sessions that work on them and the running sessions
// without a task. Collects data only and writes nothing; list-text.ts turns it into text.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isObject, realOrSelf, within } from "../shared/files.ts";
import { lastEntry, readEntries } from "./session-map.ts";
import { openTasks } from "./session-task.ts";
import { teamHost } from "./start.ts";
import { readStatus } from "./status.ts";
import type { TaskState } from "./status.ts";

export type SessionInfo = { id: string; name: string; status: "busy" | "waiting" | "idle" };

export type TaskRow = {
  slug: string;
  /** null when status.json cannot be read; `problem` says why. */
  state: TaskState | null;
  group: "waiting" | "running" | "paused";
  next: string;
  sessions: SessionInfo[];
  problem?: string;
};

export type TaskOverview = {
  tasks: TaskRow[];
  projects: { slug: string; sessions: SessionInfo[] }[];
  unassigned: SessionInfo[];
  /** false when `claude agents --json` failed, timed out or is missing. */
  sessionsKnown: boolean;
  /** false when the host is Claude Code and its settings hold no hook; null when that does not apply. */
  hookInstalled: boolean | null;
};

/** What to do next, by step. */
export const NEXT_ACTION: Readonly<Partial<Record<TaskState, string>>> = {
  captured: "/create-research",
  research: "/create-design-discussion",
  design: "Clear the questions, then /create-structure-outline",
  outline: "/create-plan",
  plan: "Approve the plan, then task.ts start",
  implementing: "Continue with task.ts start",
  acceptance: "Accept it, then set the state to done",
};

export const CLAUDE_TIMEOUT_MS = 10_000;

type Run = typeof spawnSync;

/** The running sessions of this workspace, or null when `claude agents --json` gives no answer. */
function runningSessions(root: string, run: Run): (SessionInfo & { cwd: string })[] | null {
  let parsed: unknown;
  try {
    const result = run("claude", ["agents", "--json"], { encoding: "utf8", timeout: CLAUDE_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] });
    if (result.error || result.status !== 0 || typeof result.stdout !== "string") return null;
    parsed = JSON.parse(result.stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const sessions: (SessionInfo & { cwd: string })[] = [];
  for (const item of parsed as unknown[]) {
    if (!isObject(item)) continue;
    const { sessionId, name, cwd, status } = item;
    if (typeof sessionId !== "string" || typeof cwd !== "string") continue;
    if (status !== "busy" && status !== "waiting" && status !== "idle") continue;
    // `claude agents` lists sessions of other projects too; only this workspace counts.
    if (!within(realOrSelf(cwd), root)) continue;
    sessions.push({ id: sessionId, name: typeof name === "string" && name ? name : sessionId, status, cwd });
  }
  return sessions;
}

/** True when a Claude Code settings file of the project registers `task.ts hook`. */
function hasHook(root: string) {
  for (const file of ["settings.json", "settings.local.json"]) {
    try {
      if (/task\.ts\\?"? hook/.test(readFileSync(join(root, ".claude", file), "utf8"))) return true;
    } catch {
      // missing or unreadable: no hook there
    }
  }
  return false;
}

function hostIsClaude(root: string) {
  try {
    return teamHost(root) === "claude-code";
  } catch {
    return false;
  }
}

/** Read the state of a task; a broken status.json becomes a problem instead of an error. */
function taskState(root: string, slug: string): { state: TaskState | null; problem?: string } {
  try {
    const read = readStatus(join(root, "tasks", slug));
    if (read.source === "file") return { state: read.status.state };
    if (read.source === "legacy") return { state: read.state };
    return { state: null, problem: "no status.json; create it with task.ts status <slug> --init" };
  } catch (error) {
    return { state: null, problem: error instanceof Error ? error.message : String(error) };
  }
}

/** Collect the overview for a working tree root. Never writes. */
export function collectTasks(root: string, { run = spawnSync }: { run?: Run; now?: Date } = {}): TaskOverview {
  const running = runningSessions(root, run);
  const entries = readEntries(root);
  const open = new Set(openTasks(root));
  const byTask = new Map<string, SessionInfo[]>();
  const byProject = new Map<string, SessionInfo[]>();
  const unassigned: SessionInfo[] = [];
  for (const { cwd: _cwd, ...session } of running ?? []) {
    const last = lastEntry(root, entries, session.id);
    const target = last?.kind === "task" && open.has(last.slug) ? byTask : last?.kind === "project" ? byProject : null;
    if (!target || !last) unassigned.push(session);
    else target.set(last.slug, [...(target.get(last.slug) ?? []), session]);
  }
  const tasks: TaskRow[] = [...open].map((slug) => {
    const { state, problem } = taskState(root, slug);
    const sessions = byTask.get(slug) ?? [];
    const group = state === "blocked" ? "paused" : sessions.some((session) => session.status === "busy") ? "running" : "waiting";
    const next = problem ? "" : state ? (NEXT_ACTION[state] ?? "") : "";
    return { slug, state, group, next, sessions, ...(problem ? { problem } : {}) };
  });
  const projects = [...byProject].map(([slug, sessions]) => ({ slug, sessions })).sort((a, b) => a.slug.localeCompare(b.slug));
  return {
    tasks, projects, unassigned,
    sessionsKnown: running !== null,
    hookInstalled: hostIsClaude(root) ? hasHook(root) : null,
  };
}
