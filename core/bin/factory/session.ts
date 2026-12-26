// runSession is the only place that starts Claude without a person present. It applies the
// factory's deny list, environment, ports and time limits, watches the caller's progress
// value, waits for quota inside the session and leaves no process behind. Expected
// failures are results, not exceptions.

import { spawn as nodeSpawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { errorMessage } from "../shared/errors.ts";
import { writeBlockedPrograms } from "./blocked-programs.ts";
import { SESSION_VARIABLE, checkRequest, sessionCommand, settingsPath } from "./command.ts";
import type { Env, SessionCommand, SessionRequest } from "./command.ts";
import { removeContainers, removeContainersNow } from "./containers.ts";
import { denyListProblem } from "./deny-list.ts";
import { applyEvent, isComplete, newState, parseEvent, quotaPause, turnCount } from "./events.ts";
import type { SessionState } from "./events.ts";
import { GROUP, endClaude, endRest, killAll } from "./processes.ts";
import { enter, stoppedBy } from "./shutdown.ts";
import { startTimeLimit, systemClock } from "./time-limit.ts";
import type { Clock, Limit } from "./time-limit.ts";

export type { SessionRequest } from "./command.ts";

export type SessionOutcome =
  /** Claude ended without an error; whether the work is good is for the caller to check. */
  | { outcome: "finished"; text: string; structured: unknown }
  | { outcome: "session_failed" | "timeout"; reason: string }
  /** The reset lies beyond quotaWaitMinutes; null if Claude did not name it. */
  | { outcome: "quota"; reason: string; resetsAt: Date | null };

/** What is known about a session, however it ended. */
export type SessionInfo = {
  /** Without waiting for quota. */
  minutes: number;
  waitedMinutes: number;
  turns: number;
  /** "Bash: gh pr list", shortened. */
  denials: string[];
  sessionId: string | null;
  log: string;
};

export type SessionResult = SessionInfo & SessionOutcome;

export type SessionDeps = {
  spawn: (command: string, args: string[], options: {
    cwd: string; env: Record<string, string>; detached: boolean; stdio: ["ignore", "pipe", "pipe"];
  }) => ChildProcess;
  clock: Clock;
  env: Env;
  /** Path of the claude program; default is the one on PATH. */
  claude?: string;
};

type Ending = { code: number | null; signal: NodeJS.Signals | null; error?: Error };

const RULES = new URL("unattended.md", import.meta.url);
const OUTPUT_GRACE_MS = 2_000;
const PROGRESS_MS = 15_000;
const MINUTE = 60_000;
const minutes = (ms: number) => Math.round((ms / MINUTE) * 100) / 100;
const firstLine = (value: unknown) => (typeof value === "string" ? value.trim().split("\n")[0].slice(0, 300) : "");

/** Complete lines of a stream, also when a chunk ends within one. */
function eachLine(stream: NodeJS.ReadableStream | null, onLine: (line: string) => void) {
  let rest = "";
  stream?.setEncoding("utf8");
  stream?.on("data", (chunk: string) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) onLine(line);
  });
  stream?.on("end", () => {
    if (rest.trim()) onLine(rest);
    rest = "";
  });
}

/**
 * Read the progress value every 15 seconds and report each change. stop() ends the reading,
 * finish() reads a last time and waits for every onChange.
 */
function watchProgress(
  progress: SessionRequest["progress"], clock: Clock, changed: () => void, failed: (error: unknown) => void,
) {
  /** JSON of the last value that could be read. */
  let last: string | undefined;
  let calls = Promise.resolve();
  let cancel = () => {};
  const check = () => {
    if (!progress) return;
    try {
      const value = progress.read();
      const text = JSON.stringify(value);
      if (last !== undefined && text !== last) {
        changed();
        calls = calls.then(() => progress.onChange?.(value)).catch(failed);
      }
      last = text;
    } catch {
      // Unreadable now, for example half written: nothing changed.
    }
  };
  const next = () => {
    cancel = clock.after(PROGRESS_MS, () => {
      check();
      next();
    });
  };
  check();
  if (progress) next();
  return {
    stop: () => cancel(),
    async finish() {
      cancel();
      check();
      await calls;
    },
  };
}

