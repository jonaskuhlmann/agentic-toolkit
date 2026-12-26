// Installed .agentic-toolkit/bin/task.ts run: the outcomes of one phase, what keeps a run
// from starting, and the session it asks for. A shell script named claude, first on a PATH
// without the real one, plays fake-claude; the time limit is tested in-process.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { parsePlanPhases, parsePrompt, runImplement } from "../core/bin/task.ts";
import { init, quotaFar, result } from "./fixtures/session-events.mjs";
import { setupTaskWorkspace } from "./fixtures/task-workspace.mjs";
import { git } from "./fixtures/workspace-repos.mjs";

const FAKE = fileURLToPath(new URL("fixtures/fake-claude.mjs", import.meta.url));
// findSessions looks at every process of the machine: a run in another worktree at the same
// time must not find the stand-ins of this one.
const SLUG = `order-export-${randomUUID().slice(0, 8)}`;
const PLAN_NAME = "05-plan-order-export.md";
const OUTLINE_NAME = "04-structure-outline-order-export.md";
const PLAN = `# Plan

## Phase 1: Export endpoint

Repositories: product-a

- [ ] Tests pass

## Phase 2: Export UI

Repositories: product-a, service-b

- [ ] Tests pass
`;
const DONE = PLAN.replace("## Phase 1", "## ✅ Phase 1").replace("- [ ] Tests pass", "- [x] Tests pass");

let ws;
let env;
let base;
let steps;
let argsFile;

const planPath = () => join(ws.docs, "tasks", SLUG, PLAN_NAME);
const sessionsPath = () => join(ws.docs, ".agentic-toolkit", "sessions.jsonl");
const statusPath = () => join(ws.docs, "tasks", SLUG, "status.json");
const code = () => ws.worktree("product-a");

const answer = (value, reason = null) => ({ line: result({ structured_output: { result: value, reason } }) });
const mark = (text = DONE) => ({ write: [planPath(), text] });
const change = () => ({ write: [join(code(), "export.txt"), "csv\n"] });
const commit = () => [change(), { run: ["git", "-C", code(), "add", "-A"] }, { run: ["git", "-C", code(), "commit", "-q", "-m", "export"] }];

/** Run the installed command with a claude that plays these steps. */
function run(played, ...args) {
  writeFileSync(steps, JSON.stringify([{ line: init }, ...played]));
  return spawnSync(process.execPath, [join(ws.docs, ".agentic-toolkit/bin/task.ts"), "run", SLUG, ...args], { cwd: ws.docs, encoding: "utf8", env });
}

/** The result of a run that started, as --json prints it; phase null: all open phases. */
function outcome(played, expected, { phase = 1, exit = expected === "passed" ? 0 : 1 } = {}) {
  const done = run(played, ...(phase === null ? [] : ["--phase", String(phase)]), "--json");
  assert.equal(done.status, exit, done.stderr + done.stdout);
  const value = JSON.parse(done.stdout);
  assert.equal(done.stdout, `${JSON.stringify(value)}\n`, "stdout holds the result only");
  assert.equal(value.outcome, expected, done.stdout);
  return value;
}

/** The arguments claude got, or null if it was not started. */
const claudeArgs = () => (existsSync(argsFile) ? readFileSync(argsFile, "utf8").split("\0").slice(0, -1) : null);
const flag = (name) => claudeArgs()[claudeArgs().indexOf(name) + 1];
const planText = () => readFileSync(planPath(), "utf8");

