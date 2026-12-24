// `task.ts use`: link a session to a task or project by hand, after a question or in a free
// session. The typed `/use-task` call in the hook does the same through linkSession.
import { join } from "node:path";

import { ScriptError } from "../shared/errors.ts";
import type { Out } from "../shared/output.ts";
import { TaskUsageError } from "./errors.ts";
import { appendEntry, lastEntry, localIso, readEntries } from "./session-map.ts";
import type { SessionEntry } from "./session-map.ts";
import { resolveTarget } from "./session-task.ts";
import type { Resolved } from "./session-task.ts";
import { readStatus } from "./status.ts";

export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const STEP = /^[a-z][a-z0-9-]*( p[1-9]\d*)?$/;

export type Subject = { kind: "task" | "project" | "ticket"; slug: string };

export const sameSubject = (a: Subject, b: Subject) => a.kind === b.kind && a.slug === b.slug;

/** `implement` without a phase continues `implement p2`: the phase is not lost. */
export const sameStep = (previous: string | null, next: string | null) =>
  previous === next || (next === "implement" && previous !== null && previous.startsWith("implement "));

/** The step a task is at, as written in a session name; a project has none. */
export function stepOf(root: string, subject: Subject): string | null {
  if (subject.kind !== "task") return null;
  try {
    const read = readStatus(join(root, "tasks", subject.slug));
    const state = read.source === "file" ? read.status.state : read.source === "legacy" ? read.state : null;
    if (state === "captured") return "task";
    if (state === "implementing") return "implement";
    if (state === "research" || state === "design" || state === "outline" || state === "plan" || state === "acceptance") return state;
    return null;
  } catch {
    return null;
  }
}

/** The session name for a link: `<slug>: <step>`, or the slug alone without a step. */
export const titleOf = (subject: Subject, step: string | null) => (step ? `${subject.slug}: ${step}` : subject.slug);

/**
 * Record the link of a session unless it already holds. Returns the new entry, or null when the
 * session already works on this subject at this step.
 */
export function linkSession(
  root: string, session: string, subject: Subject, step: string | null, now: Date, title?: "pending",
): { entry: SessionEntry; previous: SessionEntry | null } | null {
  const previous = lastEntry(root, readEntries(root), session);
  if (previous && sameSubject(previous, subject) && sameStep(previous.step, step)) return null;
  const entry: SessionEntry = { at: localIso(now), session, kind: subject.kind, slug: subject.slug, step, ...(title ? { title } : {}) };
  appendEntry(root, entry);
  return { entry, previous };
}

const candidates = (resolved: Resolved) => (resolved.kind === "ambiguous" ? resolved.candidates.join(", ") : "");

/**
 * `use <slug|number>`: link the session. Several matches, an unknown name or a missing session id
 * end with an error the caller prints (exit 2).
 */
export function runUse(
  root: string,
  { target, step, session, out, now = new Date() }:
  { target: string; step: string | undefined; session: string | undefined; out: Out; now?: Date },
) {
  if (!session) throw new ScriptError("no session id: CLAUDE_CODE_SESSION_ID is not set; pass --session <id>");
  if (!SESSION_ID.test(session)) throw new TaskUsageError(`invalid session id: ${JSON.stringify(session)}`);
  if (step !== undefined && !STEP.test(step)) throw new TaskUsageError(`invalid --step: ${JSON.stringify(step)} (use a step like plan or "implement p2")`);
  const resolved = resolveTarget(root, target);
  if (resolved.kind === "ambiguous") throw new ScriptError(`"${target}" matches several: ${candidates(resolved)}; name one by its slug`);
  if (resolved.kind === "none") throw new ScriptError(`"${target}" matches no open task or project`);
  const subject: Subject = { kind: resolved.kind, slug: resolved.slug };
  const chosen = step ?? stepOf(root, subject);
  const linked = linkSession(root, session, subject, chosen, now, "pending");
  const title = titleOf(subject, chosen);
  out(linked
    ? `Linked session ${session} to ${title}. The session name follows with the next message.\n`
    : `Session ${session} already works on ${title}; nothing to change.\n`);
  return 0;
}
