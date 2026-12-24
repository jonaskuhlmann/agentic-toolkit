// The Claude Code hook behind `task.ts hook`: a typed skill call names the session and records
// which task it works on. It must never stop the person: any failure ends without output.
import { readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";

import { isObject, realOrSelf } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import { parsePrompt, stepLabel } from "./session-call.ts";
import type { SkillCall } from "./session-call.ts";
import { appendEntry, lastEntry, localIso, readEntries } from "./session-map.ts";
import type { SessionEntry } from "./session-map.ts";
import { resolveTarget } from "./session-task.ts";
import type { Resolved } from "./session-task.ts";

export type HookOutput = {
  hookSpecificOutput: { hookEventName: "UserPromptSubmit"; sessionTitle?: string; additionalContext?: string };
};

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const TICKET = /^#?(\d+|[A-Z][A-Z0-9]*-[1-9]\d*)$/;

type Subject = { kind: "task" | "project" | "ticket"; slug: string };

const sameSubject = (a: Subject, b: Subject) => a.kind === b.kind && a.slug === b.slug;

/** `implement` without a phase continues `implement p2`: the phase is not lost. */
const sameStep = (previous: string | null, next: string) =>
  previous === next || (next === "implement" && previous !== null && previous.startsWith("implement "));

function unclear(call: SkillCall, resolved: Resolved) {
  const what = call.target ? `"${call.target}"` : "no task";
  const options = resolved.kind === "ambiguous"
    ? ` It matches several: ${resolved.candidates.join(", ")}.`
    : resolved.kind === "none" && call.target ? " It matches no open task or project." : "";
  return `The session is not linked to a task: /${call.skill} named ${what}.${options} Ask the user which task or project is meant before you continue.`;
}

/**
 * Handle one hook input. Returns the output for Claude Code, or null when there is nothing to
 * say. Records the link in sessions.jsonl.
 */
export function runHook(input: unknown, { root, now = new Date() }: { root: string; now?: Date }): HookOutput | null {
  if (!isObject(input) || input.hook_event_name !== "UserPromptSubmit") return null;
  const { session_id: session, prompt } = input;
  if (typeof session !== "string" || !SESSION_ID.test(session) || typeof prompt !== "string") return null;
  const call = parsePrompt(prompt);
  if (!call) return null;
  const entries = readEntries(root);
  const last = lastEntry(root, entries, session);

  let subject: Subject;
  if (call.skill === "create-task") {
    // The folder of a new task does not exist yet: the ticket number stands for it.
    if (!call.target || !TICKET.test(call.target)) return null;
    subject = { kind: "ticket", slug: call.target.replace(/^#/, "") };
  } else if (call.target) {
    const resolved = resolveTarget(root, call.target);
    if (resolved.kind === "none" && call.plainWord && last) subject = last;
    else if (resolved.kind === "ambiguous" || resolved.kind === "none") return context(unclear(call, resolved));
    else subject = resolved;
  } else if (last) {
    subject = last;
  } else {
    return context(unclear(call, { kind: "none" }));
  }

  const step = stepLabel(call);
  if (last && sameSubject(last, subject) && sameStep(last.step, step)) return null;
  const entry: SessionEntry = { at: localIso(now), session, kind: subject.kind, slug: subject.slug, step };
  appendEntry(root, entry);
  const output: HookOutput = { hookSpecificOutput: { hookEventName: "UserPromptSubmit", sessionTitle: `${subject.slug}: ${step}` } };
  if (last && !sameSubject(last, subject)) {
    output.hookSpecificOutput.additionalContext =
      `This session worked on ${last.slug} and now works on ${subject.slug}. Recommend a new session for ${subject.slug}, but do not hold up the work.`;
  }
  return output;
}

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