function outcomeOf(state: SessionState, ending: Ending, expired: Limit | null, request: SessionRequest, stderr: string): SessionOutcome {
  const { result } = state;
  const { sessionMinutes, idleMinutes } = request.limits;
  if (expired === "idle") return { outcome: "timeout", reason: `idle limit: session ended after ${idleMinutes} minutes without output` };
  if (expired) {
    const without = request.progress ? " without progress" : "";
    return { outcome: "timeout", reason: `time limit: session ended after ${sessionMinutes} minutes${without}` };
  }
  if (ending.error) return { outcome: "session_failed", reason: `cannot start claude: ${ending.error.message}` };
  if (!result) {
    const how = ending.signal ? `signal ${ending.signal}` : `exit ${ending.code}`;
    return { outcome: "session_failed", reason: `claude ended without a result (${how})${stderr && `: ${stderr}`}` };
  }
  // subtype is "success" even here; only these two fields show the failure.
  if (result.api_error_status === 429) {
    return { outcome: "quota", reason: firstLine(result.result) || "usage limit reached", resetsAt: state.resetsAt };
  }
  if (result.is_error === true) {
    return { outcome: "session_failed", reason: firstLine(result.result) || stderr || `claude ended with exit ${ending.code}` };
  }
  // Up to 2.1.353 claude -p can exit with 1 after a complete result.
  if (ending.code !== 0 && !(ending.code === 1 && isComplete(state))) {
    const how = ending.signal ? `signal ${ending.signal}` : `exit ${ending.code}`;
    return { outcome: "session_failed", reason: `claude ended with ${how} after its result${stderr && `: ${stderr}`}` };
  }
  if (request.schema && result.structured_output == null) {
    return { outcome: "session_failed", reason: "claude gave no answer in the requested format" };
  }
  return { outcome: "finished", text: typeof result.result === "string" ? result.result : "", structured: result.structured_output ?? null };
}

