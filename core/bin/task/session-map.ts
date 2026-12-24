// .agentic-toolkit/sessions.jsonl: which session works on which task. Local, Git-ignored,
// only appended to, so two sessions never overwrite each other. Broken lines are skipped.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readSync, openSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";

import { resolveTarget } from "./session-task.ts";

export const SESSIONS_PATH = ".agentic-toolkit/sessions.jsonl";

/** `pending`: the link is recorded, the session name is set with the next input. */
export type SessionEntry = {
  at: string; session: string;
  kind: "task" | "project" | "ticket"; slug: string; step: string | null;
  title?: "pending";
};

/** The second line of a pending entry: the name is set now. */
export type TitleMark = { at: string; session: string; title: "set" };

const KINDS = ["task", "project", "ticket"];

function isEntry(value: unknown): value is SessionEntry {
  if (value === null || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.at === "string" && typeof entry.session === "string" && entry.session !== "" &&
    typeof entry.kind === "string" && KINDS.includes(entry.kind) && typeof entry.slug === "string" && entry.slug !== "" &&
    (entry.step === null || typeof entry.step === "string") && (entry.title === undefined || entry.title === "pending");
}

function isMark(value: unknown): value is TitleMark {
  if (value === null || typeof value !== "object") return false;
  const mark = value as Record<string, unknown>;
  return typeof mark.at === "string" && typeof mark.session === "string" && mark.session !== "" && mark.title === "set" && mark.kind === undefined;
}

/** All valid lines in file order, links and name marks; a missing or unreadable file gives none. */
export function readLines(root: string): (SessionEntry | TitleMark)[] {
  let text: string;
  try {
    text = readFileSync(join(root, SESSIONS_PATH), "utf8");
  } catch {
    return [];
  }
  const entries: (SessionEntry | TitleMark)[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (isEntry(value) || isMark(value)) entries.push(value);
    } catch {
      // a broken line is skipped
    }
  }
  return entries;
}

/** The links in file order. */
export function readEntries(root: string): SessionEntry[] {
  return readLines(root).filter((line): line is SessionEntry => "kind" in line);
}

/** The latest link of a session while its name is still to be set, else null. */
export function pendingEntry(root: string, session: string): SessionEntry | null {
  let pending: SessionEntry | null = null;
  for (const line of readLines(root)) {
    if (line.session !== session) continue;
    pending = "kind" in line ? (line.title === "pending" ? line : null) : null;
  }
  return pending && effective(root, pending);
}

/** True when the file is empty or ends with a newline. */
function endsWithNewline(path: string) {
  const size = lstatSync(path).size;
  if (size === 0) return true;
  const descriptor = openSync(path, "r");
  try {
    const byte = Buffer.alloc(1);
    readSync(descriptor, byte, 0, 1, size - 1);
    return byte[0] === 0x0a;
  } finally {
    closeSync(descriptor);
  }
}

/** Append one line. A symlink in place of the file stops it. */
export function appendEntry(root: string, entry: SessionEntry | TitleMark) {
  const path = join(root, SESSIONS_PATH);
  mkdirSync(dirname(path), { recursive: true });
  let prefix = "";
  if (existsSync(path)) {
    if (lstatSync(path).isSymbolicLink()) throw new Error(`${SESSIONS_PATH} is a symlink`);
    if (!endsWithNewline(path)) prefix = "\n";
  }
  appendFileSync(path, `${prefix}${JSON.stringify(entry)}\n`);
}

/**
 * A ticket entry (`/create-task #47`) becomes the task once exactly one open folder matches
 * its number; until then it stays a ticket.
 */
export function effective(root: string, entry: SessionEntry): SessionEntry {
  if (entry.kind !== "ticket") return entry;
  const resolved = resolveTarget(root, entry.slug);
  return resolved.kind === "task" ? { ...entry, kind: "task", slug: resolved.slug } : entry;
}

/** The latest entry of a session, with a ticket resolved, or null. */
export function lastEntry(root: string, entries: SessionEntry[], session: string): SessionEntry | null {
  for (let index = entries.length - 1; index >= 0; index--) {
    if (entries[index].session === session) return effective(root, entries[index]);
  }
  return null;
}

/** Local time with its offset, like 2026-12-24T11:40:02+01:00. */
export function localIso(now: Date) {
  const pad = (number: number, width = 2) => String(number).padStart(width, "0");
  const offset = -now.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const zone = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}${zone}`;
}