before(() => {
  ws = setupTaskWorkspace({
    slug: SLUG,
    user: "Test User",
    files: {
      [`tasks/${SLUG}/${PLAN_NAME}`]: PLAN,
      ".claude/factory.settings.json": JSON.stringify({ permissions: { deny: ["Bash(gh *)"] } }),
    },
  });
  const bin = join(ws.scratch, "bin");
  steps = join(ws.scratch, "steps.json");
  argsFile = join(ws.scratch, "claude-args");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\nprintf '%s\\0' "$@" > '${argsFile}'\nexec '${process.execPath}' '${FAKE}' "$(cat '${steps}')"\n`);
  chmodSync(join(bin, "claude"), 0o755);
  env = { ...ws.env, PATH: [bin, "/usr/bin", "/bin"].join(delimiter), XDG_STATE_HOME: join(ws.scratch, "state") };
  for (const repository of ["product-a", "service-b"]) {
    git(ws.worktree(repository), ["config", "user.name", "Test User"], ws.env);
    git(ws.worktree(repository), ["config", "user.email", "test@example.invalid"], ws.env);
  }
  base = git(code(), ["rev-parse", "HEAD"], ws.env);
});

after(() => rmSync(ws.scratch, { recursive: true, force: true }));

beforeEach(() => {
  git(ws.docs, ["checkout", "-q", "--", "."], ws.env);
  git(ws.docs, ["clean", "-qfd", "tasks"], ws.env);
  git(code(), ["reset", "-q", "--hard", base], ws.env);
  git(code(), ["clean", "-qfd"], ws.env);
  rmSync(sessionsPath(), { force: true });
  rmSync(argsFile, { force: true });
});

describe("task.ts run: the session", { skip: process.platform === "win32" }, () => {
  test("a marked and committed phase passes; name, session id and link are fixed before the start", () => {
    const seen = join(ws.scratch, "sessions-at-start");
    const value = outcome([{ run: ["cp", sessionsPath(), seen] }, ...commit(), mark(), answer("passed")], "passed");
    assert.deepEqual(value.phases, [1]);
    assert.deepEqual(value.answer, { result: "passed", reason: null });
    assert.equal(flag("-p"), `/implement-plan tasks/${SLUG}/${PLAN_NAME} phase 1, unattended run`);
    assert.equal(flag("--model"), "opus");
    assert.equal(flag("--name"), `${SLUG}: implement p1`);
    assert.equal(flag("--add-dir"), code());
    assert.equal(claudeArgs().filter((item) => item === "--add-dir").length, 1);
    assert.equal(JSON.parse(flag("--json-schema")).required.join(), "result,reason");
    const entry = JSON.parse(readFileSync(seen, "utf8"));
    assert.deepEqual([entry.session, entry.kind, entry.slug, entry.step], [flag("--session-id"), "task", SLUG, "implement p1"]);
    assert.equal(readFileSync(sessionsPath(), "utf8"), readFileSync(seen, "utf8"), "one line per run");
    assert.equal(value.log, join(env.XDG_STATE_HOME, "agentic-toolkit", "runs", `${SLUG}-${entry.session}.jsonl`));
    assert.ok(existsSync(value.log));
    assert.equal(JSON.parse(readFileSync(statusPath(), "utf8")).state, "implementing");
    // The hook reads the same task and step from the prompt, so it records nothing twice.
    const call = parsePrompt(flag("-p"));
    assert.deepEqual([call.target, call.step, call.phase], [SLUG, "implement", 1]);
    assert.ok(existsSync(join(ws.docs, ".agentic-toolkit/bin/factory/unattended.md")), "the rules are installed");
  });

  test("without --json a person reads the report and the outcome", () => {
    const done = run([...commit(), mark(), answer("passed")], "--phase", "1");
    assert.equal(done.status, 0, done.stderr + done.stdout);
    assert.match(done.stdout, new RegExp(`^task run: ${SLUG}, phase 1 "Export endpoint" of 05-plan-order-export\\.md$`, "m"));
    assert.match(done.stdout, new RegExp(`^task run: ${SLUG}: passed, phases done: 1$`, "m"));
  });

  test("a red check command and a tester that stays unsatisfied leave the phase open", () => {
    for (const reason of ["Phase 1: npm test fails.", "Phase 1: the tester still finds an error after 2 rounds."]) {
      git(code(), ["clean", "-qfd"], ws.env);
      const value = outcome([change(), answer("failed", reason)], "check_failed");
      assert.equal(value.reason, reason);
      assert.deepEqual(value.phases, []);
      assert.equal(parsePlanPhases(planText())[0].marked, false);
    }
  });

  test("passed does not count without the check mark or with changes in the worktree", () => {
    assert.match(outcome([...commit(), answer("passed")], "check_failed").reason, /phase 1 has no check mark/);
    const ticked = outcome([mark(PLAN.replace("- [ ] Tests pass", "- [x] Tests pass")), answer("passed")], "check_failed");
    assert.match(ticked.reason, /no check mark/);
    git(ws.docs, ["checkout", "-q", "--", "."], ws.env);
    const left = { write: [join(code(), "left.txt"), "x\n"] };
    const dirty = outcome([left, mark(), answer("passed")], "check_failed");
    assert.equal(dirty.reason, `the skill reported passed, but there are uncommitted changes in ${code()}`);
    assert.deepEqual(dirty.phases, [1]);
  });

  test("blocked, a failed session and both kinds of empty quota", () => {
    const blocked = outcome([answer("blocked", "Phase 1: no access to stage.")], "session_failed");
    assert.equal(blocked.reason, "Phase 1: no access to stage.");
    assert.match(outcome([{ exit: 1 }], "session_failed").reason, /ended without a result/);
    assert.match(outcome([{ line: result() }], "session_failed").reason, /requested format/);
    assert.match(outcome([answer("done")], "session_failed").reason, /requested format/);
    const known = outcome([...quotaFar.slice(1).map((line) => ({ line })), { exit: 1 }], "quota");
    assert.equal(known.resetsAt, new Date(1798157828000).toISOString());
    const unknown = outcome([{ line: result({ is_error: true, api_error_status: 429 }) }, { exit: 1 }], "quota");
    assert.equal(unknown.resetsAt, null);
  });

  test("a session over its time limit is a timeout", async () => {
    writeFileSync(steps, JSON.stringify([{ sleep: 30_000 }]));
    const value = await runImplement(ws.docs, SLUG, { phase: 1, sessionMinutes: 1 / 60 }, {
      out: () => {}, session: { env, claude: join(ws.scratch, "bin", "claude") },
    });
    assert.equal(value.outcome, "timeout", JSON.stringify(value));
    assert.match(value.reason, /session ended after/);
  });
});

const BOTH = DONE.replace("## Phase 2", "## ✅ Phase 2").replaceAll("- [ ] Tests pass", "- [x] Tests pass");
const addDirs = () => claudeArgs().flatMap((item, index, all) => (all[index - 1] === "--add-dir" ? [item] : []));
const inService = () => {
  const path = ws.worktree("service-b");
  return [{ write: [join(path, "ui.txt"), "button\n"] }, { run: ["git", "-C", path, "add", "-A"] },
    { run: ["git", "-C", path, "commit", "-q", "-m", "ui"] }];
};

describe("task.ts run: all open phases", { skip: process.platform === "win32" }, () => {
  let serviceBase;
  before(() => { serviceBase = git(ws.worktree("service-b"), ["rev-parse", "HEAD"], ws.env); });
  beforeEach(() => {
    git(ws.worktree("service-b"), ["reset", "-q", "--hard", serviceBase], ws.env);
    git(ws.worktree("service-b"), ["clean", "-qfd"], ws.env);
  });

  test("two open phases in two repositories: both worktrees, both phases", () => {
    const value = outcome([...commit(), mark(), ...inService(), mark(BOTH), answer("passed")], "passed", { phase: null });
    assert.deepEqual(value.phases, [1, 2]);
    assert.equal(flag("-p"), `/implement-plan tasks/${SLUG}/${PLAN_NAME} all open phases, unattended run`);
    assert.equal(flag("--name"), `${SLUG}: implement`);
    assert.deepEqual(addDirs(), [code(), ws.worktree("service-b")]);
    assert.equal(JSON.parse(readFileSync(sessionsPath(), "utf8")).step, "implement");
    const call = parsePrompt(flag("-p"));
    assert.deepEqual([call.target, call.step, call.phase], [SLUG, "implement", undefined]);
  });

  test("a person reads which phases run and which are done", () => {
    const done = run([mark(), answer("failed", "Phase 2: npm test fails.")]);
    assert.equal(done.status, 1, done.stderr + done.stdout);
    assert.match(done.stdout, new RegExp(`^task run: ${SLUG}, phases 1, 2 of 05-plan-order-export\\.md$`, "m"));
    assert.match(done.stdout, /^ {2}phase 1 done$/m);
    assert.match(done.stdout, new RegExp(`^task run: ${SLUG}: check_failed, phases done: 1$`, "m"));
  });

  test("a failed second phase keeps the first; passed needs every open phase marked", () => {
    const failed = outcome([...commit(), mark(), answer("failed", "Phase 2: npm test fails.")], "check_failed", { phase: null });
    assert.deepEqual([failed.phases, failed.reason], [[1], "Phase 2: npm test fails."]);
    git(ws.docs, ["checkout", "-q", "--", "."], ws.env);
    const claimed = outcome([mark(), answer("passed")], "check_failed", { phase: null });
    assert.equal(claimed.reason, "the skill reported passed, but phase 2 has no check mark in its title");
  });

  test("only open phases count: a marked and a checked off one are left out", () => {
    writeFileSync(planPath(), `${DONE}\n## Phase 3: Docs\n\nRepositories: product-a\n\n- [x] Written\n`);
    const value = outcome([mark(BOTH), answer("passed")], "passed", { phase: null });
    assert.deepEqual(value.phases, [2]);
  });

  test("a phase with Repositories: none does not stop the run", () => {
    const none = "\n## Phase 3: Roll out\n\nRepositories: none\n\n- [ ] Done\n";
    writeFileSync(planPath(), PLAN + none);
    const value = outcome([mark(`${BOTH}${none}`), answer("blocked", "Phase 3: needs a person.")], "session_failed", { phase: null });
    assert.deepEqual(value.phases, [1, 2]);
  });
});

