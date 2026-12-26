// The parts of runSession that start nothing: call, deny list, events, time limit.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, describe, test } from "node:test";

import { checkRequest, sessionCommand } from "../core/bin/factory/command.ts";
import { denyListProblem } from "../core/bin/factory/deny-list.ts";
import { FactoryError } from "../core/bin/factory/errors.ts";
import { applyEvent, newState, parseEvent, quotaPause, turnCount } from "../core/bin/factory/events.ts";
import { startTimeLimit } from "../core/bin/factory/time-limit.ts";
import { apiRetry, assistant, bash, denied, init, rateLimit } from "./fixtures/session-events.mjs";

const request = (extra = {}) => ({
  prompt: "do it", cwd: "/docs", worktrees: ["/w/a", "/w/b"], slot: 1,
  limits: { sessionMinutes: 1, quotaWaitMinutes: 300 }, log: "/logs/1.jsonl", ...extra,
});

describe("command", () => {
  const context = { env: {}, sessionKey: "key", ghConfigDir: "/empty", blockedDir: "/blocked", rules: "the rules" };

  test("arguments: prompt before --add-dir, absolute settings path", () => {
    const { command, args, cwd } = sessionCommand(request({ agent: "reviewer", schema: { type: "object" } }), context);
    assert.equal(command, "claude");
    assert.equal(cwd, "/docs");
    assert.deepEqual(args, [
      "-p", "do it", "--permission-mode", "auto", "--permission-prompts", "none",
      "--settings", "/docs/.claude/factory.settings.json", "--strict-mcp-config", "--output-format", "stream-json", "--verbose",
      "--append-system-prompt", "the rules", "--append-subagent-system-prompt", "the rules",
      "--agent", "reviewer", "--json-schema", '{"type":"object"}', "--add-dir", "/w/a", "--add-dir", "/w/b",
    ]);
  });

  test("model, name and session id of the caller", () => {
    const { args } = sessionCommand(request({ model: "opus", name: "t: implement p1", sessionId: "id-1" }), context);
    assert.deepEqual(args.slice(args.indexOf("--model"), args.indexOf("--add-dir")),
      ["--model", "opus", "--name", "t: implement p1", "--session-id", "id-1"]);
  });

  test("the environment is an allow list", () => {
    const env = {
      HOME: "/home/x", PATH: "/bin", LC_ALL: "C.UTF-8", GH_TOKEN: "a", GITHUB_TOKEN: "b", JIRA_API_TOKEN: "c",
      ANTHROPIC_API_KEY: "d", SSH_AUTH_SOCK: "/s", XDG_RUNTIME_DIR: "/run", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "e",
    };
    assert.deepEqual(sessionCommand(request({ slot: 3 }), { ...context, env }).env, {
      HOME: "/home/x", PATH: ["/blocked", "/bin"].join(delimiter), LC_ALL: "C.UTF-8", PORT: "42300", FACTORY_PORTS: "42300-42399",
      COMPOSE_PROJECT_NAME: "factory-key", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
      CLAUDE_CODE_RETRY_WATCHDOG: "1", CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS: "18000000",
      GH_CONFIG_DIR: "/empty", GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "false", FACTORY_SESSION: "key",
    });
  });

  test("a token is passed on only when given", () => {
    assert.equal(sessionCommand(request({ claudeToken: "t" }), context).env.CLAUDE_CODE_OAUTH_TOKEN, "t");
  });

  test("wrong arguments of the caller throw", () => {
    checkRequest(request());
    for (const extra of [{ slot: 0 }, { slot: 21 }, { slot: 1.5 }, { prompt: " " }, { prompt: "--help" },
      { limits: { sessionMinutes: 0, quotaWaitMinutes: 300 } }]) {
      assert.throws(() => checkRequest(request(extra)), FactoryError, JSON.stringify(extra));
    }
  });
});