/** Start one Claude session and wait for its end. */
export async function runSession(request: SessionRequest, deps: Partial<SessionDeps> = {}): Promise<SessionResult> {
  const { spawn = nodeSpawn, clock = systemClock, env = process.env, claude } = deps;
  checkRequest(request);
  const state = newState();
  const finish = (outcome: SessionOutcome, time = { active: 0, waited: 0 }): SessionResult => ({
    minutes: minutes(time.active), waitedMinutes: minutes(time.waited), turns: turnCount(state),
    denials: [...state.denials.values()], sessionId: state.sessionId, log: request.log, ...outcome,
  });

  mkdirSync(dirname(request.log), { recursive: true });
  const logFile = openSync(request.log, "a", 0o600);
  const logLine = (line: string) => writeSync(logFile, `${line}\n`);
  const note = (values: Record<string, unknown>) => logLine(JSON.stringify({ type: "factory", at: new Date().toISOString(), ...values }));
  const folder = mkdtempSync(join(tmpdir(), "factory-"));
  const removeFolder = () => rmSync(folder, { recursive: true, force: true });
  let leave = () => {};
  try {
    const problem = denyListProblem(settingsPath(request));
    if (problem) {
      note({ event: "not_started", reason: problem });
      return finish({ outcome: "session_failed", reason: problem });
    }
    const signal = stoppedBy();
    if (signal) return finish({ outcome: "session_failed", reason: `stopped by ${signal}` });
    const ghConfigDir = join(folder, "gh");
    const blockedDir = join(folder, "bin");
    mkdirSync(ghConfigDir);
    writeBlockedPrograms(blockedDir);
    const sessionKey = randomUUID();
    const rules = readFileSync(RULES, "utf8");
    const command = sessionCommand(request, { env, sessionKey, ghConfigDir, blockedDir, rules, ...(claude && { claude }) });
    note({ event: "start", command: command.command, args: command.args, cwd: command.cwd, ports: command.env.FACTORY_PORTS });
    const { ending, expired, stopped, time, stderr } = await runClaude(command, `${SESSION_VARIABLE}=${sessionKey}`);
    const result = finish(stopped
      ? { outcome: "session_failed", reason: `stopped by ${stopped}` }
      : outcomeOf(state, ending, expired, request, stderr), time);
    note({
      event: "end", ...result, longestSilenceMinutes: minutes(time.longestSilence),
      exit: ending.code, signal: ending.signal, version: state.version,
    });
    return result;
  } finally {
    closeSync(logFile);
    removeFolder();
    leave();
  }

  async function runClaude({ command, args, cwd, env: childEnv }: SessionCommand, entry: string) {
    let child: ChildProcess | undefined;
    let stopped: NodeJS.Signals | null = null;
    leave = enter({
      stop(signal) {
        stopped = signal;
        note({ event: "stopped", signal });
        if (child) void endClaude(child, clock);
      },
      kill() {
        killAll(child, entry);
        if (child) removeContainersNow(childEnv);
        removeFolder();
      },
    });
    let limit: ReturnType<typeof startTimeLimit> | undefined;
    // Read before the start, so that the first value is the one Claude found.
    const watch = watchProgress(request.progress, clock, () => limit?.restart(),
      (error) => note({ event: "progress_failed", reason: errorMessage(error) }));
    try {
      child = spawn(command, args, { cwd, env: childEnv, detached: GROUP, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      // Bun and Node report a missing program or folder partly by throwing.
      const failure = error instanceof Error ? error : new Error(errorMessage(error));
      watch.stop();
      const time = { active: 0, waited: 0, longestSilence: 0 };
      return { ending: { code: null, signal: null, error: failure }, expired: null, stopped, time, stderr: "" };
    }
    let expired: Limit | null = null;
    let stderr = "";
    const { sessionMinutes, idleMinutes } = request.limits;
    const timer = startTimeLimit(clock, { sessionMs: sessionMinutes * MINUTE, idleMs: idleMinutes * MINUTE }, (which) => {
      expired = which;
      note({ event: "time_limit", limit: which });
      void endClaude(child, clock);
    });
    limit = timer;
    eachLine(child.stdout, (line) => {
      // Every line counts, also those of subagents (parent_tool_use_id) and their progress.
      timer.output();
      logLine(line);
      const event = parseEvent(line);
      if (!event) return;
      applyEvent(state, event);
      const pause = quotaPause(state, event);
      if (pause === null) timer.resume();
      else timer.pause(pause);
    });
    eachLine(child.stderr, (line) => {
      timer.output();
      stderr = line.trim().slice(0, 300);
      note({ event: "stderr", line });
    });
    const closed = new Promise<void>((done) => { child.once("close", () => done()); });
    const ending = await new Promise<Ending>((done) => {
      child.once("error", (error) => { if (child.pid === undefined) done({ code: null, signal: null, error }); });
      child.once("exit", (code, signal) => done({ code, signal }));
    });
    const time = timer.stop();
    watch.stop();
    const left = await endRest(entry, clock);
    if (left.length) note({ event: "processes_left", pids: left });
    const problem = ending.error ? null : await removeContainers(childEnv);
    if (problem) note({ event: "containers_left", project: childEnv.COMPOSE_PROJECT_NAME, reason: problem });
    // Read what is still in the pipe, but do not wait for a process that holds it open.
    if (!ending.error) {
      let cancel = () => {};
      const grace = new Promise<void>((done) => { cancel = clock.after(OUTPUT_GRACE_MS, done); });
      await Promise.race([closed, grace]);
      cancel(); // a timer left behind would keep the caller alive
    }
    child.stdout?.destroy();
    child.stderr?.destroy();
    // Nothing of the session runs any more: a check mark set just before the end counts.
    await watch.finish();
    return { ending, expired, stopped, time, stderr };
  }
}
