// Installed .agentic-toolkit/bin/task.ts start (documentation-repo-team-setup-config,
// structure outline Phase 7): the launch per host for a one-repo and a two-repo phase,
// phase selection from the plan, a blocked check that opens nothing, the --print output,
// and the state moving to implementing. No host is ever started: the installed copy runs
// only with --print, and the in-process run (core/bin/task.ts, the source of the
// installed copy) gets an injected spawn that records the call.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CHECK_EXIT, launchCommand, launchLine, parsePlanPhases, runStart, selectPhase } from "../core/bin/task.ts";
import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
const USER = "Test User";
const SLUG = "order-export";
const PLAN_NAME = "05-plan-order-export.md";

const PLAN = `---
task: order-export
type: plan
---

# Order Export Implementation Plan

## Overview

Export orders as CSV.

---

## Phase 1: Export endpoint

Repositories: product-a
Verification:

- product-a: \`npm test\`

### Success Criteria

#### Automated Verification

- [x] Tests pass: \`npm test\`

---

## Phase 2: Export endpoint + UI

Repositories: product-a, service-b
Verification:

- product-a: \`npm test\`
- service-b: \`./gradlew test\`

### Success Criteria

#### Automated Verification

- [ ] Tests pass in both repositories

\`\`\`markdown
## Phase 9: an example inside a code block
- [ ] not a box of the plan
\`\`\`

#### Manual Verification

- [ ] Download a CSV in the UI

---

## Phase 3: Release notes

Repositories: none

- [ ] Write the release notes

---

## Phase 4: Legacy phase without the line

- [ ] Something

---

## Execution State

- [ ] Current phase: 2
`;

let scratch;
let env;
let workspace;
let docs;

/**
 * The founder's workspace: Documentation Repo (committed and pushed), two own code
 * repositories, the task order-export bound to both on branch order-export, and a plan.
 */
function setupWorkspace() {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-start-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  const remotes = {
    docs: makeRemote(scratch, "team-docs", env),
    product: makeRemote(scratch, "product-a", env),
    service: makeRemote(scratch, "service-b", env),
  };
  workspace = join(scratch, "team");
  const url = (remote) => pathToFileURL(remote.bare).href;
  const setup = spawnSync(process.execPath, [
    BIN, workspace, "--host", "claude-code",
    "--primary-repo", url(remotes.docs), "--primary-role", "documentation",
    "--workspace-repo", `product-a=${url(remotes.product)}:own`,
    "--workspace-repo", `service-b=${url(remotes.service)}:own`,
    "--non-interactive", "--authorize",
  ], { encoding: "utf8", env });
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);
  docs = join(workspace, "repos", "team-docs");
  git(docs, ["config", "user.name", USER], env);
  mkdirSync(join(docs, "tasks", SLUG), { recursive: true });
  assert.equal(task("status", SLUG, "--init").status, 0);
  for (const repository of ["product-a", "service-b"]) {
    const created = spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/worktree.ts"), SLUG, "--repo", repository], {
      cwd: docs, encoding: "utf8", env,
    });
    assert.equal(created.status, 0, created.stderr + created.stdout);
  }
  writeFileSync(join(docs, "tasks", SLUG, PLAN_NAME), PLAN);
  git(docs, ["add", "-A"], env);
  git(docs, ["commit", "-q", "-m", "install and task"], env);
  git(docs, ["push", "-q", "origin", "main"], env);
}

function task(...args) {
  return spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/task.ts"), ...args], { cwd: docs, encoding: "utf8", env });
}

const worktree = (repository) => join(workspace, "worktrees", repository, SLUG);
const taskDir = () => join(docs, "tasks", SLUG);
const planPath = () => join(taskDir(), PLAN_NAME);
const statusText = () => readFileSync(join(taskDir(), "status.json"), "utf8");

function setHost(host) {
  const path = join(docs, ".agentic-toolkit", "project.json");
  const project = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, `${JSON.stringify({ ...project, hosts: [host] }, null, 2)}\n`);
}