describe("task.ts run: a run that does not start", { skip: process.platform === "win32" }, () => {
  function refused(reason, ...args) {
    const status = readFileSync(statusPath(), "utf8");
    const done = run([], ...args);
    assert.equal(done.status, 2, done.stderr + done.stdout);
    assert.match(done.stderr, reason);
    assert.equal(claudeArgs(), null, "claude is not started");
    assert.equal(existsSync(sessionsPath()), false);
    assert.equal(readFileSync(statusPath(), "utf8"), status);
  }

  test("without --phase: no open phase, a repository that is not bound, changes in any worktree", () => {
    writeFileSync(planPath(), BOTH);
    refused(/every plan phase is checked off/);
    writeFileSync(planPath(), PLAN.replace("product-a, service-b", "product-a, other"));
    refused(/phase 2 of .* names other, not bound to the task/);
    writeFileSync(planPath(), PLAN);
    const left = join(ws.worktree("service-b"), "left.txt");
    writeFileSync(left, "x\n");
    refused(new RegExp(`uncommitted changes in ${ws.worktree("service-b")}`));
    rmSync(left);
  });

  test("a phase with the check mark, changes in a worktree, a missing worktree", () => {
    writeFileSync(planPath(), DONE);
    refused(/phase 1 of .* already carries the check mark/, "--phase", "1");
    writeFileSync(planPath(), PLAN);
    writeFileSync(join(code(), "left.txt"), "x\n");
    refused(new RegExp(`uncommitted changes in ${code()}`), "--phase", "1");
    rmSync(join(code(), "left.txt"));
    const moved = `${code()}-moved`;
    spawnSync("mv", [code(), moved]);
    try {
      refused(/stopped by the check|worktree missing/, "--phase", "1");
    } finally {
      spawnSync("mv", [moved, code()]);
    }
  });
});

