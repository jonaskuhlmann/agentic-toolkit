// Installed .agentic-toolkit/bin/task.ts hook (structure outline Phase 1): a typed skill call
// names the session and records the task in sessions.jsonl. The installed script runs as a
// process with the hook input on stdin, as Claude Code starts it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { parsePrompt, resolveTarget } from "../core/bin/task.ts";
import { ensureIgnores } from "../lib/setup/ignore-rules.ts";
import { git, gitEnv } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
const SESSION = "5ba241f6-1111-4222-8333-444455556666";
const OTHER = "9ca241f6-1111-4222-8333-444455556666";
const SESSIONS = ".agentic-toolkit/sessions.jsonl";

let scratch;
let root;
let env;

function setup(target, extra = []) {
  return spawnSync(process.execPath, [BIN, target, "--operation", "setup", "--host", "claude-code", "--non-interactive", "--authorize", ...extra], {
    encoding: "utf8", env,
  });
}

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-hook-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  root = join(scratch, "project");
  git(scratch, ["init", "-q", "-b", "main", root], env);
  git(root, ["config", "user.name", "Test User"], env);
  const result = setup(root);
  assert.equal(result.status, 0, result.stderr + result.stdout);
});

after(() => rmSync(scratch, { recursive: true, force: true }));

function makeTask(slug, state = "design") {
  mkdirSync(join(root, "tasks", slug), { recursive: true });
  const status = {
    schema_version: 1, state, responsible: "Test User", assignees: ["Test User"],
    binding: { branch: null, repositories: [] }, updated: "2026-12-24",
    history: [{ state, on: "2026-12-24", by: "Test User" }],
  };
  writeFileSync(join(root, "tasks", slug, "status.json"), `${JSON.stringify(status, null, 2)}\n`);
}

beforeEach(() => {
  rmSync(join(root, "tasks"), { recursive: true, force: true });
  rmSync(join(root, "knowledge"), { recursive: true, force: true });
  rmSync(join(root, "repos"), { recursive: true, force: true });
  rmSync(join(root, SESSIONS), { force: true });
  makeTask("47-sessions-zuordnen-tasks-auflisten");
  makeTask("37-mcp-projekte", "plan");
  makeTask("37-mcp-abrechnen", "design");
  makeTask("32-fertig", "done");
});

/** Start the installed hook; cwd and the environment variable are the caller's choice. */
function hook(input, { cwd = root, projectDir = root, stdin } = {}) {
  const hookEnv = { ...env };
  delete hookEnv.CLAUDE_PROJECT_DIR;
  if (projectDir) hookEnv.CLAUDE_PROJECT_DIR = projectDir;
  const result = spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.ts"), "hook"], {
    cwd, encoding: "utf8", env: hookEnv,
    input: stdin ?? JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: SESSION, cwd, ...input }),
  });
  assert.equal(result.status, 0, `the hook always exits 0: ${result.stderr}`);
  return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput : null;
}

const prompt = (text, extra = {}) => hook({ prompt: text, ...extra });

