// `run` implements the open phases, or with --phase one of them, without a person: it starts
// one unattended Claude session with the implement skill and reports one of five outcomes.
// The skill does the work, the checks and the check mark; before the start this script checks
// that a run may begin, and after it that the answer fits the document and the worktrees.
// What keeps a run from starting is a TaskError, everything that happens in the session is a
// result.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { findSessions } from "../factory/processes.ts";
import { runSession } from "../factory/session.ts";
import type { SessionDeps, SessionInfo, SessionResult } from "../factory/session.ts";
import { errorMessage } from "../shared/errors.ts";
import { isObject } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import type { Out } from "../shared/output.ts";
import { SLUG } from "../shared/task-slug.ts";
import { CHECK_EXIT, runCheck } from "./check-run.ts";
import { TaskError, TaskUsageError } from "./errors.ts";
import { implementSkill, implementStep, sessionName } from "./launch.ts";
import type { PhaseWorktree } from "./launch.ts";
import { parsePlanPhases } from "./plan-phases.ts";
import { appendEntry, localIso } from "./session-map.ts";
import { choosePhase, phaseRepositories, prepareStart, prepareTask, taskWorktrees } from "./start.ts";
import { changeStatus } from "./status-command.ts";

export type RunAnswer = { result: "passed" | "failed" | "blocked"; reason: string | null };

/** StepResult of the TDD, with the phases that got their check mark in this run. */
export type RunResult = SessionInfo & { phases: number[] } & (
  | { outcome: "passed"; answer: RunAnswer }
  | { outcome: "check_failed" | "session_failed" | "timeout"; reason: string }
  | { outcome: "quota"; reason: string; resetsAt: Date | null }
);

export type RunOptions = {
  phase?: number;
  /** Decides the ports of the session. */
  slot?: number;
  sessionMinutes?: number;
  idleMinutes?: number;
  quotaWaitMinutes?: number;
};

export type RunDeps = { session: Partial<SessionDeps>; out: Out; now: Date; newSessionId: () => string };

const ANSWERS = ["passed", "failed", "blocked"] as const;
const ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["result", "reason"],
  properties: { result: { type: "string", enum: ANSWERS }, reason: { type: ["string", "null"] } },
};

function answerOf(value: unknown): RunAnswer | null {
  if (!isObject(value)) return null;
  const result = ANSWERS.find((item) => item === value.result);
  if (!result || (value.reason !== null && typeof value.reason !== "string")) return null;
  return { result, reason: value.reason };
}

/** Worktrees with changes or untracked files; one that Git cannot read counts as changed. */
function changed(worktrees: PhaseWorktree[]) {
  return worktrees.filter(({ path }) => {
    const status = git(path, "status", "--porcelain");
    return status.status !== 0 || status.stdout !== "";
  });
}

const named = (worktrees: PhaseWorktree[]) => worktrees.map((item) => item.path).join(", ");

/** The numbers of the phases that carry the check mark; throws if the document cannot be read. */
const marksIn = (path: string) =>
  parsePlanPhases(readFileSync(path, "utf8")).filter((phase) => phase.marked).map((phase) => phase.number);

/** As marksIn; none if the document cannot be read. */
function markedPhases(path: string) {
  try {
    return marksIn(path);
  } catch {
    return [];
  }
}

const numbered = (numbers: number[]) => `${numbers.length > 1 ? "phases" : "phase"} ${numbers.join(", ")}`;

/**
 * The progress of a run: the phases that carry the check mark. A mark seen once stays, so
 * that a half written document does not look like progress twice.
 */
function progressOf(path: string, before: number[], out: Out) {
  const seen = new Set(before);
  const told = new Set(before);
  return {
    read() {
      for (const number of marksIn(path)) seen.add(number);
      return [...seen].sort((a, b) => a - b);
    },
    onChange() {
      for (const number of seen) {
        if (!told.has(number)) out(`  phase ${number} done\n`);
        told.add(number);
      }
    },
  };
}

/** Session logs lie outside every repository: they hold the output of arbitrary commands. */
function logPath(env: Record<string, string | undefined>, slug: string, session: string) {
  const state = env.XDG_STATE_HOME || join(env.HOME || homedir(), ".local", "state");
  return join(state, "agentic-toolkit", "runs", `${slug}-${session}.jsonl`);
}