describe("task.ts run: a second run", { skip: !existsSync("/proc/self/cmdline") }, () => {
  /**
   * Run the body while processes wait that look like these: the name stands in the arguments,
   * null leaves it out; marked: FACTORY_SESSION is in the environment. All are ended again.
   */
  async function beside(standIns, body) {
    const children = [];
    try {
      for (const { name, marked = true } of standIns) {
        const { FACTORY_SESSION: _, ...plain } = env;
        const child = spawn(process.execPath, [
          FAKE, JSON.stringify([{ text: "ready" }, { sleep: 60_000 }]), ...(name ? ["--name", name] : []),
        ], { env: marked ? { ...plain, FACTORY_SESSION: "stand-in" } : plain, stdio: ["ignore", "pipe", "inherit"] });
        const exited = new Promise((done) => { child.once("exit", done); });
        children.push({ child, exited });
        await new Promise((done, fail) => {
          child.stdout.once("data", done);
          child.once("error", fail);
          child.once("exit", () => fail(new Error("the stand-in ended early")));
        });
      }
      await body(children.map(({ child }) => child.pid));
    } finally {
      for (const { child } of children) child.kill("SIGKILL");
      await Promise.all(children.map(({ exited }) => exited));
    }
  }

  test("a running session of the task stops the run and is named with its PID", async () => {
    mkdirSync(join(ws.docs, ".agentic-toolkit"), { recursive: true });
    writeFileSync(sessionsPath(), '{"session":"earlier"}\n');
    const status = readFileSync(statusPath(), "utf8");
    // The session has changed the worktree: the running session is named, not the changes.
    writeFileSync(join(code(), "left.txt"), "x\n");
    for (const [name, args] of [[`${SLUG}: implement p1`, ["--phase", "2"]], [`${SLUG}: implement`, []]]) {
      await beside([{ name }], ([pid]) => {
        const done = run([], ...args);
        assert.equal(done.status, 2, done.stderr + done.stdout);
        assert.match(done.stderr, new RegExp(`already has a running session \\(PID ${pid}\\); end it with: kill ${pid}$`, "m"));
        assert.equal(claudeArgs(), null, "claude is not started");
        assert.equal(readFileSync(statusPath(), "utf8"), status);
        assert.equal(readFileSync(sessionsPath(), "utf8"), '{"session":"earlier"}\n');
      });
    }
  });

  test("another task, a similar slug, no mark or no name do not stop the run", async () => {
    await beside([
      { name: "other-task: implement" },
      { name: `${SLUG}-2: implement p1` },
      { name: `${SLUG}: implement p1`, marked: false },
      // What a session starts inherits the mark, but not the arguments; so does this run.
      { name: null },
    ], () => {
      const before = env;
      env = { ...env, FACTORY_SESSION: "surrounding" };
      try {
        outcome([answer("failed", "no")], "check_failed");
      } finally {
        env = before;
      }
      assert.notEqual(claudeArgs(), null);
    });
  });
});

describe("task.ts run: plan or outline", { skip: process.platform === "win32" }, () => {
  const outlinePath = () => join(ws.docs, "tasks", SLUG, OUTLINE_NAME);

  test("the plan wins; only an outline gives /implement-outline; neither does not start", () => {
    writeFileSync(outlinePath(), PLAN);
    run([answer("failed", "no")], "--phase", "1");
    assert.equal(flag("-p"), `/implement-plan tasks/${SLUG}/${PLAN_NAME} phase 1, unattended run`);

    rmSync(planPath());
    const done = run([{ write: [outlinePath(), DONE] }, ...commit(), answer("passed")], "--phase", "1", "--json");
    assert.equal(done.status, 0, done.stderr + done.stdout);
    assert.equal(flag("-p"), `/implement-outline tasks/${SLUG}/${OUTLINE_NAME} phase 1, unattended run`);
    assert.deepEqual(JSON.parse(done.stdout).phases, [1]);

    rmSync(outlinePath());
    rmSync(argsFile);
    const none = run([], "--phase", "1");
    assert.equal(none.status, 2);
    assert.match(none.stderr, /has no plan .* or structure outline/);
    assert.equal(claudeArgs(), null);
  });
});
