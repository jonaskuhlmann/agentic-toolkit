// Ends every process of a session. Claude runs each command in a process group of its own,
// so a signal to Claude's group does not reach them: SIGTERM lets Claude clean up itself,
// and the rest is found by the session key in its environment (Linux, /proc). Processes
// with a cleared environment and Docker containers are not found.

import type { ChildProcess } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";

import { SESSION_VARIABLE } from "./command.ts";
import type { Clock } from "./time-limit.ts";

const CLAUDE_GRACE_MS = 10_000;
const REST_GRACE_MS = 2_000;
const POLL_MS = 50;
const ROUNDS = 5;

export const GROUP = process.platform !== "win32";

const sleep = (clock: Clock, ms: number) => new Promise<void>((done) => { clock.after(ms, done); });

const gone = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null || child.pid === undefined;

function signalPid(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(pid, signal);
  } catch {
    // already gone
  }
}

/** The NUL-separated entries of /proc/<pid>/<file>. */
const procEntries = (pid: string, file: "environ" | "cmdline") => readFileSync(`/proc/${pid}/${file}`, "utf8").split("\0");

/** Pids of the processes that match; one that cannot be read does not. */
function matchingPids(matches: (pid: string) => boolean): number[] {
  let pids: string[];
  try {
    pids = readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  } catch {
    return []; // no /proc, for example on macOS
  }
  return pids.filter((pid) => {
    try {
      return matches(pid);
    } catch {
      return false; // ended meanwhile, or another user's process
    }
  }).map(Number);
}

/** Pids whose environment holds the entry, for example "FACTORY_SESSION=<key>". */
export function findProcesses(entry: string): number[] {
  return matchingPids((pid) => procEntries(pid, "environ").includes(entry));
}

/**
 * Pids of running sessions whose --name starts with the prefix. The arguments tell Claude
 * from what it starts: its children inherit the environment only.
 */
export function findSessions(namePrefix: string): number[] {
  return matchingPids((pid) =>
    procEntries(pid, "cmdline").some((arg, index, args) => arg === "--name" && !!args[index + 1]?.startsWith(namePrefix))
    && procEntries(pid, "environ").some((entry) => entry.startsWith(`${SESSION_VARIABLE}=`)));
}

/** End Claude and the rest at once, without waiting: for the exit event of the caller. */
export function killAll(child: ChildProcess | undefined, entry: string) {
  if (child && !gone(child)) signalPid(GROUP ? -child.pid! : child.pid!, "SIGKILL");
  for (let round = 0; round < ROUNDS; round += 1) {
    const rest = findProcesses(entry);
    if (!rest.length) return;
    for (const pid of rest) signalPid(pid, "SIGKILL");
  }
}

/** SIGTERM to Claude's process group, SIGKILL if it does not end. */
export async function endClaude(child: ChildProcess, clock: Clock, grace = CLAUDE_GRACE_MS) {
  if (gone(child)) return;
  const target = GROUP ? -child.pid! : child.pid!;
  signalPid(target, "SIGTERM");
  const until = clock.now() + grace;
  while (!gone(child) && clock.now() < until) await sleep(clock, POLL_MS);
  if (!gone(child)) signalPid(target, "SIGKILL");
}

/** End what still carries the entry; returns the pids that survived every round. */
export async function endRest(entry: string, clock: Clock, grace = REST_GRACE_MS): Promise<number[]> {
  for (let round = 0; round < ROUNDS; round += 1) {
    let rest = findProcesses(entry);
    if (!rest.length) return [];
    for (const pid of rest) signalPid(pid, "SIGTERM");
    const until = clock.now() + grace;
    while (rest.length && clock.now() < until) {
      await sleep(clock, POLL_MS);
      rest = findProcesses(entry);
    }
    for (const pid of rest) signalPid(pid, "SIGKILL");
    await sleep(clock, POLL_MS);
  }
  return findProcesses(entry);
}