describe("deny list", () => {
  const root = mkdtempSync(join(tmpdir(), "factory-parts-"));
  after(() => rmSync(root, { recursive: true, force: true }));
  const withAutoMode = (autoMode) => JSON.stringify({ permissions: { deny: ["Bash(gh *)"] }, autoMode });
  const cases = [
    ["missing", null, /cannot be read/],
    ["no JSON", '{ "permissions": ', /cannot be read/],
    ["empty file", "", /cannot be read/],
    ["no deny", "{}", /non-empty list/],
    ["deny is no list", '{"permissions":{"deny":"Bash(gh *)"}}', /non-empty list/],
    ["empty list", '{"permissions":{"deny":[]}}', /non-empty list/],
    ["a rule is no text", '{"permissions":{"deny":["Bash(gh *)",1]}}', /non-empty list/],
    ["a rule Claude Code would skip", '{"permissions":{"deny":["Bash(gh *)","Bash(ssh *"]}}', /malformed rule: Bash\(ssh \*/],
    ["text after a rule", '{"permissions":{"deny":["Bash(gh *) x"]}}', /malformed rule/],
    ["autoMode is a list", withAutoMode([]), /autoMode must be an object/],
    ["hard_deny is a text", withAutoMode({ hard_deny: "x" }), /autoMode\.hard_deny must be a list of texts/],
    ["hard_deny holds a number", withAutoMode({ hard_deny: ["$defaults", 5] }), /autoMode\.hard_deny must be a list of texts/],
    ["a broken neighbour drops hard_deny too", withAutoMode({ soft_deny: "x", hard_deny: ["$defaults", "y"] }), /autoMode\.soft_deny/],
    ["hard_deny without the built-in rules", withAutoMode({ hard_deny: ["x"] }), /autoMode\.hard_deny needs "\$defaults"/],
    ["no Bash rule", '{"permissions":{"deny":["Read(.env)"]}}', /no rule for Bash/],
  ];
  for (const [name, content, reason] of cases) {
    test(name, () => {
      const path = join(root, `${name}.json`);
      if (content !== null) writeFileSync(path, content);
      const problem = denyListProblem(path);
      assert.match(problem, reason);
      assert.ok(problem.includes(path));
    });
  }

  test("a usable list has no problem", () => {
    const path = join(root, "good.json");
    for (const content of ['{"permissions":{"deny":["Bash(gh *)"]}}', '{"permissions":{"deny":["Bash","mcp__a__b"]}}', withAutoMode({ hard_deny: ["$defaults", "x"] })]) {
      writeFileSync(path, content);
      assert.equal(denyListProblem(path), null, content);
    }
  });
});

describe("events", () => {
  test("turns and denials without a last line", () => {
    const state = newState();
    const events = [init, assistant("m1", [bash("t1", "bash -c\n 'gh --version'")]), assistant("m1"), denied("t1"),
      assistant("m2"), assistant("sub", [], { parent_tool_use_id: "t9" })];
    for (const event of events) applyEvent(state, event);
    assert.equal(turnCount(state), 2);
    assert.deepEqual([...state.denials.values()], ["Bash: bash -c 'gh --version'"]);
    assert.equal(state.version, "2.1.319");
  });

  test("only waiting for quota pauses the time limit", () => {
    const state = newState();
    assert.equal(quotaPause(state, apiRetry(5000)), null, "429 without a rejected limit");
    assert.equal(quotaPause(state, apiRetry(5000, { usage_limit: { resets_at: 1798067828 } })), 5000);
    applyEvent(state, rateLimit("rejected", 1798067828, "five_hour"));
    assert.equal(quotaPause(state, apiRetry(5000)), 5000);
    assert.equal(quotaPause(state, apiRetry(5000, { error_status: 529, error: "overloaded" })), null);
    applyEvent(state, rateLimit("allowed", 1798067828, "five_hour"));
    assert.equal(quotaPause(state, apiRetry(5000)), null);
  });

  test("lines that are no event are ignored", () => {
    for (const line of ["warning: x", "[1]", "null", "{"]) assert.equal(parseEvent(line), null);
  });
});

describe("time limit", () => {
  /** A clock that moves only through advance(). */
  function fakeClock() {
    let now = 0;
    let timers = [];
    return {
      now: () => now,
      after(ms, fn) {
        const timer = { at: now + ms, fn };
        timers.push(timer);
        return () => { timers = timers.filter((item) => item !== timer); };
      },
      advance(ms) {
        const end = now + ms;
        for (;;) {
          const next = timers.filter((item) => item.at <= end).sort((a, b) => a.at - b.at)[0];
          if (!next) break;
          timers = timers.filter((item) => item !== next);
          now = next.at;
          next.fn();
        }
        now = end;
      },
    };
  }

  test("waiting does not count, and the limit holds afterwards", () => {
    const clock = fakeClock();
    let expired = 0;
    const limit = startTimeLimit(clock, 100, () => { expired += 1; });
    clock.advance(60);
    limit.pause(1000);
    clock.advance(500);
    limit.resume();
    clock.advance(39);
    assert.equal(expired, 0);
    clock.advance(1);
    assert.equal(expired, 1);
    assert.deepEqual(limit.stop(), { active: 100, waited: 500 });
  });

  test("a session that hangs after the announced wait still expires", () => {
    const clock = fakeClock();
    let expired = 0;
    const limit = startTimeLimit(clock, 100, () => { expired += 1; });
    limit.pause(1000);
    clock.advance(1099);
    assert.equal(expired, 0);
    clock.advance(1);
    assert.equal(expired, 1);
    limit.stop();
  });

  test("a second wait extends the pause", () => {
    const clock = fakeClock();
    const limit = startTimeLimit(clock, 100, () => assert.fail("expired"));
    limit.pause(1000);
    clock.advance(900);
    limit.pause(1000);
    clock.advance(900);
    assert.deepEqual(limit.stop(), { active: 0, waited: 1800 });
  });
});
