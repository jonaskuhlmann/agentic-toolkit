// runSession against a stand-in for claude: no network, no quota, no real Claude.
import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  limits: { sessionMinutes: 1, idleMinutes: 30, quotaWaitMinutes: 300 }, log: join(root, "logs", `${count += 1}.jsonl`), ...extra,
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
    const rules = readFileSync(new URL("../core/bin/factory/unattended.md", import.meta.url), "utf8");
    for (const flag of ["--append-system-prompt", "--append-subagent-system-prompt"]) {
      assert.equal(calls[0].args[calls[0].args.indexOf(flag) + 1], rules, flag);
    }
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

  test("waiting for quota does not count against either limit", async () => {
    const outcome = await runSession(request({ limits: { sessionMinutes: 1.5 / 60, idleMinutes: 1.5 / 60, quotaWaitMinutes: 300 } }), {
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
    assert.equal(await failed([...lines(result({ result: "" })), { exit: 3 }]), "claude ended with exit 3 after its result");
    const missing = await runSession(request(), { claude: join(root, "no-claude") });
    assert.equal(missing.outcome, "session_failed");
    assert.match(missing.reason, /cannot start claude: .*ENOENT/);
  });

  test("a complete result counts although claude exits with 1 afterwards", async () => {
    const stderr = { stderr: "No messages returned from query" };
    const late = await runSession(request(), { spawn: fake([...lines(result({ result: "All done." })), stderr, { exit: 1 }]) });
    assert.deepEqual([late.outcome, late.text], ["finished", "All done."]);
    const log = readFileSync(late.log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(log.at(-1).exit, 1, "the log keeps the exit code");

    const failed = async (steps, reason) => {
      const outcome = await runSession(request(), { spawn: fake(steps) });
      assert.deepEqual([outcome.outcome, outcome.reason], ["session_failed", reason]);
    };
    // Another turn began and has no result; the answer of the first one is not the reason.
    await failed([...lines(result({ result: "All done." }), assistant("m2")), stderr, { exit: 1 }], "claude ended with exit 1 after its result: No messages returned from query");
    await failed([...lines(result({ result: "All done." })), { exit: 3 }], "claude ended with exit 3 after its result");
    await failed([...lines(result({ result: "All done.", terminal_reason: "max_turns" })), { exit: 1 }], "claude ended with exit 1 after its result");
  });

  test("programs that use logins outside the environment fail by any spelling", needsProc, async () => {
    const out = join(root, "programs.txt");
    const names = ["ssh", "scp", "sftp", "ssh-add", "keyctl"];
    const calls = [];
    const outcome = await runSession(request(), {
      env: { PATH: process.env.PATH },
      spawn: (command, args, options) => {
        calls.push(options.env);
        return nodeSpawn("sh", ["-c", `for p in ${names.join(" ")}; do $p -V; echo "$p $?"; done > "${out}" 2>&1`], options);
      },
    });
    assert.equal(outcome.outcome, "session_failed");
    const text = readFileSync(out, "utf8");
    for (const name of names) assert.match(text, new RegExp(`${name} is not available in a session without a person\n${name} 1\n`));
    assert.ok(calls[0].PATH.endsWith(process.env.PATH), "the rest of PATH stays");
    assert.equal(existsSync(calls[0].PATH.split(":")[0]), false, "temporary folder removed");
  });

  test("the time limit ends the session and a detached process", needsProc, async () => {
    const pidFile = join(root, "timeout.pid");
    const outcome = await runSession(request({ limits: { sessionMinutes: 1 / 60, idleMinutes: 30, quotaWaitMinutes: 300 } }), {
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

describe("progress", () => {
  /** The real clock, but the progress value is read every 20 ms instead of every 15 s. */
  const clock = { now: systemClock.now, after: (ms, fn) => systemClock.after(ms === 15_000 ? 20 : ms, fn) };
  const run = (steps, progress, limits = {}) => runSession(
    request({ progress, limits: { sessionMinutes: 1, idleMinutes: 30, quotaWaitMinutes: 300, ...limits } }),
    { clock, spawn: fake(steps) },
  );
  const logOf = (outcome) => readFileSync(outcome.log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  /** A value the session changes by writing this file. */
  const value = () => {
    const path = join(root, `progress-${count += 1}`);
    writeFileSync(path, "0");
    return { path, read: () => JSON.parse(readFileSync(path, "utf8")) };
  };
  const step = (path, text) => ({ write: [path, text] });

  test("each change is reported once, and the value before the start is none", async () => {
    const { path, read } = value();
    const seen = [];
    const outcome = await run([{ sleep: 200 }, step(path, "1"), { sleep: 200 }, step(path, "2"), { sleep: 200 }, ...lines(result())],
      { read, onChange: (now) => { seen.push(now); } });
    assert.equal(outcome.outcome, "finished", outcome.reason);
    assert.deepEqual(seen, [1, 2]);
  });

  test("progress starts the session limit again", async () => {
    const { path, read } = value();
    const limit = { sessionMinutes: 1.5 / 60 };
    const steps = [{ sleep: 900 }, step(path, "1"), { sleep: 900 }, step(path, "2"), { sleep: 900 }, ...lines(result())];
    const moving = await run(steps, { read }, limit);
    assert.equal(moving.outcome, "finished", moving.reason);
    const still = await run(steps, { read: () => 0 }, limit);
    assert.deepEqual([still.outcome, still.reason], ["timeout", "time limit: session ended after 0.025 minutes without progress"]);
    assert.equal(logOf(still).find(({ event }) => event === "time_limit").limit, "session");
  });

  test("silence ends the session, output on either stream keeps it alive", async () => {
    const limit = { idleMinutes: 1.5 / 60 };
    const talking = await run([{ sleep: 900 }, ...lines(assistant("sub", [], { parent_tool_use_id: "t1" })),
      { sleep: 900 }, { stderr: "still here" }, { sleep: 900 }, ...lines(result())], undefined, limit);
    assert.equal(talking.outcome, "finished", talking.reason);
    assert.ok(logOf(talking).at(-1).longestSilenceMinutes >= 0.01, "the longest silence is in the log");
    const silent = await run([...lines(init), { sleep: 60_000 }], undefined, limit);
    assert.deepEqual([silent.outcome, silent.reason], ["timeout", "idle limit: session ended after 0.025 minutes without output"]);
    assert.equal(logOf(silent).find(({ event }) => event === "time_limit").limit, "idle");
  });

  test("a value that cannot be read counts as unchanged", async () => {
    const { path, read } = value();
    const seen = [];
    const outcome = await run([step(path, "{"), { sleep: 200 }, step(path, "0"), { sleep: 200 }, step(path, "1"), { sleep: 200 }, ...lines(result())],
      { read, onChange: (now) => { seen.push(now); } });
    assert.equal(outcome.outcome, "finished", outcome.reason);
    assert.deepEqual(seen, [1]);
    const never = await run(lines(result()), { read: () => { throw new Error("no file"); } });
    assert.equal(never.outcome, "finished", never.reason);
  });

  test("a failing onChange is noted and the session goes on", async () => {
    for (const onChange of [() => { throw new Error("push failed"); }, async () => { throw new Error("push failed"); }]) {
      const { path, read } = value();
      const outcome = await run([{ sleep: 100 }, step(path, "1"), { sleep: 200 }, ...lines(result())], { read, onChange });
      assert.equal(outcome.outcome, "finished", outcome.reason);
      assert.equal(logOf(outcome).find(({ event }) => event === "progress_failed").reason, "push failed");
    }
  });

  test("the value is read a last time, and every onChange ends before the result, one after the other", async () => {
    const { path, read } = value();
    const events = [];
    const onChange = async (now) => {
      events.push(`start ${now}`);
      await new Promise((done) => setTimeout(done, 400));
      events.push(`end ${now}`);
    };
    // 2 is written right before the end, while the call for 1 still runs.
    const outcome = await run([{ sleep: 100 }, step(path, "1"), { sleep: 100 }, step(path, "2"), ...lines(result())], { read, onChange });
    events.push("result");
    assert.equal(outcome.outcome, "finished", outcome.reason);
    assert.deepEqual(events, ["start 1", "end 1", "start 2", "end 2", "result"]);
  });

  test("a change just before the end counts although no interval passed", async () => {
    const { path, read } = value();
    const seen = [];
    const outcome = await runSession(request({ progress: { read, onChange: (now) => { seen.push(now); } } }),
      { spawn: fake([step(path, "1"), ...lines(result())]) });
    assert.equal(outcome.outcome, "finished", outcome.reason);
    assert.deepEqual(seen, [1]);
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
    const key = `own-test-${randomUUID()}`; // a run in another worktree looks at the same processes
    const own = start([{ ignoreTerm: true }, { text: "ready" }, { sleep: 60_000 }], key);
    const other = start([{ text: "ready" }, { sleep: 60_000 }], `${key}-2`);
    await Promise.all([own, other].map((child) => new Promise((done) => { child.stdout.once("data", done); })));
    assert.deepEqual(findProcesses(`FACTORY_SESSION=${key}`), [own.pid]);
    assert.deepEqual(await endRest(`FACTORY_SESSION=${key}`, systemClock, 200), []);
    assert.equal(alive(other.pid), true);
    other.kill("SIGKILL");
  });
});

describe("containers", () => {
  /** A docker that notes its calls and knows one container, network and volume. */
  function fakeDocker(body = "") {
    const folder = mkdtempSync(join(root, "docker-"));
    const calls = join(folder, "calls.txt");
    const program = join(folder, "docker");
    writeFileSync(program, `#!/bin/sh\necho "$DOCKER_HOST$FACTORY_SESSION$*" >> "${calls}"\n${body}\ncase "$*" in *--filter*) echo "id-$1";; esac\n`);
    chmodSync(program, 0o755);
    return { env: { PATH: `${folder}:${process.env.PATH}`, DOCKER_HOST: "tcp://elsewhere" }, calls: () => readFileSync(calls, "utf8").trim().split("\n") };
  }
  const logOf = (outcome) => readFileSync(outcome.log, "utf8").trim().split("\n").map((line) => JSON.parse(line));

  test("only what carries the project of this session is removed, on the session's Docker", needsProc, async () => {
    const docker = fakeDocker();
    const started = [];
    const outcome = await runSession(request(), { env: docker.env, spawn: fake(lines(result()), started) });
    assert.equal(outcome.outcome, "finished");
    const project = started[0].options.env.COMPOSE_PROJECT_NAME;
    assert.match(project, /^factory-[0-9a-f-]{36}$/);
    const label = `--filter label=com.docker.compose.project=${project}`;
    assert.deepEqual(docker.calls(), [
      `ps -aq ${label}`, "rm -f -v id-ps", `network ls -q ${label}`, "network rm id-network", `volume ls -q ${label}`, "volume rm id-volume",
    ]);
    await runSession(request(), { env: docker.env, spawn: fake(lines(result()), started) });
    assert.notEqual(started[1].options.env.COMPOSE_PROJECT_NAME, project, "every session has its own");
  });

  test("no timer is left behind that would keep the caller alive", async () => {
    const pending = new Set();
    const clock = {
      now: systemClock.now,
      after(ms, fn) {
        const cancel = systemClock.after(ms, () => { pending.delete(cancel); fn(); });
        pending.add(cancel);
        return () => { pending.delete(cancel); cancel(); };
      },
    };
    const outcome = await runSession(request(), { clock, env: fakeDocker().env, spawn: fake(lines(result())) });
    assert.equal(outcome.outcome, "finished", outcome.reason);
    assert.equal(pending.size, 0);
  });

  test("a failing Docker is noted and does not change the outcome", needsProc, async () => {
    const outcome = await runSession(request(), { env: fakeDocker("echo no daemon >&2; exit 1").env, spawn: fake(lines(result())) });
    assert.equal(outcome.outcome, "finished");
    assert.equal(logOf(outcome).find(({ event }) => event === "containers_left").reason, "no daemon");
  });

  test("the time limit removes them too", needsProc, async () => {
    const docker = fakeDocker();
    const outcome = await runSession(request({ limits: { sessionMinutes: 1 / 60, idleMinutes: 30, quotaWaitMinutes: 300 } }), { env: docker.env, spawn: fake([{ sleep: 60_000 }]) });
    assert.equal(outcome.outcome, "timeout");
    assert.ok(docker.calls().includes("rm -f -v id-ps"));
  });
});

describe("the calling process ends", () => {
  /** Start a factory, wait until its session runs, end it with stop; what was left? */
  async function endFactory(then, stop) {
    const folder = mkdtempSync(join(root, "factory-"));
    mkdirSync(join(folder, ".claude"));
    writeFileSync(join(folder, ".claude", "factory.settings.json"), JSON.stringify({ permissions: { deny: ["Bash(gh *)"] } }));
    const steps = [{ pid: join(folder, "claude.pid") }, { detach: join(folder, "detached.pid") }, { sleep: 60_000 }];
    const runner = fileURLToPath(new URL("fixtures/run-session.mjs", import.meta.url));
    const factory = nodeSpawn(process.execPath, [runner, folder, JSON.stringify(steps), then], {
      stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, TMPDIR: folder },
    });
    let output = "";
    factory.stdout.on("data", (chunk) => { output += chunk; });
    const ended = new Promise((done) => { factory.once("close", (code, signal) => done({ code, signal })); });
    const pidOf = (name) => (existsSync(join(folder, name)) ? Number(readFileSync(join(folder, name), "utf8")) : 0);
    while (!pidOf("detached.pid")) await new Promise((done) => setTimeout(done, 20));
    stop?.(factory);
    const ending = await ended;
    await new Promise((done) => setTimeout(done, 100));
    const pids = [pidOf("claude.pid"), pidOf("detached.pid")];
    const left = pids.filter(alive);
    for (const pid of left) process.kill(pid, "SIGKILL");
    return { ...ending, left, output, temporary: readdirSync(folder).filter((name) => name.startsWith("factory-")) };
  }

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    test(`${signal} ends the session first, then the caller`, needsProc, async () => {
      const ending = await endFactory("wait", (factory) => factory.kill(signal));
      assert.deepEqual([ending.left, ending.signal, ending.temporary], [[], signal, []]);
    });
  }

  test("a caller with its own handler lives on and gets the result", needsProc, async () => {
    const ending = await endFactory("handler", (factory) => factory.kill("SIGTERM"));
    assert.deepEqual([ending.left, ending.code], [[], 0]);
    const outcome = JSON.parse(ending.output);
    assert.deepEqual([outcome.outcome, outcome.reason], ["session_failed", "stopped by SIGTERM"]);
  });

  test("process.exit and an uncaught error end the session", needsProc, async () => {
    for (const [then, code] of [["exit", 3], ["throw", 1]]) {
      const ending = await endFactory(then);
      assert.deepEqual([ending.left, ending.code, ending.temporary], [[], code, []], then);
    }
  });
});
