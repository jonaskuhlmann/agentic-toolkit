// Installed .agentic-toolkit/bin/task.ts list (structure outline Phase 4): open tasks in three
// groups, sessions from a stand-in for `claude agents --json`, sessions without a task, the
// notes for unknown sessions, a missing hook and a broken status.json, and a workspace that
// is byte for byte the same afterwards. No real claude is ever started.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { collectTasks, listText } from "../core/bin/task.ts";
import { git, gitEnv } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
const SESSIONS = ".agentic-toolkit/sessions.jsonl";
const FEATURE = "47-sessions-zuordnen-tasks-auflisten";
const HOOK_SETTINGS = {
  hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: 'bun "$CLAUDE_PROJECT_DIR/.agentic-toolkit/bin/task.ts" hook', timeout: 5 }] }] },
};

let scratch;
let root;
let env;
let stubDir;
let gitOnlyDir;

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-list-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  root = join(scratch, "project");
  git(scratch, ["init", "-q", "-b", "main", root], env);
  git(root, ["config", "user.name", "Test User"], env);
  const result = spawnSync(process.execPath, [BIN, root, "--operation", "setup", "--host", "claude-code", "--non-interactive", "--authorize"], { encoding: "utf8", env });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  // A stand-in for claude: prints $STUB_OUTPUT, or fails when $STUB_FAIL is set.
  stubDir = join(scratch, "stub");
  mkdirSync(stubDir);
  writeFileSync(join(stubDir, "claude"), '#!/bin/sh\nif [ -n "$STUB_FAIL" ]; then echo broken >&2; exit 1; fi\nprintf "%s" "$STUB_OUTPUT"\n');
  chmodSync(join(stubDir, "claude"), 0o755);
  // A PATH with git and without claude.
  gitOnlyDir = join(scratch, "git-only");
  mkdirSync(gitOnlyDir);
  symlinkSync(spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim(), join(gitOnlyDir, "git"));
});

after(() => rmSync(scratch, { recursive: true, force: true }));

function makeTask(slug, state = "design", raw) {
  mkdirSync(join(root, "tasks", slug), { recursive: true });
  const status = {
    schema_version: 1, state, responsible: "Test User", assignees: ["Test User"],
    binding: { branch: null, repositories: [] }, updated: "2026-12-24",
    history: [{ state, on: "2026-12-24", by: "Test User" }],
  };
  writeFileSync(join(root, "tasks", slug, "status.json"), raw ?? `${JSON.stringify(status, null, 2)}\n`);
}

const link = (session, kind, slug, step = null) => ({ at: "2026-12-24T10:00:00+01:00", session, kind, slug, step });