/** The result of a run from the end of its session, checked against document and worktrees. */
function resultOf(session: SessionResult, requested: number[], before: number[], documentPath: string, worktrees: PhaseWorktree[]): RunResult {
  const marked = markedPhases(documentPath);
  const phases = marked.filter((number) => !before.includes(number));
  const { minutes, waitedMinutes, turns, denials, sessionId, log } = session;
  const info = { minutes, waitedMinutes, turns, denials, sessionId, log, phases };
  if (session.outcome === "quota") return { ...info, outcome: "quota", reason: session.reason, resetsAt: session.resetsAt };
  if (session.outcome !== "finished") return { ...info, outcome: session.outcome, reason: session.reason };
  const answer = answerOf(session.structured);
  if (!answer) return { ...info, outcome: "session_failed", reason: "claude gave no answer in the requested format" };
  if (answer.result === "blocked") return { ...info, outcome: "session_failed", reason: answer.reason || `blocked in ${numbered(requested)}` };
  if (answer.result === "failed") return { ...info, outcome: "check_failed", reason: answer.reason || `failed in ${numbered(requested)}` };
  const unmarked = requested.filter((number) => !marked.includes(number));
  if (unmarked.length) {
    const have = unmarked.length > 1 ? "have no check mark in their titles" : "has no check mark in its title";
    return { ...info, outcome: "check_failed", reason: `the skill reported passed, but ${numbered(unmarked)} ${have}` };
  }
  const dirty = changed(worktrees);
  if (dirty.length) {
    return { ...info, outcome: "check_failed", reason: `the skill reported passed, but there are uncommitted changes in ${named(dirty)}` };
  }
  return { ...info, outcome: "passed", answer };
}

/** --phase n: that phase and its worktrees, as start prepares them. */
async function onePhase(cwd: string, slug: string, number: number) {
  const prepared = await prepareStart(cwd, slug, { phase: number, command: "run" });
  const { root, main, taskDirectory, document, phase, worktrees } = prepared;
  if (phase.marked) {
    throw new TaskError(`phase ${phase.number} of tasks/${slug}/${document.name} already carries the check mark; remove it to run the phase again`);
  }
  return { root, main, taskDirectory, document, worktrees, phases: [phase], only: phase };
}

/**
 * Without --phase: every open phase and every worktree bound to the task. A phase that
 * changes no repository is left to the skill.
 */
async function openPhases(cwd: string, slug: string) {
  const task = await prepareTask(cwd, slug, "run");
  const { root, main, taskDirectory, document, binding } = task;
  const phases = task.phases.filter((phase) => !phase.done);
  // Throws: the document has no phase, or none is open.
  if (!phases.length) choosePhase(task);
  for (const phase of phases) phaseRepositories(task, phase);
  const worktrees = taskWorktrees(task, binding.repositories);
  return { root, main, taskDirectory, document, worktrees, phases, only: undefined };
}

/**
 * Implement the open phases of the task, or options.phase, in one unattended session.
 * Throws TaskError when the run does not start.
 */
export async function runImplement(cwd: string, slug: string, options: RunOptions = {}, deps: Partial<RunDeps> = {}): Promise<RunResult> {
  const {
    session: sessionDeps = {}, out = (text) => process.stdout.write(text), now = new Date(), newSessionId = randomUUID,
  } = deps;
  const { slot = 1, sessionMinutes = 120, idleMinutes = 30, quotaWaitMinutes = 300 } = options;
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  if (await runCheck(cwd, slug, { out }) === CHECK_EXIT.block) throw new TaskError("stopped by the check; nothing was started");
  // Before the documents and worktrees are judged: a running session is changing them.
  // Two runs started in the same moment may still miss each other.
  const running = findSessions(`${slug}: `);
  if (running.length) {
    throw new TaskError(`tasks/${slug} already has a running session (PID ${running.join(", ")}); end it with: kill ${running.join(" ")}`);
  }
  const { root, main, taskDirectory, document, worktrees, phases, only } =
    options.phase === undefined ? await openPhases(cwd, slug) : await onePhase(cwd, slug, options.phase);
  const file = `tasks/${slug}/${document.name}`;
  const dirty = changed(worktrees);
  if (dirty.length) throw new TaskError(`uncommitted changes in ${named(dirty)}; commit, stash or discard them first`);
  const documentPath = join(taskDirectory, document.name);
  const before = markedPhases(documentPath);
  const requested = phases.map((phase) => phase.number);
  const session = newSessionId();
  const env = sessionDeps.env ?? process.env;

  changeStatus({
    root, slug, taskDirectory,
    init: false, state: "implementing", responsible: undefined, assignees: undefined,
  }, { out, now });
  try {
    appendEntry(main, { at: localIso(now), session, kind: "task", slug, step: implementStep(only?.number) });
  } catch (error) {
    out(`warning: cannot record the session link in .agentic-toolkit/sessions.jsonl: ${errorMessage(error)}\n`);
  }
  const log = logPath(env, slug, session);
  const what = only ? `phase ${only.number} "${only.title}"` : numbered(requested);
  out(`task run: ${slug}, ${what} of ${document.name}\n  session ${session}\n  log ${log}\n`);
  const ended = await runSession({
    prompt: `/${implementSkill(document.kind)} ${file} ${only ? `phase ${only.number}` : "all open phases"}, unattended run`,
    cwd: main,
    worktrees: worktrees.map((item) => item.path),
    slot,
    limits: { sessionMinutes, idleMinutes, quotaWaitMinutes },
    progress: progressOf(documentPath, before, out),
    log,
    model: "opus",
    name: sessionName(slug, only?.number),
    sessionId: session,
    schema: ANSWER_SCHEMA,
  }, sessionDeps);
  return resultOf(ended, requested, before, documentPath, worktrees);
}
