// `task.ts list`: the open tasks, the sessions that work on them and the running sessions
// without a task. Collects data only and writes nothing; list-text.ts turns it into text.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isObject, realOrSelf, within } from "../shared/files.ts";
import { lastEntry, readEntries } from "./session-map.ts";
import { openTasks } from "./session-task.ts";
import { pullRequest, tokenSource } from "./pull-requests.ts";
import type { PullInfo } from "./pull-requests.ts";
import { teamHost } from "./start.ts";
import { readStatus } from "./status.ts";
import type { Binding, TaskState } from "./status.ts";
import type { RepositoryEntry } from "../workspace/config.ts";

export type SessionInfo = { id: string; name: string; status: "busy" | "waiting" | "idle" };

export type TaskRow = {
  slug: string;
  /** null when status.json cannot be read; `problem` says why. */
  state: TaskState | null;
  group: "waiting" | "running" | "paused";
  next: string;
  sessions: SessionInfo[];
  /** Pull requests of the bound repositories on the task branch; empty without a binding. */
  pulls: PullInfo[];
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
function taskState(root: string, slug: string): { state: TaskState | null; binding?: Binding; problem?: string } {
  try {
    const read = readStatus(join(root, "tasks", slug));
    if (read.source === "file") return { state: read.status.state, binding: read.status.binding };
    if (read.source === "legacy") return { state: read.state };
    return { state: null, problem: "no status.json; create it with task.ts status <slug> --init" };
  } catch (error) {
    return { state: null, problem: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The repositories listed in workspace.json, or null when it is missing or unreadable. Read
 * leniently on purpose: the installed task script has no workspace script to validate with,
 * and one odd entry must not hide the pull requests of the others.
 */
function listedRepositories(root: string): RepositoryEntry[] | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, ".agentic-toolkit", "workspace.json"), "utf8"));
    if (!isObject(parsed) || !Array.isArray(parsed.repositories)) return null;
    const entries: RepositoryEntry[] = [];
    for (const item of parsed.repositories as unknown[]) {
      if (!isObject(item) || typeof item.name !== "string" || typeof item.url !== "string") continue;
      const { name, url, branch, role, account } = item;
      entries.push({
        name, url, branch: typeof branch === "string" ? branch : "main", role: role as RepositoryEntry["role"],
        // An invalid account stays set as a marker, so it is never used and the answer is unknown.
        ...(account === undefined ? {} : { account: typeof account === "string" ? account : "" }),
      });
    }
    return entries;
  } catch {
    return null;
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
  const repositories = listedRepositories(root);
  const token = tokenSource(run, root);
  const tasks: TaskRow[] = [...open].map((slug) => {
    const { state, binding, problem } = taskState(root, slug);
    const pulls: PullInfo[] = [];
    if (binding?.branch) {
      for (const name of binding.repositories) {
        const entry = repositories?.find((item) => item.name === name);
        if (!entry) pulls.push({ repository: name, state: "unknown" });
        else {
          const pull = pullRequest(entry, binding.branch, { run, token, cwd: root });
          if (pull) pulls.push(pull);
        }
      }
    }
    const sessions = byTask.get(slug) ?? [];
    const group = state === "blocked" ? "paused" : sessions.some((session) => session.status === "busy") ? "running" : "waiting";
    const next = problem ? "" : state ? (NEXT_ACTION[state] ?? "") : "";
    return { slug, state, group, next, sessions, pulls, ...(problem ? { problem } : {}) };
  });
  const projects = [...byProject].map(([slug, sessions]) => ({ slug, sessions })).sort((a, b) => a.slug.localeCompare(b.slug));
  return {
    tasks, projects, unassigned,
    sessionsKnown: running !== null,
    hookInstalled: hostIsClaude(root) ? hasHook(root) : null,
  };
}