function entries() {
  const path = join(root, SESSIONS);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

describe("one skill call", () => {
  test("a slug names the session and writes the entry", () => {
    const output = prompt("/create-design-discussion 47-sessions-zuordnen-tasks-auflisten");
    assert.equal(output.hookEventName, "UserPromptSubmit");
    assert.equal(output.sessionTitle, "47-sessions-zuordnen-tasks-auflisten: design");
    const [entry] = entries();
    assert.deepEqual({ ...entry, at: "x" }, { at: "x", session: SESSION, kind: "task", slug: "47-sessions-zuordnen-tasks-auflisten", step: "design" });
    assert.match(entry.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  });

  test("a unique number names the open task", () => {
    assert.equal(prompt("/create-plan 47").sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    assert.equal(entries()[0].slug, "47-sessions-zuordnen-tasks-auflisten");
  });

  test("a path of the task counts as the task", () => {
    const output = prompt("/create-structure-outline @tasks/37-mcp-projekte/03-design-discussion-x.md");
    assert.equal(output.sessionTitle, "37-mcp-projekte: outline");
  });

  test("a phase is part of the step", () => {
    assert.equal(prompt("/implement-plan 37-mcp-projekte phase 2").sessionTitle, "37-mcp-projekte: implement p2");
    assert.equal(prompt("/implement-plan 37-mcp-projekte --phase 3").sessionTitle, "37-mcp-projekte: implement p3");
  });

  test("an IDE block before or behind the call changes nothing, even naming another task", () => {
    const block = "<ide_opened_file>The user opened the file /x/tasks/37-mcp-abrechnen/01-task.md in the IDE.</ide_opened_file>";
    assert.equal(prompt(`${block}\n/create-plan 47`).sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    rmSync(join(root, SESSIONS));
    assert.equal(prompt(`/create-plan 47\n${block}`).sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    assert.equal(entries().length, 1);
    assert.equal(entries()[0].slug, "47-sessions-zuordnen-tasks-auflisten");
  });

  test("the target may stand on the next line", () => {
    assert.equal(prompt("/create-plan\n47").sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
  });

  test("plain text after the skill keeps the task of the session", () => {
    prompt("/create-plan 47");
    assert.equal(prompt("/iterate-plan make it shorter"), null, "same task, same step");
    assert.equal(prompt("/iterate-structure-outline mach es kürzer").sessionTitle, "47-sessions-zuordnen-tasks-auflisten: outline");
    assert.deepEqual(entries().map(({ slug, step }) => [slug, step]), [
      ["47-sessions-zuordnen-tasks-auflisten", "plan"], ["47-sessions-zuordnen-tasks-auflisten", "outline"],
    ]);
  });

  test("plain text without a task, a mistyped slug and an unknown number lead to a question", () => {
    assert.match(prompt("/iterate-plan make it shorter").additionalContext, /Ask the user/);
    prompt("/create-plan 47");
    for (const target of ["47-sesions", "99", "tasks/unknown/01-task.md"]) {
      assert.match(prompt(`/iterate-plan ${target}`).additionalContext, /matches no open task/, target);
    }
    assert.equal(entries().length, 1);
  });

  test("a closed task is not meant by a number", () => {
    const output = prompt("/create-plan 32");
    assert.equal(output.sessionTitle, undefined);
    assert.match(output.additionalContext, /matches no open task/);
    assert.equal(entries().length, 0);
  });

  test("a question that only mentions a skill gives no output", () => {
    for (const text of ["why can I not start /create-plan 47", "danach /create-design-discussion", "hello", "/ci-commit", "/unknown-skill 47"]) {
      assert.equal(prompt(text), null, text);
    }
    assert.equal(entries().length, 0);
  });
});

describe("unclear tasks", () => {
  test("#37 with several open tasks asks with the candidates and writes nothing", () => {
    const output = prompt("/create-plan #37");
    assert.equal(output.sessionTitle, undefined);
    assert.match(output.additionalContext, /37-mcp-abrechnen, 37-mcp-projekte/);
    assert.match(output.additionalContext, /Ask the user/);
    assert.equal(entries().length, 0);
  });

  test("no target: the earlier task of the session, otherwise a question", () => {
    const first = prompt("/create-research");
    assert.match(first.additionalContext, /Ask the user/);
    assert.equal(entries().length, 0);
    prompt("/create-research 37-mcp-projekte");
    assert.equal(prompt("/create-design-discussion").sessionTitle, "37-mcp-projekte: design");
    assert.deepEqual(entries().map((entry) => entry.slug), ["37-mcp-projekte", "37-mcp-projekte"]);
  });

  test("a project and a task of the same name ask", () => {
    mkdirSync(join(root, "knowledge/projects/software-factory"), { recursive: true });
    makeTask("software-factory", "design");
    const output = prompt("/create-prd software-factory");
    assert.match(output.additionalContext, /tasks\/software-factory, knowledge\/projects\/software-factory/);
    assert.equal(entries().length, 0);
  });
});

describe("steps and tasks over time", () => {
  test("two steps of one task: two lines and a new name", () => {
    assert.equal(prompt("/create-research 47").sessionTitle, "47-sessions-zuordnen-tasks-auflisten: research");
    const second = prompt("/create-design-discussion 47");
    assert.equal(second.sessionTitle, "47-sessions-zuordnen-tasks-auflisten: design");
    assert.equal(second.additionalContext, undefined);
    assert.deepEqual(entries().map((entry) => entry.step), ["research", "design"]);
  });

  test("an iterate skill belongs to the same step as its create skill", () => {
    prompt("/create-plan 47");
    assert.equal(prompt("/iterate-plan 47"), null);
    assert.equal(entries().length, 1);
  });

  test("the same step again writes no line", () => {
    prompt("/create-plan 47");
    assert.equal(prompt("/create-plan 47-sessions-zuordnen-tasks-auflisten"), null);
    assert.equal(entries().length, 1);
  });

  test("another task is recorded and a new session is recommended, exit 0", () => {
    prompt("/create-plan 47");
    const output = prompt("/create-plan 37-mcp-projekte");
    assert.equal(output.sessionTitle, "37-mcp-projekte: plan");
    assert.match(output.additionalContext, /Recommend a new session/);
    assert.equal(entries().length, 2);
  });

  test("another session starts its own history", () => {
    prompt("/create-plan 47");
    const output = prompt("/create-plan 47", { session_id: OTHER });
    assert.equal(output.sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    assert.equal(entries().length, 2);
  });

  test("/create-task #47 is named 47: task and later counts as the same task", () => {
    rmSync(join(root, "tasks/47-sessions-zuordnen-tasks-auflisten"), { recursive: true });
    assert.equal(prompt("/create-task #47").sessionTitle, "47: task");
    assert.deepEqual({ ...entries()[0], at: "x" }, { at: "x", session: SESSION, kind: "ticket", slug: "47", step: "task" });
    makeTask("47-sessions-zuordnen-tasks-auflisten", "captured");
    const output = prompt("/create-research 47");
    assert.equal(output.sessionTitle, "47-sessions-zuordnen-tasks-auflisten: research");
    assert.equal(output.additionalContext, undefined, "the ticket was this task");
  });

  test("/create-task without a ticket number does nothing", () => {
    assert.equal(prompt("/create-task Please build an export"), null);
    assert.equal(entries().length, 0);
  });

  test("/create-prd software-factory is a project", () => {
    mkdirSync(join(root, "knowledge/projects/software-factory"), { recursive: true });
    assert.equal(prompt("/create-prd software-factory").sessionTitle, "software-factory: prd");
    assert.equal(entries()[0].kind, "project");
  });
});

/** A skill started by Claude: the PreToolUse event of the Skill tool. */
const skillTool = (skill, args = "", extra = {}) =>
  hook({ hook_event_name: "PreToolUse", tool_name: "Skill", tool_input: { skill, args }, ...extra });

/** `task.ts use` as a process; the session id comes from the environment unless named. */
function use(args, { session = SESSION, cwd = root } = {}) {
  const useEnv = { ...env, CLAUDE_PROJECT_DIR: root };
  delete useEnv.CLAUDE_CODE_SESSION_ID;
  if (session) useEnv.CLAUDE_CODE_SESSION_ID = session;
  return spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.ts"), "use", ...args], { cwd, encoding: "utf8", env: useEnv });
}

describe("skills started by Claude and the pending name", () => {
  test("PreToolUse writes a pending entry, the next input sets the name once", () => {
    assert.equal(skillTool("create-plan", "47"), null);
    assert.deepEqual(entries().map(({ slug, step, title }) => [slug, step, title]), [["47-sessions-zuordnen-tasks-auflisten", "plan", "pending"]]);
    const named = prompt("go on");
    assert.equal(named.sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    assert.equal(entries().length, 2);
    assert.equal(entries()[1].title, "set");
    assert.equal(entries()[1].kind, undefined);
    assert.equal(prompt("and again"), null);
    assert.equal(entries().length, 2);
  });

  test("a typed call and the Skill tool for the same call write one entry", () => {
    assert.equal(prompt("/create-plan 47").sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    assert.equal(skillTool("create-plan", "47"), null);
    assert.equal(entries().length, 1);
    rmSync(join(root, SESSIONS));
    skillTool("create-plan", "47");
    assert.equal(prompt("/create-plan 47").sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan", "the pending name is set");
    assert.equal(entries().filter((entry) => entry.kind).length, 1);
  });

  test("a call from a subagent does nothing", () => {
    assert.equal(skillTool("create-plan", "47", { agent_id: "a1b2c3" }), null);
    assert.equal(entries().length, 0);
  });

  test("other tools, unknown skills and malformed tool input do nothing", () => {
    assert.equal(hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } }), null);
    assert.equal(skillTool("ci-commit", "47"), null);
    assert.equal(hook({ hook_event_name: "PreToolUse", tool_name: "Skill", tool_input: "x" }), null);
    assert.equal(hook({ hook_event_name: "PreToolUse", tool_name: "Skill", tool_input: { skill: 5 } }), null);
    assert.equal(entries().length, 0);
  });

  test("an unclear task asks with the command to run after the answer", () => {
    const output = skillTool("create-plan", "#37");
    assert.equal(output.hookEventName, "PreToolUse");
    assert.match(output.additionalContext, /37-mcp-abrechnen, 37-mcp-projekte/);
    assert.match(output.additionalContext, new RegExp(`task\\.ts use <task-or-project> --step "plan" --session ${SESSION}`));
    assert.equal(entries().length, 0);
  });

  test("a skill without a phase keeps the phase of the session", () => {
    prompt("/implement-plan 47 phase 2");
    assert.equal(skillTool("implement-plan", "47"), null);
    assert.equal(entries().length, 1);
    assert.equal(entries()[0].step, "implement p2");
  });

  test("another task through the Skill tool recommends a new session", () => {
    prompt("/create-plan 47");
    const output = skillTool("create-plan", "37-mcp-projekte");
    assert.match(output.additionalContext, /Recommend a new session/);
    assert.equal(prompt("ok").sessionTitle, "37-mcp-projekte: plan");
  });
});

describe("use", () => {
  test("a typed /use-task names the session from status.json and the following use writes nothing", () => {
    const output = prompt("/use-task 47");
    assert.equal(output.sessionTitle, "47-sessions-zuordnen-tasks-auflisten: design");
    assert.deepEqual({ ...entries()[0], at: "x" }, { at: "x", session: SESSION, kind: "task", slug: "47-sessions-zuordnen-tasks-auflisten", step: "design" });
    const result = use(["47"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /already works on/);
    assert.equal(entries().length, 1);
  });

  test("the step follows the state: captured is task, implementing is implement", () => {
    makeTask("40-erfasst", "captured");
    makeTask("41-laeuft", "implementing");
    assert.equal(prompt("/use-task 40").sessionTitle, "40-erfasst: task");
    assert.equal(prompt("/use-task 41").sessionTitle, "41-laeuft: implement");
  });

  test("use links with the state's step and the name follows with the next input", () => {
    const result = use(["37-mcp-projekte"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Linked session .* to 37-mcp-projekte: plan/);
    assert.equal(entries()[0].title, "pending");
    assert.equal(prompt("hello").sessionTitle, "37-mcp-projekte: plan");
  });

  test("use --step and --session keep the step after a question", () => {
    const result = use(["#37", "--step", "outline", "--session", OTHER]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /matches several: 37-mcp-abrechnen, 37-mcp-projekte/);
    const linked = use(["37-mcp-projekte", "--step", "outline", "--session", OTHER], { session: null });
    assert.equal(linked.status, 0, linked.stderr);
    assert.deepEqual(entries().map(({ session, step }) => [session, step]), [[OTHER, "outline"]]);
    assert.equal(prompt("next", { session_id: OTHER }).sessionTitle, "37-mcp-projekte: outline");
  });

  test("a project has no step", () => {
    mkdirSync(join(root, "knowledge/projects/software-factory"), { recursive: true });
    assert.equal(prompt("/use-task software-factory").sessionTitle, "software-factory");
    assert.equal(entries()[0].step, null);
  });

  test("a typed /use-task with an ambiguous or unknown name writes nothing and leaves the question to the skill", () => {
    assert.equal(prompt("/use-task 37"), null);
    assert.equal(prompt("/use-task nonsense"), null);
    assert.equal(entries().length, 0);
  });

  test("no session id, an ambiguous number, an unknown name and a bad step end with exit 2", () => {
    const missing = use(["47"], { session: null });
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /no session id/);
    const ambiguous = use(["37"]);
    assert.equal(ambiguous.status, 2);
    assert.match(ambiguous.stderr, /37-mcp-abrechnen, 37-mcp-projekte/);
    const unknown = use(["no-such-task"]);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /matches no open task or project/);
    assert.equal(use(["47", "--step", "Plan!"]).status, 2);
    assert.equal(use(["47", "--session", "../x"]).status, 2);
    assert.equal(use([]).status, 2);
    assert.equal(entries().length, 0);
  });

  test("use from a subfolder writes into the main checkout", () => {
    const sub = join(root, "tasks", "37-mcp-projekte");
    assert.equal(use(["47"], { cwd: sub }).status, 0);
    assert.equal(entries().length, 1);
    assert.equal(existsSync(join(sub, ".agentic-toolkit")), false);
  });
});

describe("robustness", () => {
  test("a broken line, an unreadable file and invalid input end with exit 0", () => {
    writeFileSync(join(root, SESSIONS), "{not json\n");
    assert.equal(prompt("/create-plan 47").sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    assert.equal(entries().length, 1, "the broken line stays, the new line is on its own");
    assert.equal(readFileSync(join(root, SESSIONS), "utf8").split("\n").length, 3);

    rmSync(join(root, SESSIONS));
    mkdirSync(join(root, SESSIONS));
    assert.equal(prompt("/create-plan 47"), null, "a directory in place of the file");
    rmSync(join(root, SESSIONS), { recursive: true });

    for (const stdin of ["", "not json", "[]", "null", JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: 5 })]) {
      assert.equal(hook({}, { stdin }), null, stdin);
    }
    assert.equal(hook({ prompt: "/create-plan 47", session_id: "../x" }), null, "an unsafe session id");
    assert.equal(hook({ prompt: "/create-plan 47", hook_event_name: "PreToolUse" }), null, "another event");
    assert.equal(entries().length, 0);
  });

  test("from a subfolder, with and without CLAUDE_PROJECT_DIR, the entry lands in the main checkout", () => {
    const sub = join(root, "tasks", "37-mcp-projekte");
    prompt("/create-plan 37-mcp-projekte", { cwd: sub });
    assert.equal(hook({ prompt: "/create-research 47", cwd: sub }, { cwd: sub, projectDir: null }).sessionTitle, "47-sessions-zuordnen-tasks-auflisten: research");
    assert.equal(entries().length, 2);
    assert.equal(existsSync(join(sub, ".agentic-toolkit")), false);
  });

  test("from repos/<name>/ (another Git repository) the project directory decides", () => {
    const other = join(root, "repos", "other");
    git(root, ["init", "-q", "-b", "main", other], env);
    const output = hook({ prompt: "/create-plan 47", cwd: other }, { cwd: other });
    assert.equal(output.sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    assert.equal(entries().length, 1);
    assert.equal(existsSync(join(other, SESSIONS)), false);
  });

  test("from a linked worktree the entry lands in the main checkout", () => {
    git(root, ["add", "-A"], env);
    git(root, ["commit", "-q", "-m", "init"], env);
    rmSync(join(scratch, "linked"), { recursive: true, force: true });
    const linked = join(scratch, "linked");
    git(root, ["worktree", "add", "-q", "-b", "other", linked], env);
    const output = hook({ prompt: "/create-plan 47", cwd: linked }, { cwd: linked, projectDir: linked });
    assert.equal(output.sessionTitle, "47-sessions-zuordnen-tasks-auflisten: plan");
    assert.equal(entries().length, 1);
    assert.equal(existsSync(join(linked, SESSIONS)), false);
  });
});

describe("parsing", () => {
  test("skill, step, phase and target", () => {
    assert.deepEqual(parsePrompt("/create-plan 37-mcp-projekte"), { skill: "create-plan", step: "plan", target: "37-mcp-projekte" });
    assert.deepEqual(parsePrompt("/implement-plan 35-x phase 2"), { skill: "implement-plan", step: "implement", phase: 2, target: "35-x" });
    assert.deepEqual(parsePrompt("/implement-outline phase 1 35-x"), { skill: "implement-outline", step: "implement", phase: 1, target: "35-x" });
    assert.deepEqual(parsePrompt("/iterate-implementation"), { skill: "iterate-implementation", step: "implement", target: null });
    assert.deepEqual(parsePrompt("/create-task #47"), { skill: "create-task", step: "task", target: "#47" });
    assert.equal(parsePrompt("/setup"), null);
    assert.equal(parsePrompt("text /create-plan"), null);
  });

  test("a number reaches only open tasks, a slug its folder", () => {
    assert.deepEqual(resolveTarget(root, "47"), { kind: "task", slug: "47-sessions-zuordnen-tasks-auflisten" });
    assert.equal(resolveTarget(root, "37").kind, "ambiguous");
    assert.deepEqual(resolveTarget(root, "32"), { kind: "none" });
    assert.deepEqual(resolveTarget(root, "32-fertig"), { kind: "task", slug: "32-fertig" });
    assert.deepEqual(resolveTarget(root, "../x"), { kind: "none" });
  });
});

describe("the ignore rule of the session map", () => {
  const hash = (text) => createHash("sha256").update(text).digest("hex");

  test("a new installation ignores sessions.jsonl and a second run changes nothing", () => {
    const target = join(scratch, "fresh");
    git(scratch, ["init", "-q", "-b", "main", target], env);
    const first = setup(target);
    assert.equal(first.status, 0, first.stderr + first.stdout);
    assert.equal(git(target, ["check-ignore", SESSIONS], env), SESSIONS);
    const ignore = readFileSync(join(target, ".gitignore"), "utf8");
    assert.ok(ignore.split("\n").includes(SESSIONS));
    const second = setup(target);
    assert.equal(second.status, 0, second.stderr + second.stdout);
    assert.match(second.stdout, /Nothing to change/);
    assert.equal(readFileSync(join(target, ".gitignore"), "utf8"), ignore);
  });

  test("an existing installation without the rule gets it after approval", () => {
    const target = join(scratch, "older");
    git(scratch, ["init", "-q", "-b", "main", target], env);
    assert.equal(setup(target).status, 0);
    const before = ".agentic-toolkit/local.json\nbuild/\n";
    writeFileSync(join(target, ".gitignore"), before);
    const after = `${before}${SESSIONS}\n`;
    const stopped = setup(target);
    assert.equal(stopped.status, 2, "a change of an existing file needs its approval");
    assert.equal(readFileSync(join(target, ".gitignore"), "utf8"), before);
    const approved = setup(target, ["--approve-change", `.gitignore=${hash(before)}:${hash(after)}`]);
    assert.equal(approved.status, 0, approved.stderr + approved.stdout);
    assert.equal(readFileSync(join(target, ".gitignore"), "utf8"), after);
    assert.match(setup(target).stdout, /Nothing to change/);
  });

  test("ensureIgnores adds the rule once and returns null when it is there", () => {
    const target = join(scratch, "unit");
    git(scratch, ["init", "-q", "-b", "main", target], env);
    const content = ensureIgnores(target, { local: false });
    assert.equal(content.toString(), `${SESSIONS}\n`);
    writeFileSync(join(target, ".gitignore"), content);
    assert.equal(ensureIgnores(target, { local: false }), null);
  });
});
