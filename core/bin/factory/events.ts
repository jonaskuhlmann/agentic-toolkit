// What a session reports in its stream-json output, line by line. Unknown events and
// fields are ignored: Claude Code adds new ones in every release.

import { isObject } from "../shared/files.ts";

type Json = Record<string, unknown>;

export type SessionState = {
  sessionId: string | null;
  /** Claude Code version from the first line. */
  version: string | null;
  /** Message ids of the main session: turns so far, if the last line is missing. */
  messages: Set<string>;
  /** By tool_use_id: the event during the run and the list at the end name the same denial. */
  denials: Map<string, string>;
  /** Commands of tool calls, because the denial event does not repeat them. */
  tools: Map<string, string>;
  limitRejected: boolean;
  resetsAt: Date | null;
  /** The last line of type result. */
  result: Json | null;
  /** The main session went on after that line, for example because background work ended. */
  wentOn: boolean;
};

export const newState = (): SessionState => ({
  sessionId: null, version: null, messages: new Set(), denials: new Map(), tools: new Map(),
  limitRejected: false, resetsAt: null, result: null, wentOn: false,
});

/** One line of output as an event; null for anything that is not a JSON object. */
export function parseEvent(line: string): Json | null {
  try {
    const value: unknown = JSON.parse(line);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : null);
const unixSeconds = (value: unknown) => (typeof value === "number" ? new Date(value * 1000) : null);

/** "Bash: gh pr list", on one line and shortened. */
function describeTool(name: unknown, input: unknown) {
  const values = isObject(input) ? input : {};
  const detail = text(values.command) ?? text(values.file_path) ?? JSON.stringify(values);
  const line = `${text(name) ?? "unknown"}: ${detail.replace(/\s+/g, " ")}`;
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

function applyAssistant(state: SessionState, event: Json) {
  const message = isObject(event.message) ? event.message : {};
  const id = text(message.id);
  // <synthetic> is Claude Code's own text, for example the usage limit message.
  if (id && !event.parent_tool_use_id && message.model !== "<synthetic>") {
    state.messages.add(id);
    state.wentOn = state.result !== null;
  }
  for (const block of Array.isArray(message.content) ? message.content : []) {
    if (isObject(block) && block.type === "tool_use" && text(block.id)) state.tools.set(String(block.id), describeTool(block.name, block.input));
  }
}

function applyResult(state: SessionState, event: Json) {
  state.result = event;
  state.wentOn = false;
  for (const item of Array.isArray(event.permission_denials) ? event.permission_denials : []) {
    if (isObject(item)) state.denials.set(String(item.tool_use_id), describeTool(item.tool_name, item.tool_input));
  }
}

/** Fold one event into the state. */
export function applyEvent(state: SessionState, event: Json) {
  state.sessionId ??= text(event.session_id);
  if (event.type === "assistant") applyAssistant(state, event);
  else if (event.type === "result") applyResult(state, event);
  else if (event.type === "rate_limit_event" && isObject(event.rate_limit_info)) {
    state.limitRejected = event.rate_limit_info.status === "rejected";
    state.resetsAt = state.limitRejected ? unixSeconds(event.rate_limit_info.resetsAt) : null;
  } else if (event.type === "system" && event.subtype === "init") {
    state.version = text(event.claude_code_version);
  } else if (event.type === "system" && event.subtype === "permission_denied") {
    const id = String(event.tool_use_id);
    if (!state.denials.has(id)) state.denials.set(id, state.tools.get(id) ?? describeTool(event.tool_name, {}));
  } else if (event.type === "system" && event.subtype === "api_retry" && isObject(event.usage_limit)) {
    state.resetsAt = unixSeconds(event.usage_limit.resets_at) ?? state.resetsAt;
  }
}

/**
 * Milliseconds the session now waits for quota, or null. Call after applyEvent. Other
 * retries (overload, network) count against the time limit.
 */
export function quotaPause(state: SessionState, event: Json): number | null {
  if (event.type !== "system" || event.subtype !== "api_retry" || event.error_status !== 429) return null;
  if (!state.limitRejected && !isObject(event.usage_limit)) return null;
  return typeof event.retry_delay_ms === "number" ? event.retry_delay_ms : null;
}

/** Did the last turn end by itself, without an error? Then an exit code says nothing about the work. */
export const isComplete = ({ result, wentOn }: SessionState) =>
  result !== null && result.is_error === false && result.terminal_reason === "completed" && !wentOn;

/** Turns so far; the last line counts them itself. */
export const turnCount = (state: SessionState) =>
  typeof state.result?.num_turns === "number" ? state.result.num_turns : state.messages.size;
