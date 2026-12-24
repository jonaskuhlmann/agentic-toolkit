// The Claude Code hook behind `task.ts hook`: a typed skill call names the session and records
// which task it works on. It must never stop the person: any failure ends without output.
import { readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";

import { isObject, realOrSelf } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import { IDE_BLOCK, parsePrompt, stepLabel } from "./session-call.ts";
import type { SkillCall } from "./session-call.ts";
import { appendEntry, lastEntry, localIso, pendingEntry, readEntries } from "./session-map.ts";
import type { SessionEntry } from "./session-map.ts";
import { resolveTarget } from "./session-task.ts";
import type { Resolved } from "./session-task.ts";
import { SESSION_ID, linkSession, sameSubject, stepOf, titleOf } from "./session-use.ts";
import type { Subject } from "./session-use.ts";

export type HookOutput = {
  hookSpecificOutput: {
    hookEventName: "UserPromptSubmit" | "PreToolUse"; sessionTitle?: string; additionalContext?: string;
  };
};

const TICKET = /^#?(\d+|[A-Z][A-Z0-9]*-[1-9]\d*)$/;
const USE_TASK = /^\/use-task\s+(\S+)\s*$/;

/** What to tell Claude when the task is unclear, with the command that links the session afterwards. */
function unclear(call: SkillCall, resolved: Resolved, session: string) {
  const what = call.target ? `"${call.target}"` : "no task";
  const options = resolved.kind === "ambiguous"
    ? ` It matches several: ${resolved.candidates.join(", ")}.`
    : resolved.kind === "none" && call.target ? " It matches no open task or project." : "";
  const command = `bun .agentic-toolkit/bin/task.ts use <task-or-project> --step "${stepLabel(call)}" --session ${session}`;
  return `The session is not linked to a task: /${call.skill} named ${what}.${options} Ask the user which task or project is meant before you continue, ` +
    `then link the session with: ${command}`;
}

type Decision = { subject: Subject; step: string } | { ask: string } | null;

/** Which task and step a skill call means for this session; null when the call is no part of the flow. */
function decide(root: string, session: string, call: SkillCall, last: SessionEntry | null): Decision {
  let subject: Subject;
  if (call.skill === "create-task") {
    // The folder of a new task does not exist yet: the ticket number stands for it.
    if (!call.target || !TICKET.test(call.target)) return null;
    subject = { kind: "ticket", slug: call.target.replace(/^#/, "") };
  } else if (call.target) {
    const resolved = resolveTarget(root, call.target);
    if (resolved.kind === "none" && call.plainWord && last) subject = last;
    else if (resolved.kind === "ambiguous" || resolved.kind === "none") return { ask: unclear(call, resolved, session) };
    else subject = resolved;
  } else if (last) {
    subject = last;
  } else {
    return { ask: unclear(call, { kind: "none" }, session) };
  }
  return { subject, step: stepLabel(call) };
}

const RECOMMEND = (from: string, to: string) =>
  `This session worked on ${from} and now works on ${to}. Recommend a new session for ${to}, but do not hold up the work.`;

/** A typed `/use-task 47`: the person names the task, the step follows from its state. */
function typedUse(root: string, session: string, target: string, now: Date): HookOutput | null {
  const resolved = resolveTarget(root, target);
  if (resolved.kind === "ambiguous" || resolved.kind === "none" || resolved.kind === "ticket") return null; // the skill asks
  const subject: Subject = { kind: resolved.kind, slug: resolved.slug };
  const step = stepOf(root, subject);
  const linked = linkSession(root, session, subject, step, now);
  if (!linked) return null;
  const output = titled(titleOf(subject, step));
  if (linked.previous && !sameSubject(linked.previous, subject)) output.hookSpecificOutput.additionalContext = RECOMMEND(linked.previous.slug, subject.slug);
  return output;
}

/**
 * Handle one hook input. Returns the output for Claude Code, or null when there is nothing to
 * say. Records the link in sessions.jsonl.
 *
 * UserPromptSubmit names the session and links it. PreToolUse (a skill started by Claude) can
 * only link: the name is set by the next prompt, so the entry waits as pending.
 */
export function runHook(input: unknown, { root, now = new Date() }: { root: string; now?: Date }): HookOutput | null {
  if (!isObject(input)) return null;
  const { session_id: session } = input;
  if (typeof session !== "string" || !SESSION_ID.test(session)) return null;
  if (input.hook_event_name === "PreToolUse") return preToolUse(input, session, root, now);
  if (input.hook_event_name !== "UserPromptSubmit" || typeof input.prompt !== "string") return null;
  const text = input.prompt.replace(IDE_BLOCK, "").trim();
  const use = USE_TASK.exec(text);
  const fromCall = use ? typedUse(root, session, use[1], now) : promptCall(parsePrompt(input.prompt), session, root, now);
  if (fromCall?.hookSpecificOutput.sessionTitle) return fromCall;
  // No new name from this input: set a name that is still pending from an earlier link.
  const pending = pendingEntry(root, session);
  if (!pending) return fromCall;
  appendEntry(root, { at: localIso(now), session, title: "set" });
  const output = titled(titleOf(pending, pending.step));
  if (fromCall?.hookSpecificOutput.additionalContext) output.hookSpecificOutput.additionalContext = fromCall.hookSpecificOutput.additionalContext;
  return output;
}

function promptCall(call: SkillCall | null, session: string, root: string, now: Date): HookOutput | null {
  if (!call) return null;
  const last = lastEntry(root, readEntries(root), session);
  const decision = decide(root, session, call, last);
  if (!decision) return null;
  if ("ask" in decision) return context(decision.ask);
  const linked = linkSession(root, session, decision.subject, decision.step, now);
  if (!linked) return null;
  const output = titled(titleOf(decision.subject, decision.step));
  if (last && !sameSubject(last, decision.subject)) output.hookSpecificOutput.additionalContext = RECOMMEND(last.slug, decision.subject.slug);
  return output;
}

function preToolUse(input: Record<string, unknown>, session: string, root: string, now: Date): HookOutput | null {
  if (input.tool_name !== "Skill" || typeof input.agent_id === "string" || !isObject(input.tool_input)) return null;
  const { skill, args } = input.tool_input;
  if (typeof skill !== "string") return null;
  const call = parsePrompt(`/${skill} ${typeof args === "string" ? args : ""}`);
  if (!call) return null;
  const last = lastEntry(root, readEntries(root), session);
  const decision = decide(root, session, call, last);
  if (!decision) return null;
  if ("ask" in decision) return preContext(decision.ask);
  const linked = linkSession(root, session, decision.subject, decision.step, now, "pending");
  if (!linked) return null;
  return last && !sameSubject(last, decision.subject) ? preContext(RECOMMEND(last.slug, decision.subject.slug)) : null;
}

const titled = (sessionTitle: string): HookOutput => ({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", sessionTitle } });

const preContext = (text: string): HookOutput => ({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text } });

function context(text: string): HookOutput {
  return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } };
}

/**
 * The main checkout the session belongs to: CLAUDE_PROJECT_DIR (not the current folder, which
 * may lie in another repository after a cd), else the folder of the input. A linked worktree
 * maps to its main checkout.
 */
export function hookRoot(input: unknown, env: Record<string, string | undefined>, cwd = process.cwd()) {
  const fromInput = isObject(input) && typeof input.cwd === "string" ? input.cwd : null;
  const base = env.CLAUDE_PROJECT_DIR || fromInput || cwd;
  const start = isAbsolute(base) ? base : resolve(cwd, base);
  const common = git(start, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common.status === 0 && common.stdout && basename(common.stdout) === ".git") return realOrSelf(dirname(common.stdout));
  const top = git(start, "rev-parse", "--show-toplevel");
  if (top.status !== 0 || !top.stdout) throw new Error("not inside a Git working tree");
  return realOrSelf(top.stdout);
}

/**
 * `task.ts hook`: read the hook input from stdin and print the JSON answer, if any. Whatever
 * goes wrong prints nothing and returns 0, because a failing hook would drop the person's input.
 */
export function runHookCommand(
  { read = () => readFileSync(0, "utf8"), out = (text) => process.stdout.write(text), env = process.env, now = new Date() }:
  { read?: () => string; out?: (text: string) => void; env?: Record<string, string | undefined>; now?: Date } = {},
) {
  try {
    const input: unknown = JSON.parse(read());
    const output = runHook(input, { root: hookRoot(input, env), now });
    if (output) out(`${JSON.stringify(output)}\n`);
  } catch {
    // nothing to print
  }
  return 0;
}
