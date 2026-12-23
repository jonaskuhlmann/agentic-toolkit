// runSession against a stand-in for claude: no network, no quota, no real Claude.
import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { endClaude, endRest, findProcesses } from "../core/bin/factory/processes.ts";
import { runSession } from "../core/bin/factory/session.ts";
import { systemClock } from "../core/bin/factory/time-limit.ts";
import { apiRetry, assistant, bash, denied, init, quotaFar, rateLimit, result } from "./fixtures/session-events.mjs";

const FAKE = fileURLToPath(new URL("fixtures/fake-claude.mjs", import.meta.url));
const LINUX = process.platform === "linux";
const needsProc = LINUX ? {} : { skip: "needs /proc" };

let root;
let settings;
let count = 0;

before(() => {
  root = mkdtempSync(join(tmpdir(), "factory-session-"));
  mkdirSync(join(root, ".claude"));
  settings = join(root, ".claude", "factory.settings.json");
  writeFileSync(settings, JSON.stringify({ permissions: { deny: ["Bash(gh *)"] } }));
});

after(() => rmSync(root, { recursive: true, force: true }));

const request = (extra = {}) => ({
  prompt: "do it", cwd: root, worktrees: ["/w/a", "/w/b"], slot: 1,
  limits: { sessionMinutes: 1, quotaWaitMinutes: 300 }, log: join(root, "logs", `${count += 1}.jsonl`), ...extra,
});