function writeSessions(...lines) {
  mkdirSync(join(root, ".agentic-toolkit"), { recursive: true });
  writeFileSync(join(root, SESSIONS), lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
}

const session = (id, status, name, cwd = root) => ({ pid: 1, cwd, kind: "interactive", startedAt: 1, sessionId: id, name, status });

beforeEach(() => {
  rmSync(join(root, "tasks"), { recursive: true, force: true });
  rmSync(join(root, "knowledge"), { recursive: true, force: true });
  rmSync(join(root, ".claude/settings.json"), { force: true });
  rmSync(join(root, SESSIONS), { force: true });
  makeTask(FEATURE, "design");
  makeTask("37-mcp-projekte", "plan");
  makeTask("32-fertig", "done");
  makeTask("33-abgebrochen", "cancelled");
  makeTask("40-beispiel", "blocked");
  makeTask("50-aktiv", "implementing");
});

/** Run the installed list as a process with a stand-in claude on the PATH. */
function list({ sessions = [], fail = false, cwd = root, noClaude = false } = {}) {
  const listEnv = { ...env, PATH: noClaude ? gitOnlyDir : `${stubDir}:${env.PATH}`, STUB_OUTPUT: JSON.stringify(sessions) };
  delete listEnv.CLAUDE_PROJECT_DIR;
  if (fail) listEnv.STUB_FAIL = "1";
  const result = spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.ts"), "list"], { cwd, encoding: "utf8", env: listEnv });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/** The lines of one group, from its title to the next blank line. */
function group(text, title) {
  const lines = text.split("\n");
  const start = lines.indexOf(title);
  if (start < 0) return null;
  const end = lines.indexOf("", start);
  return lines.slice(start + 1, end < 0 ? undefined : end).map((line) => line.trim().split(/\s+/)[0]);
}

describe("groups", () => {
  test("waiting, running and paused; done and cancelled are left out", () => {
    writeSessions(link("s-busy", "task", "50-aktiv", "implement p2"));
    const text = list({ sessions: [session("s-busy", "busy", "50-aktiv: implement p2")] });
    assert.deepEqual(group(text, "Waiting for you"), [FEATURE, "37-mcp-projekte"].sort());
    assert.deepEqual(group(text, "Running"), ["50-aktiv"]);
    assert.deepEqual(group(text, "Paused"), ["40-beispiel"]);
    assert.doesNotMatch(text, /32-fertig|33-abgebrochen/);
    assert.match(text, /design\s+Clear the questions, then \/create-structure-outline/);
    assert.match(text, /plan\s+Approve the plan, then task\.ts start/);
    assert.match(text, /implementing\s+Session "50-aktiv: implement p2"/);
  });

  test("busy runs; waiting and idle wait for you", () => {
    writeSessions(link("s1", "task", "50-aktiv"), link("s2", "task", FEATURE), link("s3", "task", "37-mcp-projekte"));
    const text = list({ sessions: [session("s1", "waiting", "a"), session("s2", "idle", "b"), session("s3", "busy", "c")] });
    assert.deepEqual(group(text, "Running"), ["37-mcp-projekte"]);
    assert.ok(group(text, "Waiting for you").includes("50-aktiv"));
    assert.ok(group(text, "Waiting for you").includes(FEATURE));
  });

  test("the next action follows the step", () => {
    for (const [state, action] of [
      ["captured", "/create-research"], ["research", "/create-design-discussion"], ["outline", "/create-plan"],
      ["acceptance", "Accept it, then set the state to done"], ["implementing", "Continue with task.ts start"],
    ]) {
      rmSync(join(root, "tasks"), { recursive: true, force: true });
      makeTask("60-x", state);
      assert.match(list(), new RegExp(`${state}\\s+${action.replace(/[./]/g, "\\$&")}`));
    }
  });

  test("no open task", () => {
    rmSync(join(root, "tasks"), { recursive: true, force: true });
    assert.match(list(), /^No open tasks\./);
  });
});

describe("sessions", () => {
  test("a session counts for the task of its last entry only", () => {
    writeSessions(link("s1", "task", "50-aktiv"), link("s1", "task", "37-mcp-projekte", "plan"));
    const text = list({ sessions: [session("s1", "busy", "37-mcp-projekte: plan")] });
    assert.deepEqual(group(text, "Running"), ["37-mcp-projekte"]);
    assert.ok(group(text, "Waiting for you").includes("50-aktiv"));
  });

  test("sessions without a task appear, sessions of other folders do not", () => {
    writeSessions(link("s2", "task", "32-fertig"));
    const text = list({ sessions: [
      session("s1", "idle", "werkbank-3b"),
      session("s2", "busy", "closed task"),
      session("s3", "busy", "foreign", join(scratch, "elsewhere")),
      session("s4", "idle", "in a worktree", join(root, "worktrees", "x")),
    ] });
    const lines = text.split("\n");
    const start = lines.indexOf("Sessions without a task");
    assert.ok(start >= 0);
    const names = lines.slice(start + 1).filter((line) => line.startsWith("  ")).map((line) => line.trim());
    assert.deepEqual(names.sort(), ["closed task (busy)", "in a worktree (idle)", "werkbank-3b (idle)"]);
    assert.doesNotMatch(text, /foreign/);
  });

  test("sessions at a project get their own group", () => {
    mkdirSync(join(root, "knowledge/projects/software-factory"), { recursive: true });
    writeSessions(link("s1", "project", "software-factory"));
    const text = list({ sessions: [session("s1", "idle", "software-factory")] });
    assert.deepEqual(group(text, "Projects"), ["software-factory"]);
    assert.doesNotMatch(text, /Sessions without a task/);
  });

  test("an unresolved ticket entry has no task yet", () => {
    writeSessions(link("s1", "ticket", "99"));
    assert.match(list({ sessions: [session("s1", "idle", "99: task")] }), /Sessions without a task\n {2}99: task \(idle\)/);
  });

  test("garbage in the output is skipped", () => {
    const text = list({ sessions: [null, "x", { sessionId: 3 }, { sessionId: "a", cwd: root, status: "weird" }, session("ok", "idle", "fine")] });
    assert.match(text, /fine \(idle\)/);
    assert.doesNotMatch(text, /Sessions unknown/);
  });
});

describe("unknown sessions", () => {
  test("a failing claude leaves the tasks and says so", () => {
    const text = list({ fail: true });
    assert.ok(group(text, "Waiting for you").includes(FEATURE));
    assert.match(text, /Sessions unknown/);
  });

  test("a missing claude says so", () => {
    assert.match(list({ noClaude: true }), /Sessions unknown/);
  });

  test("claude output that is no JSON says so", () => {
    const result = collectTasks(root, { run: () => ({ status: 0, stdout: "not json" }) });
    assert.equal(result.sessionsKnown, false);
  });

  test("a timeout says so", () => {
    const result = collectTasks(root, { run: () => ({ status: null, error: Object.assign(new Error("spawnSync claude ETIMEDOUT"), { code: "ETIMEDOUT" }) }) });
    assert.equal(result.sessionsKnown, false);
    assert.ok(result.tasks.length > 0);
  });

  test("claude is asked with a time limit", () => {
    let call;
    collectTasks(root, { run: (...args) => { call = args; return { status: 0, stdout: "[]" }; } });
    assert.deepEqual(call[1], ["agents", "--json"]);
    assert.ok(call[2].timeout > 0 && call[2].timeout <= 30_000);
  });
});

describe("notes", () => {
  test("a missing hook is reported, a present one is not", () => {
    assert.match(list(), /Session hook not found in \.claude\/settings\.json/);
    assert.match(list(), /Session Names and Task Links/);
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude/settings.json"), JSON.stringify(HOOK_SETTINGS, null, 2));
    assert.doesNotMatch(list(), /Session hook/);
  });

  test("no hook note when the host is not Claude Code", () => {
    const project = join(root, ".agentic-toolkit/local.json");
    const before = readFileSync(project, "utf8");
    assert.match(before, /claude-code/);
    try {
      writeFileSync(project, before.replace(/claude-code/g, "codex-cli"));
      assert.doesNotMatch(list(), /Session hook/);
    } finally {
      writeFileSync(project, before);
    }
  });

  test("a broken status.json is shown with its error and the list goes on", () => {
    makeTask("70-kaputt", "design", "{ not json");
    const text = list();
    assert.match(text, /70-kaputt\s+unreadable\s+Problem: cannot read status\.json/);
    assert.ok(group(text, "Waiting for you").includes(FEATURE));
  });
});

function snapshot(dir) {
  const hash = createHash("sha256");
  const walk = (path) => {
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === ".git") continue;
      const full = join(path, entry.name);
      hash.update(full);
      if (entry.isDirectory()) walk(full);
      else hash.update(readFileSync(full));
    }
  };
  walk(dir);
  return hash.digest("hex");
}

describe("read only", () => {
  test("the workspace is byte for byte the same afterwards", () => {
    writeSessions(link("s1", "task", FEATURE, "design"));
    const before = snapshot(root);
    const status = git(root, ["status", "--porcelain"], env);
    list({ sessions: [session("s1", "busy", "x"), session("s2", "idle", "y")] });
    list({ fail: true });
    assert.equal(snapshot(root), before);
    assert.equal(git(root, ["status", "--porcelain"], env), status);
  });

  test("list writes no sessions.jsonl when none exists", () => {
    list({ sessions: [session("s1", "idle", "x")] });
    assert.throws(() => readFileSync(join(root, SESSIONS)));
  });

  test("list takes no arguments", () => {
    const result = spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.ts"), "list", "47"], { cwd: root, encoding: "utf8", env });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /list takes no arguments/);
  });

  test("listText of an empty overview", () => {
    assert.equal(listText({ tasks: [], projects: [], unassigned: [], sessionsKnown: true, hookInstalled: null }), "No open tasks.\n");
  });
});
