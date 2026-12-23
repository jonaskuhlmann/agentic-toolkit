// Events of real and simulated runs with Claude Code 2.1.319 (24.12.2026), shortened to the
// fields the factory reads. The quota runs used a local stand-in for the API.
const session_id = "877b63d4-bdbf-43bd-84e9-e04f49307a8e";

export const init = { type: "system", subtype: "init", session_id, claude_code_version: "2.1.319", mcp_servers: [] };

export const assistant = (id, content = [], extra = {}) =>
  ({ type: "assistant", message: { id, model: "claude-sonnet-5-5", content }, parent_tool_use_id: null, session_id, ...extra });

export const bash = (id, command) => ({ type: "tool_use", id, name: "Bash", input: { command } });

export const denied = (tool_use_id) => ({
  type: "system", subtype: "permission_denied", tool_name: "Bash", tool_use_id, decision_reason_type: "subcommandResults",
  message: "Permission to use Bash with command bash -c 'gh --version' has been denied.", session_id,
});

export const result = (extra = {}) => ({
  type: "result", subtype: "success", is_error: false, api_error_status: null, terminal_reason: "completed",
  num_turns: 3, duration_ms: 30210, result: "done", permission_denials: [], session_id, ...extra,
});

export const rateLimit = (status, resetsAt, rateLimitType) =>
  ({ type: "rate_limit_event", rate_limit_info: { status, resetsAt, rateLimitType, overageStatus: "rejected" }, session_id });

export const apiRetry = (retry_delay_ms, extra = {}) => ({
  type: "system", subtype: "api_retry", attempt: 1, max_retries: 300, retry_delay_ms,
  error_status: 429, error: "rate_limit", session_id, ...extra,
});

/** Reset beyond the limit for waiting: Claude ends by itself, without api_retry. */
export const quotaFar = [
  init,
  rateLimit("rejected", 1798157828, "seven_day"),
  { ...assistant("6f5d348e-9181-4204-8e88-baf08ac2825c"), message: { id: "6f5d348e-9181-4204-8e88-baf08ac2825c", model: "<synthetic>", content: [] } },
  result({
    is_error: true, api_error_status: 429, terminal_reason: "api_error", num_turns: 1,
    result: "You've hit your weekly limit · resets Dec 25, 1:17am (Europe/Berlin)",
  }),
];