/** Plays steps instead of starting claude; calls collects what runSession wanted to start. */
const fake = (steps, calls = []) => (command, args, options) => {
  calls.push({ command, args, options });
  return nodeSpawn(process.execPath, [FAKE, JSON.stringify(steps), ...args], options);
};
const lines = (...events) => events.map((line) => ({ line }));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("runSession", () => {
  test("wrong arguments throw, a broken deny list is a result; claude starts in neither case", async () => {
    const spawn = () => assert.fail("started");
    await assert.rejects(runSession(request({ slot: 0 }), { spawn }), /slot must be 1 to 20/);
    for (const [name, content] of [["missing.json"], ["broken.json", '{ "permissions": ']]) {
      const path = join(root, name);
      if (content) writeFileSync(path, content);
      const outcome = await runSession(request({ settings: path }), { spawn });
      assert.equal(outcome.outcome, "session_failed");
      assert.ok(outcome.reason.includes(`${path} cannot be read`), outcome.reason);
    }
  });

  test("a finished session: answer, turns, denials, log", async () => {
    const denial = { tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "gh pr list" } };
    const calls = [];
    const input = request({ claudeToken: "secret-token" });
    const outcome = await runSession(input, {
      env: { PATH: process.env.PATH },
      spawn: fake(lines(init, assistant("m1", [bash("t1", "gh pr list")]), denied("t1"), result({ permission_denials: [denial] })), calls),
    });
    assert.equal(outcome.outcome, "finished");
    assert.equal(outcome.text, "done");
    assert.equal(outcome.structured, null);
    assert.equal(outcome.turns, 3);
    assert.deepEqual(outcome.denials, ["Bash: gh pr list"]);
    assert.equal(outcome.sessionId, init.session_id);
    assert.equal(calls[0].options.cwd, root);
    assert.equal(calls[0].options.stdio[0], "ignore");
    assert.equal(existsSync(calls[0].options.env.GH_CONFIG_DIR), false, "temporary folder removed");
    const log = readFileSync(input.log, "utf8");
    const entries = log.trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual([entries[0].event, entries.at(-1).event, entries.at(-1).version], ["start", "end", "2.1.319"]);
    assert.ok(entries.some((entry) => entry.type === "result"));
    assert.doesNotMatch(log, /secret-token/);
    if (process.platform !== "win32") assert.equal(statSync(input.log).mode & 0o777, 0o600);
  });

  test("a structured answer is passed on, a missing one fails the session", async () => {
    const schema = { type: "object" };
    const good = await runSession(request({ schema }), { spawn: fake(lines(result({ structured_output: { defects: [] } }))) });
    assert.deepEqual([good.outcome, good.structured], ["finished", { defects: [] }]);
    const bad = await runSession(request({ schema }), { spawn: fake(lines(result())) });
    assert.equal(bad.outcome, "session_failed");
    assert.match(bad.reason, /requested format/);
  });

  test("a far reset ends with quota and the time of the reset", async () => {
    const outcome = await runSession(request(), { spawn: fake([...lines(...quotaFar), { exit: 1 }]) });
    assert.equal(outcome.outcome, "quota");
    assert.match(outcome.reason, /weekly limit/);
    assert.equal(outcome.resetsAt.getTime(), 1798157828000);
  });

  test("quota without a known reset", async () => {
    const outcome = await runSession(request(), { spawn: fake([...lines(result({ is_error: true, api_error_status: 429 })), { exit: 1 }]) });
    assert.deepEqual([outcome.outcome, outcome.resetsAt], ["quota", null]);
  });

  test("waiting for quota does not count against the time limit", async () => {
    const outcome = await runSession(request({ limits: { sessionMinutes: 1.5 / 60, quotaWaitMinutes: 300 } }), {
      spawn: fake([...lines(init, rateLimit("rejected", 1798067828, "five_hour"), apiRetry(20_000)), { sleep: 2500 },
        ...lines(assistant("m1"), rateLimit("allowed", 1798067828, "five_hour"), result())]),
    });
    assert.equal(outcome.outcome, "finished", outcome.reason);
    assert.ok(outcome.waitedMinutes >= 0.04, `waited ${outcome.waitedMinutes}`);
  });

  test("failures: error result, no result, exit code, missing program", async () => {
    const failed = async (steps) => {
      const outcome = await runSession(request(), { spawn: fake(steps) });
      assert.equal(outcome.outcome, "session_failed");
      return outcome.reason;
    };
    assert.equal(await failed([...lines(result({ is_error: true, result: "API Error: 500\nmore" })), { exit: 1 }]), "API Error: 500");
    assert.equal(await failed([{ stderr: "Settings file not found" }, { exit: 1 }]), "claude ended without a result (exit 1): Settings file not found");
    assert.equal(await failed([...lines(result({ result: "" })), { exit: 3 }]), "claude ended with exit 3");
    const missing = await runSession(request(), { claude: join(root, "no-claude") });
    assert.equal(missing.outcome, "session_failed");
    assert.match(missing.reason, /cannot start claude: .*ENOENT/);
  });

  test("the time limit ends the session and a detached process", needsProc, async () => {
    const pidFile = join(root, "timeout.pid");
    const outcome = await runSession(request({ limits: { sessionMinutes: 1 / 60, quotaWaitMinutes: 300 } }), {
      spawn: fake([...lines(init, assistant("m1")), { detach: pidFile }, { sleep: 60_000 }]),
    });
    assert.equal(outcome.outcome, "timeout");
    assert.equal(outcome.turns, 1);
    assert.equal(alive(Number(readFileSync(pidFile, "utf8"))), false, "detached process ended");
  });

  test("a finished session leaves no process behind, although it holds the output open", needsProc, async () => {
    const pidFile = join(root, "finished.pid");
    const outcome = await runSession(request(), { spawn: fake([{ detach: pidFile }, ...lines(result())]) });
    assert.equal(outcome.outcome, "finished");
    assert.equal(alive(Number(readFileSync(pidFile, "utf8"))), false, "detached process ended");
  });
});

describe("processes", () => {
  const start = (steps, entry) => nodeSpawn(process.execPath, [FAKE, JSON.stringify(steps)], {
    detached: true, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, FACTORY_SESSION: entry },
  });

  test("SIGKILL follows when claude ignores SIGTERM", needsProc, async () => {
    const child = start([{ ignoreTerm: true }, { text: "ready" }, { sleep: 60_000 }], "kill-test");
    await new Promise((done) => { child.stdout.once("data", done); });
    const ended = new Promise((done) => { child.once("exit", (code, signal) => done(signal)); });
    await endClaude(child, systemClock, 200);
    assert.equal(await ended, "SIGKILL");
  });

  test("only processes of the own session are found and ended", needsProc, async () => {
    const own = start([{ ignoreTerm: true }, { text: "ready" }, { sleep: 60_000 }], "own-test");
    const other = start([{ text: "ready" }, { sleep: 60_000 }], "own-test-2");
    await Promise.all([own, other].map((child) => new Promise((done) => { child.stdout.once("data", done); })));
    assert.deepEqual(findProcesses("FACTORY_SESSION=own-test"), [own.pid]);
    assert.deepEqual(await endRest("FACTORY_SESSION=own-test", systemClock, 200), []);
    assert.equal(alive(other.pid), true);
    other.kill("SIGKILL");
  });
});