/** The first prompt task start gives a session for a phase. */
function prompt(phase, title, repositories, verification) {
  return [
    `Task ${SLUG}: implement phase ${phase} (${title}) of ${planPath()} with /implement-plan.`,
    `Task folder: ${taskDir()}; record progress and status there.`,
    `Edit code only in the attached worktrees ${repositories.map((name) => `${worktree(name)} (${name})`).join(", ")} on branch ${SLUG}; commit code per worktree and task files separately in the documentation repository.`,
    "This session runs in the documentation repository: the code repositories' own instructions do not load, so read them in each worktree and run the plan's verification commands there.",
    `Verification: ${verification}.`,
  ].join(" ");
}

/** The attach arguments of a host for the given repositories. */
const attach = (flag, repositories) => repositories.flatMap((name) => [flag, worktree(name)]);

const SESSIONS = () => join(docs, ".agentic-toolkit", "sessions.jsonl");
const NOW = new Date(2026, 11, 24, 10, 0, 0);
const localIso = (date) => {
  const pad = (number) => String(number).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${zone}`;
};
const PHASE_1 = ["1", "Export endpoint", ["product-a"], "product-a: npm test"];
const PHASE_2 = ["2", "Export endpoint + UI", ["product-a", "service-b"], "product-a: npm test; service-b: ./gradlew test"];
const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

describe("task.ts start: plan phases", () => {
  test("the current phase is the first one with an unchecked box; code blocks and other sections do not count", () => {
    const phases = parsePlanPhases(PLAN);
    assert.deepEqual(phases.map((phase) => [phase.number, phase.title, phase.done]), [
      [1, "Export endpoint", true],
      [2, "Export endpoint + UI", false],
      [3, "Release notes", false],
      [4, "Legacy phase without the line", false],
    ]);
    assert.deepEqual(phases[1].repositories, ["product-a", "service-b"]);
    assert.deepEqual(phases[1].verification, [
      { repository: "product-a", command: "npm test" },
      { repository: "service-b", command: "./gradlew test" },
    ]);
    assert.deepEqual(phases[2].repositories, []);
    assert.equal(phases[3].repositories, null);
    assert.equal(selectPhase(phases).number, 2);
    assert.equal(selectPhase(phases, 1).number, 1);
    assert.throws(() => selectPhase(phases, 7), /the plan has no phase 7 \(phases: 1, 2, 3, 4\)/);
  });

  test("a check mark in the title closes a phase; a phase without boxes stays open; all done needs --phase", () => {
    const phases = parsePlanPhases("## ✅ Phase 1: Done\n\n- [ ] manual\n\n## Phase 2: No boxes\n\nRepositories: product-a\n");
    assert.deepEqual(phases.map((phase) => phase.done), [true, false]);
    assert.equal(selectPhase(phases).number, 2);
    assert.throws(() => selectPhase(parsePlanPhases("## Phase 1: A\n\n- [x] done\n")), /every plan phase is checked off; pass --phase <n>/);
    assert.throws(() => selectPhase(parsePlanPhases("# Plan\n")), /the plan has no ## Phase <n>: <title> headings/);
  });
});

describe("task.ts start: launchCommand per host", () => {
  const paths = {
    slug: SLUG,
    docRepo: "/w/repos/team-docs",
    taskDir: "/w/repos/team-docs/tasks/order-export",
    planPath: "/w/repos/team-docs/tasks/order-export/05-plan.md",
    branch: "order-export",
  };
  const one = { ...paths, worktrees: [{ repository: "product-a", path: "/w/worktrees/product-a/order-export" }], phase: { number: 1, title: "API" },
    verification: [{ repository: "product-a", command: "npm test" }] };
  const two = { ...paths, worktrees: [...one.worktrees, { repository: "service-b", path: "/w/worktrees/service-b/order-export" }],
    phase: { number: 2, title: "API + UI" },
    verification: [{ repository: "product-a", command: "npm test" }, { repository: "service-b", command: "./gradlew test" }] };

  const PROMPT_PARTS = [
    "Task order-export: implement phase 1 (API) of /w/repos/team-docs/tasks/order-export/05-plan.md with /implement-plan.",
    "Task folder: /w/repos/team-docs/tasks/order-export; record progress and status there.",
    "Edit code only in the attached worktrees /w/worktrees/product-a/order-export (product-a) on branch order-export; commit code per worktree and task files separately in the documentation repository.",
    "This session runs in the documentation repository: the code repositories' own instructions do not load, so read them in each worktree and run the plan's verification commands there.",
    "Verification: product-a: npm test.",
  ];
  const A = "/w/worktrees/product-a/order-export";
  const B = "/w/worktrees/service-b/order-export";

  test("every host opens in the documentation repository and attaches the phase worktrees (D15)", () => {
    for (const context of [one, two]) {
      const worktrees = context.worktrees.map((item) => item.path);
      const claude = launchCommand("claude-code", context);
      assert.equal(claude.cwd, "/w/repos/team-docs");
      assert.equal(claude.command, "claude");
      assert.deepEqual(claude.args, [claude.prompt, ...worktrees.flatMap((path) => ["--add-dir", path]), "--name", `order-export: implement p${context.phase.number}`]);
      assert.deepEqual(claude.attached, worktrees);

      const copilot = launchCommand("copilot-vscode", context);
      assert.equal(copilot.cwd, "/w/repos/team-docs");
      assert.deepEqual(copilot.args, [".", ...worktrees.flatMap((path) => ["--add", path])]);
      assert.equal(copilot.notes.at(-1), `first prompt for the session: ${copilot.prompt}`);

      const codex = launchCommand("codex-cli", context);
      assert.equal(codex.cwd, "/w/repos/team-docs");
      assert.deepEqual(codex.args, [codex.prompt, ...worktrees.flatMap((path) => ["--add-dir", path])]);

      for (const launch of [claude, copilot, codex]) {
        assert.equal("mode" in launch, false, "full/fallback mode is removed");
        assert.equal(launch.prompt, claude.prompt, "one first prompt for all hosts");
        assert.match(launch.notes[0], /^the session opens in the documentation repository; code worktrees are attached, never the session folder$/);
        assert.match(launch.notes[1], /^code-repo checks come from the plan: product-a: npm test/);
      }
    }
    assert.equal(launchLine(launchCommand("claude-code", one)), `cd /w/repos/team-docs && claude ${quoted(launchCommand("claude-code", one).prompt)} --add-dir ${A} --name ${quoted("order-export: implement p1")}`);
    assert.equal(launchLine(launchCommand("copilot-vscode", two)), `cd /w/repos/team-docs && code . --add ${A} --add ${B}`);
    assert.equal(launchLine(launchCommand("codex-cli", one)), `cd /w/repos/team-docs && codex ${quoted(launchCommand("codex-cli", one).prompt)} --add-dir ${A}`);
    assert.equal(launchCommand("claude-code", one).prompt, PROMPT_PARTS.join(" "));
    assert.throws(() => launchCommand("vim", one), /unknown host: vim/);
    assert.throws(() => launchCommand("claude-code", { ...one, worktrees: [] }), /at least one phase worktree/);
  });
});

describe("task.ts start: installed script", () => {
  before(setupWorkspace);
  after(() => rmSync(scratch, { recursive: true, force: true }));
  beforeEach(() => {
    git(docs, ["checkout", "-q", "--", "."], env);
    git(worktree("service-b"), ["switch", "-q", SLUG], env);
  });

  test("--print prints the exact claude-code command for the current two-repo phase and changes nothing", () => {
    const status = statusText();
    const head = git(docs, ["rev-parse", "HEAD"], env);
    const result = task("start", SLUG, "--print");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const [phase, title, repositories, verification] = PHASE_2;
    const expected = `cd ${docs} && claude ${quoted(prompt(phase, title, repositories, verification))} ${attach("--add-dir", repositories).join(" ")} --name ${quoted("order-export: implement p2")}`;
    assert.equal(result.stdout, `${expected}\n`);
    assert.doesNotMatch(result.stdout, /--session-id/, "--print starts no session");
    assert.equal(existsSync(join(docs, ".agentic-toolkit", "sessions.jsonl")), false, "--print writes no link");
    assert.match(result.stderr, /^task check: order-export$/m);
    assert.match(result.stderr, /^task start: order-export$/m);
    assert.match(result.stderr, /^ {2}✓ plan 05-plan-order-export\.md, phase 2 "Export endpoint \+ UI" {3}repos: product-a, service-b$/m);
    assert.match(result.stderr, /^ {2}→ Claude Code in the documentation repository team-docs$/m);
    assert.match(result.stderr, /^ {4}\+ attached: worktrees\/product-a\/order-export\/$/m);
    assert.match(result.stderr, /^ {4}\+ attached: worktrees\/service-b\/order-export\/$/m);
    assert.doesNotMatch(result.stderr, /fallback/);
    assert.equal(statusText(), status, "--print leaves the state");
    assert.equal(git(docs, ["rev-parse", "HEAD"], env), head);
    assert.equal(git(docs, ["status", "--porcelain"], env), "");
  });

  test("--phase 1 prints the one-repo command with the one worktree attached", () => {
    const result = task("start", SLUG, "--phase", "1", "--print");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const [phase, title, repositories, verification] = PHASE_1;
    assert.equal(result.stdout, `cd ${docs} && claude ${quoted(prompt(phase, title, repositories, verification))} --add-dir ${worktree("product-a")} --name ${quoted("order-export: implement p1")}\n`);
  });

  test("copilot-vscode and codex-cli open in the documentation repository and attach the worktrees", () => {
    setHost("copilot-vscode");
    const copilot = task("start", SLUG, "--print");
    assert.equal(copilot.status, 0, copilot.stderr + copilot.stdout);
    assert.equal(copilot.stdout, `cd ${docs} && code . ${attach("--add", PHASE_2[2]).join(" ")}\n`);
    assert.match(copilot.stderr, /^ {2}→ Copilot in VS Code in the documentation repository team-docs$/m);
    assert.match(copilot.stderr, /^ {4}code-repo checks come from the plan: product-a: npm test; service-b: \.\/gradlew test$/m);
    assert.match(copilot.stderr, /^ {4}first prompt for the session: Task order-export: implement phase 2/m);

    setHost("codex-cli");
    for (const [phaseArgs, [phase, title, repositories, verification]] of [[[], PHASE_2], [["--phase", "1"], PHASE_1]]) {
      const codex = task("start", SLUG, ...phaseArgs, "--print");
      assert.equal(codex.status, 0, codex.stderr + codex.stdout);
      assert.equal(codex.stdout, `cd ${docs} && codex ${quoted(prompt(phase, title, repositories, verification))} ${attach("--add-dir", repositories).join(" ")}\n`);
      assert.match(codex.stderr, /^ {4}the session opens in the documentation repository; code worktrees are attached, never the session folder$/m);
    }
  });

  test("a blocked check opens nothing and prints no command", async () => {
    git(worktree("service-b"), ["switch", "-q", "-c", "hotfix"], env);
    const status = statusText();
    const result = task("start", SLUG, "--print");
    assert.equal(result.status, CHECK_EXIT.block, result.stderr + result.stdout);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^ {2}✗ service-b {3}worktree on branch hotfix {2}\(binding: order-export\)$/m);
    assert.match(result.stderr, /^task start: stopped by the check; nothing was opened$/m);

    const calls = [];
    const code = await runStart(docs, SLUG, { out: () => {}, spawn: (...args) => calls.push(args) });
    assert.equal(code, CHECK_EXIT.block);
    assert.deepEqual(calls, [], "no host is started");
    assert.equal(statusText(), status, "the state stays");
  });

  test("a phase without code repositories, an unbound repository or a missing line stops with the next step", () => {
    const none = task("start", SLUG, "--phase", "3", "--print");
    assert.equal(none.status, 2);
    assert.equal(none.stdout, "");
    assert.match(none.stderr, /^task: phase 3 of tasks\/order-export\/05-plan-order-export\.md changes no code repository \(Repositories: none\); work on it in the documentation repository$/m);

    const legacy = task("start", SLUG, "--phase", "4", "--print");
    assert.equal(legacy.status, 2);
    assert.match(legacy.stderr, /^task: phase 4 of .* has no Repositories: line; add it \(iterate-plan\)/m);

    writeFileSync(planPath(), PLAN.replace("Repositories: product-a, service-b", "Repositories: product-a, web-c"));
    const unbound = task("start", SLUG, "--print");
    assert.equal(unbound.status, 2);
    assert.match(unbound.stderr, /^task: phase 2 of .* names web-c, not bound to the task; create the worktree first: bun \.agentic-toolkit\/bin\/worktree\.ts order-export --repo web-c$/m);

    mkdirSync(join(docs, "tasks", "unplanned"));
    assert.equal(task("status", "unplanned", "--init").status, 0);
    const unplanned = task("start", "unplanned", "--print");
    assert.equal(unplanned.status, 2);
    assert.match(unplanned.stderr, /^task: tasks\/unplanned\/ has no plan \(NN-plan-<name>\.md\); write one with \/create-plan$/m);
    rmSync(join(docs, "tasks", "unplanned"), { recursive: true });
  });

  test("the command line takes one slug, --phase <n> and --print; both belong to start only", () => {
    for (const [args, message] of [
      [["start"], /start requires exactly one task slug/],
      [["start", SLUG, "--phase", "zero"], /--phase requires a phase number/],
      [["start", SLUG, "--fix"], /start takes only --phase and --print/],
      [["check", SLUG, "--print"], /--phase and --print apply only to start/],
      [["status", SLUG, "--phase", "2"], /--phase and --print apply only to start/],
    ]) {
      const result = task(...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, /^usage: task\.ts status/m, args.join(" "));
      assert.match(result.stderr, message, args.join(" "));
    }
  });

  test("without --print the state moves to implementing before the host starts; a missing host names the command", async () => {
    const calls = [];
    let output = "";
    const code = await runStart(docs, SLUG, {
      out: (text) => {
        output += text;
      },
      spawn: (command, args, options) => {
        calls.push({ command, args, cwd: options.cwd, state: JSON.parse(statusText()).state, entry: readFileSync(SESSIONS(), "utf8") });
        return { status: 0 };
      },
      now: NOW,
      newSessionId: () => "11111111-1111-4111-8111-111111111111",
    });
    assert.equal(code, 0, output);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, "claude");
    assert.equal(calls[0].cwd, docs);
    assert.deepEqual(calls[0].args.slice(1, 5), attach("--add-dir", ["product-a", "service-b"]));
    assert.deepEqual(calls[0].args.slice(5, 7), ["--name", "order-export: implement p2"]);
    assert.deepEqual(calls[0].args.slice(7), ["--session-id", "11111111-1111-4111-8111-111111111111"]);
    assert.equal(calls[0].entry, `{"at":"${localIso(NOW)}","session":"11111111-1111-4111-8111-111111111111","kind":"task","slug":"order-export","step":"implement p2"}\n`, "the link exists before the start");
    assert.equal(calls[0].state, "implementing", "the state is written before the host starts");
    const status = JSON.parse(statusText());
    assert.equal(status.state, "implementing");
    assert.match(output, /--session-id 11111111-1111-4111-8111-111111111111/);
    assert.deepEqual(status.history.at(-1), { state: "implementing", on: status.updated, by: USER });
    assert.match(output, /^opening: cd .* && claude /m);

    const again = await runStart(docs, SLUG, { out: () => {}, spawn: () => ({ status: 0 }) });
    assert.equal(again, 0);
    assert.equal(JSON.parse(statusText()).history.length, status.history.length, "already implementing: nothing appended");

    await assert.rejects(
      runStart(docs, SLUG, { out: () => {}, spawn: () => ({ error: new Error("spawnSync claude ENOENT") }) }),
      /cannot start claude: spawnSync claude ENOENT; run it yourself: cd .* && claude /,
    );
  });
  test("an unwritable session file gives a warning and Claude starts anyway; Copilot and Codex get no link", async () => {
    rmSync(SESSIONS(), { force: true });
    mkdirSync(SESSIONS());
    let output = "";
    const calls = [];
    const code = await runStart(docs, SLUG, {
      out: (text) => {
        output += text;
      },
      spawn: (command, args) => {
        calls.push({ command, args });
        return { status: 0 };
      },
    });
    assert.equal(code, 0, output);
    assert.match(output, /^warning: cannot record the session link in \.agentic-toolkit\/sessions\.jsonl: /m);
    assert.equal(calls.length, 1, "the start goes on");
    assert.equal(calls[0].args.at(-2), "--session-id");
    rmSync(SESSIONS(), { recursive: true });

    for (const host of ["copilot-vscode", "codex-cli"]) {
      setHost(host);
      const other = [];
      await runStart(docs, SLUG, { out: () => {}, spawn: (command, args) => other.push({ command, args }) || { status: 0 } });
      assert.equal(other[0].args.includes("--name"), false, host);
      assert.equal(other[0].args.includes("--session-id"), false, host);
      assert.equal(existsSync(SESSIONS()), false, `${host} writes no link`);
    }
  });
});
