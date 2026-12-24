// Installed .agentic-toolkit/bin/task.ts, status commands (structure outline Phase 4)
// and the bind command (Phase 5).
// Real setup installs the script into a scratch repository outside the toolkit; the
// installed copy runs with HOME overridden and a repository-local Git user name.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { LIFECYCLE, STATES, localDate, transition, validateStatus } from "../core/bin/task.ts";
import { git, gitEnv } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
const SOURCE = fileURLToPath(new URL("../core/bin/task.ts", import.meta.url));
const USER = "Test User";

let scratch;
let root;
let env;

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-task-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  root = join(scratch, "project");
  git(scratch, ["init", "-q", "-b", "main", root], env);
  git(root, ["config", "user.name", USER], env);
  const setup = spawnSync(process.execPath, [BIN, root, "--operation", "setup", "--host", "claude-code", "--non-interactive", "--authorize"], {
    encoding: "utf8", env,
  });
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);
});

after(() => rmSync(scratch, { recursive: true, force: true }));

function task(...args) {
  return spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.ts"), ...args], { cwd: root, encoding: "utf8", env });
}

/** Create tasks/<slug>/ with an optional numbered task artifact; return its path. */
function taskDir(slug, artifact = null) {
  const directory = join(root, "tasks", slug);
  mkdirSync(directory, { recursive: true });
  if (artifact !== null) writeFileSync(join(directory, "01-task.md"), artifact);
  return directory;
}

const statusPath = (slug) => join(root, "tasks", slug, "status.json");
const readStatus = (slug) => JSON.parse(readFileSync(statusPath(slug), "utf8"));
const today = () => localDate();

describe("installation", () => {
  test("default setup installs the script byte-identical to the source and records it", () => {
    assert.ok(readFileSync(join(root, ".agentic-toolkit/bin/task.ts")).equals(readFileSync(SOURCE)));
    const record = JSON.parse(readFileSync(join(root, ".agentic-toolkit/managed.json"), "utf8"));
    assert.ok(".agentic-toolkit/bin/task.ts" in record.files);
  });
});

describe("status --init", () => {
  test("creates status.json with the Git user name as responsible and assignee", () => {
    taskDir("init-new");
    const result = task("status", "init-new", "--init");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^created: tasks\/init-new\/status\.json$/m);
    assert.deepEqual(readStatus("init-new"), {
      schema_version: 1,
      state: "captured",
      responsible: USER,
      assignees: [USER],
      binding: { branch: null, repositories: [] },
      updated: today(),
      history: [{ state: "captured", on: today(), by: USER }],
    });
    assert.ok(readFileSync(statusPath("init-new"), "utf8").endsWith("}\n"));
  });

  test("a slug led by a Jira issue key is accepted; a bare key or a lowercase title key part is not", () => {
    taskDir("KEY-111-order-export");
    const result = task("status", "KEY-111-order-export", "--init");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^created: tasks\/KEY-111-order-export\/status\.json$/m);
    for (const slug of ["KEY-111", "KEY-111-Order", "Key-111-order"]) {
      const rejected = task("status", slug, "--init");
      assert.equal(rejected.status, 2, slug);
      assert.match(rejected.stderr, /Jira issue key/, slug);
    }
  });

  test("a slug led by a GitHub issue number is accepted", () => {
    taskDir("32-order-export");
    const result = task("status", "32-order-export", "--init");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^created: tasks\/32-order-export\/status\.json$/m);
  });

  test("a second --init stops and leaves the file unchanged", () => {
    taskDir("init-twice");
    assert.equal(task("status", "init-twice", "--init").status, 0);
    const before = readFileSync(statusPath("init-twice"));
    const again = task("status", "init-twice", "--init");
    assert.equal(again.status, 2);
    assert.match(again.stderr, /status\.json already exists; nothing changed/);
    assert.ok(readFileSync(statusPath("init-twice")).equals(before));
  });

  test("--responsible and --assignees replace the defaults at --init", () => {
    taskDir("init-owner");
    const result = task("status", "init-owner", "--init", "--responsible", "jonas", "--assignees", "jonas, julian");
    assert.equal(result.status, 0, result.stderr);
    const status = readStatus("init-owner");
    assert.equal(status.responsible, "jonas");
    assert.deepEqual(status.assignees, ["jonas", "julian"]);
    assert.equal(status.history[0].by, USER, "history names who ran the command");
  });

  test("a missing task directory or Git user name stops without writing", () => {
    const missing = task("status", "no-such-task", "--init");
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /task directory not found: tasks\/no-such-task\//);
    assert.equal(existsSync(join(root, "tasks", "no-such-task")), false);

    taskDir("init-anonymous");
    git(root, ["config", "--unset", "user.name"], env);
    try {
      const anonymous = task("status", "init-anonymous", "--init");
      assert.equal(anonymous.status, 2);
      assert.match(anonymous.stderr, /Git user\.name is not set/);
      assert.equal(existsSync(statusPath("init-anonymous")), false);
    } finally {
      git(root, ["config", "user.name", USER], env);
    }
  });

  test("an email address is never stored as an identity", () => {
    taskDir("init-email");
    const result = task("status", "init-email", "--init", "--assignees", "someone@example.invalid");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /invalid assignee/);
    assert.equal(existsSync(statusPath("init-email")), false);
  });
});

describe("status --state", () => {
  test("forward moves append history in order, also when steps are skipped", () => {
    taskDir("forward");
    task("status", "forward", "--init");
    for (const state of ["research", "outline", "implementing"]) {
      const result = task("status", "forward", "--state", state);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /^updated: tasks\/forward\/status\.json$/m);
      assert.match(result.stdout, new RegExp(`^  state        ${state}$`, "m"));
    }
    const status = readStatus("forward");
    assert.equal(status.state, "implementing");
    assert.deepEqual(status.history.map((entry) => entry.state), ["captured", "research", "outline", "implementing"]);
    assert.ok(status.history.every((entry) => entry.by === USER && entry.on === today()));
  });

  test("a task never moves back, and the same state writes nothing", () => {
    taskDir("backward");
    task("status", "backward", "--init");
    task("status", "backward", "--state", "plan");
    const before = readFileSync(statusPath("backward"));
    const back = task("status", "backward", "--state", "research");
    assert.equal(back.status, 0, back.stderr);
    assert.match(back.stdout, /state stays plan: a task never moves back to research/);
    assert.match(back.stdout, /^unchanged: tasks\/backward\/status\.json$/m);
    const same = task("status", "backward", "--state", "plan");
    assert.equal(same.status, 0);
    assert.match(same.stdout, /state is already plan/);
    assert.ok(readFileSync(statusPath("backward")).equals(before));
  });

  test("blocked pauses a task and resumes to any state; done and cancelled close it", () => {
    taskDir("side-states");
    task("status", "side-states", "--init");
    task("status", "side-states", "--state", "plan");
    assert.equal(task("status", "side-states", "--state", "blocked").status, 0);
    assert.equal(task("status", "side-states", "--state", "design").status, 0, "resume from blocked");
    assert.equal(readStatus("side-states").state, "design");
    assert.equal(task("status", "side-states", "--state", "cancelled").status, 0);
    const before = readFileSync(statusPath("side-states"));
    const reopened = task("status", "side-states", "--state", "plan");
    assert.equal(reopened.status, 2);
    assert.match(reopened.stderr, /task is cancelled; its state is not changed/);
    assert.ok(readFileSync(statusPath("side-states")).equals(before));
    assert.deepEqual(readStatus("side-states").history.map((entry) => entry.state), ["captured", "plan", "blocked", "design", "cancelled"]);
  });

  test("an unknown state is a usage error", () => {
    taskDir("unknown-state");
    task("status", "unknown-state", "--init");
    const result = task("status", "unknown-state", "--state", "reviewing");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^usage: task\.ts status/m);
    assert.match(result.stderr, /unknown state: reviewing/);
    assert.equal(readStatus("unknown-state").state, "captured");
  });

  test("--state without status.json and without a legacy state asks for --init", () => {
    taskDir("no-status");
    const result = task("status", "no-status", "--state", "research");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /has no status\.json; create it with: task\.ts status no-status --init/);
    assert.equal(existsSync(statusPath("no-status")), false);
  });
});

describe("ownership changes", () => {
  test("responsible and assignees changes are recorded in history under the current state", () => {
    taskDir("owners");
    task("status", "owners", "--init");
    task("status", "owners", "--state", "design");
    const result = task("status", "owners", "--responsible", "jonas", "--assignees", "jonas,julian");
    assert.equal(result.status, 0, result.stderr);
    const status = readStatus("owners");
    assert.equal(status.state, "design");
    assert.equal(status.responsible, "jonas");
    assert.deepEqual(status.assignees, ["jonas", "julian"]);
    assert.deepEqual(status.history.slice(-2), [
      { state: "design", on: today(), by: USER, change: `responsible ${USER} -> jonas` },
      { state: "design", on: today(), by: USER, change: `assignees ${USER} -> jonas, julian` },
    ]);
    const nobody = task("status", "owners", "--assignees", "");
    assert.equal(nobody.status, 0, nobody.stderr);
    assert.match(nobody.stdout, /^  assignees    \(nobody\)$/m);
    assert.deepEqual(readStatus("owners").assignees, []);
  });
});

describe("reading", () => {
  test("status prints state, owner, assignees, binding and the last change", () => {
    taskDir("printed");
    task("status", "printed", "--init");
    const result = task("status", "printed");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, [
      "tasks/printed/status.json",
      "  state        captured",
      `  responsible  ${USER}`,
      `  assignees    ${USER}`,
      "  binding      (none)",
      `  updated      ${today()}`,
      `  last change  captured on ${today()} by ${USER}`,
      "",
    ].join("\n"));
  });

  test("an invalid status.json is reported and never overwritten", () => {
    const cases = {
      "not json": "{ broken\n",
      "extra key": JSON.stringify({ ...validStatus(), branch: "x" }),
      "newer schema": JSON.stringify({ ...validStatus(), schema_version: 2 }),
      "history off state": JSON.stringify({ ...validStatus(), state: "plan" }),
    };
    for (const [label, text] of Object.entries(cases)) {
      const slug = `invalid-${label.replaceAll(" ", "-")}`;
      taskDir(slug);
      writeFileSync(statusPath(slug), text);
      for (const args of [[], ["--state", "research"]]) {
        const result = task("status", slug, ...args);
        assert.equal(result.status, 2, `${label}: ${result.stdout}`);
        assert.match(result.stderr, /(cannot read|invalid) status\.json/, label);
      }
      assert.equal(readFileSync(statusPath(slug), "utf8"), text, label);
    }
  });
});

describe("legacy frontmatter", () => {
  const legacy = (status) => `---\ntask: "legacy"\ntype: task\ncreated: "2026-01-01T00:00:00+01:00"\nstatus: ${status}\nreferences: []\n---\n\n# Legacy\n`;

  test("a status: key in 01-task.md is read as the state and reported as legacy; nothing is written", () => {
    taskDir("legacy-read", legacy("captured"));
    const result = task("status", "legacy-read");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^tasks\/legacy-read\/01-task\.md \(legacy: status from frontmatter; no status\.json yet\)$/m);
    assert.match(result.stdout, /^  state        captured$/m);
    assert.equal(existsSync(statusPath("legacy-read")), false);
  });

  test("the next explicit status change writes status.json and leaves the artifact unchanged", () => {
    const artifact = legacy('"captured"');
    const directory = taskDir("legacy-write", artifact);
    const result = task("status", "legacy-write", "--state", "research");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^created: tasks\/legacy-write\/status\.json$/m);
    const status = readStatus("legacy-write");
    assert.equal(status.state, "research");
    assert.deepEqual(status.history, [
      { state: "captured", on: today(), by: USER, change: "adopted from 01-task.md frontmatter" },
      { state: "research", on: today(), by: USER },
    ]);
    assert.equal(readFileSync(join(directory, "01-task.md"), "utf8"), artifact);
  });

  test("a capture in the current format has no status key, so it needs --init", () => {
    const skill = readFileSync(fileURLToPath(new URL("../core/skills/create-task/SKILL.md", import.meta.url)), "utf8");
    const template = skill.match(/^```markdown\n([\s\S]*?)^```$/m)[1];
    assert.doesNotMatch(template.split("\n---\n")[0], /^status\s*:/m);
    taskDir("template-capture", template);
    const result = task("status", "template-capture");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /has no status\.json; create it with: task\.ts status template-capture --init/);
  });

  test("an unknown legacy status is reported", () => {
    taskDir("legacy-unknown", legacy("in-progress"));
    const result = task("status", "legacy-unknown");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /01-task\.md frontmatter names an unknown status: "in-progress"/);
  });
});

describe("bind", () => {
  const settings = (name) => join(root, ".agentic-toolkit", name);
  const WORKSPACE = {
    repositories: [
      { name: "team-docs", url: "https://example.invalid/team-docs.git", branch: "main", role: "documentation" },
      { name: "product-a", url: "https://example.invalid/product-a.git", branch: "main", role: "own" },
      { name: "service-b", url: "https://example.invalid/service-b.git", branch: "main", role: "own" },
      { name: "producer-x", url: "https://example.invalid/producer-x.git", branch: "main", role: "reference" },
    ],
  };
  const project = (prefix) => writeFileSync(settings("project.json"), `${JSON.stringify({
    schema_version: 1, hosts: ["claude-code"], skills: [], branch_prefix: prefix,
  })}\n`);

  before(() => writeFileSync(settings("workspace.json"), `${JSON.stringify(WORKSPACE)}\n`));
  after(() => {
    rmSync(settings("workspace.json"), { force: true });
    rmSync(settings("project.json"), { force: true });
  });

  test("the first bind sets the branch from prefix and slug; a second repository joins it", () => {
    project("feature/");
    taskDir("order-export");
    task("status", "order-export", "--init");
    task("status", "order-export", "--state", "plan");
    const first = task("bind", "order-export", "product-a");
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /^  binding      product-a on branch feature\/order-export$/m);
    // A later prefix change does not move the task: the bound branch wins.
    project("");
    const second = task("bind", "order-export", "service-b");
    assert.equal(second.status, 0, second.stderr);
    const status = readStatus("order-export");
    assert.deepEqual(status.binding, { branch: "feature/order-export", repositories: ["product-a", "service-b"] });
    assert.equal(status.state, "plan", "binding never changes the state");
    assert.deepEqual(status.history.slice(-2), [
      { state: "plan", on: today(), by: USER, change: "bound product-a on branch feature/order-export" },
      { state: "plan", on: today(), by: USER, change: "bound service-b on branch feature/order-export" },
    ]);

    const before = readFileSync(statusPath("order-export"));
    const again = task("bind", "order-export", "product-a");
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /^unchanged: tasks\/order-export\/status\.json already binds product-a on branch feature\/order-export$/m);
    assert.ok(readFileSync(statusPath("order-export")).equals(before));
  });

  test("another branch needs --rebind, which is written to the history", () => {
    project("");
    taskDir("rebind");
    task("status", "rebind", "--init");
    assert.equal(task("bind", "rebind", "product-a").status, 0);
    const before = readFileSync(statusPath("rebind"));
    const refused = task("bind", "rebind", "service-b", "--branch", "other");
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /tasks\/rebind is bound to branch rebind; service-b must use the same branch \(change the branch of the whole task with --branch <branch> --rebind\)/);
    assert.ok(readFileSync(statusPath("rebind")).equals(before), "nothing written");

    const rebound = task("bind", "rebind", "service-b", "--branch", "other", "--rebind");
    assert.equal(rebound.status, 0, rebound.stderr);
    const status = readStatus("rebind");
    assert.deepEqual(status.binding, { branch: "other", repositories: ["product-a", "service-b"] });
    assert.deepEqual(status.history.slice(-2).map((entry) => entry.change), [
      "binding branch rebind -> other", "bound service-b on branch other",
    ]);
  });

  test("only own repositories bind; usage errors and closed tasks write nothing", () => {
    taskDir("refused");
    task("status", "refused", "--init");
    const before = readFileSync(statusPath("refused"));
    const cases = [
      [["bind", "refused", "producer-x"], /producer-x is listed as reference; a task binds only own \(code\) repositories/],
      [["bind", "refused", "team-docs"], /team-docs is listed as documentation/],
      [["bind", "refused", "unknown"], /unknown is not listed in \.agentic-toolkit\/workspace\.json/],
      [["bind", "refused", "product-a", "--branch", "bad..name"], /invalid branch name: bad\.\.name/],
      [["bind", "refused", "product-a", "--rebind"], /^usage: task\.ts/m],
      [["bind", "refused"], /^usage: task\.ts/m],
      [["bind", "refused", "product-a", "--state", "plan"], /bind takes only --branch and --rebind/],
      [["status", "refused", "--branch", "x"], /--branch and --rebind apply only to bind/],
    ];
    for (const [args, pattern] of cases) {
      const result = task(...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, pattern, args.join(" "));
    }
    assert.ok(readFileSync(statusPath("refused")).equals(before));

    task("status", "refused", "--state", "done");
    const closed = task("bind", "refused", "product-a");
    assert.equal(closed.status, 2);
    assert.match(closed.stderr, /task is done; its binding is not changed/);

    taskDir("unbound");
    const missing = task("bind", "unbound", "product-a");
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /has no status\.json; create it with: task\.ts status unbound --init/);
  });

  test("a legacy task gets its status.json with the binding", () => {
    taskDir("legacy-bind", "---\ntask: legacy-bind\nstatus: plan\n---\n\n# Legacy\n");
    const result = task("bind", "legacy-bind", "product-a");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^created: tasks\/legacy-bind\/status\.json$/m);
    const status = readStatus("legacy-bind");
    assert.deepEqual(status.binding, { branch: "legacy-bind", repositories: ["product-a"] });
    assert.deepEqual(status.history.map((entry) => entry.change), ["adopted from 01-task.md frontmatter", "bound product-a on branch legacy-bind"]);
  });

  test("without workspace.json bind names what it needs", () => {
    rmSync(settings("workspace.json"));
    try {
      taskDir("no-workspace");
      task("status", "no-workspace", "--init");
      const result = task("bind", "no-workspace", "product-a");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /bind needs \.agentic-toolkit\/workspace\.json listing product-a as an own repository/);
    } finally {
      writeFileSync(settings("workspace.json"), `${JSON.stringify(WORKSPACE)}\n`);
    }
  });
});

describe("bind without a repository (single repository)", () => {
  test("outside a documentation workspace the bind records only the branch", () => {
    taskDir("single-bind");
    task("status", "single-bind", "--init");
    const first = task("bind", "single-bind", "--branch", "feature/single-bind");
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /^(?:created|updated): tasks\/single-bind\/status\.json$/m);
    assert.match(first.stdout, /^  binding      no repository yet, branch feature\/single-bind$/m);
    const status = readStatus("single-bind");
    assert.deepEqual(status.binding, { branch: "feature/single-bind", repositories: [] });
    assert.deepEqual(status.history.map((entry) => entry.change), [undefined, "binding branch (none) -> feature/single-bind"]);

    const again = task("bind", "single-bind", "--branch", "feature/single-bind");
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /^unchanged: tasks\/single-bind\/status\.json already binds the task on branch feature\/single-bind$/m);

    const other = task("bind", "single-bind", "--branch", "other");
    assert.equal(other.status, 2);
    assert.match(other.stderr, /tasks\/single-bind is bound to branch feature\/single-bind; the task must use the same branch/);
    const rebound = task("bind", "single-bind", "--branch", "other", "--rebind");
    assert.equal(rebound.status, 0, rebound.stderr);
    assert.deepEqual(readStatus("single-bind").binding, { branch: "other", repositories: [] });
  });

  test("a bind in a linked worktree also binds the main checkout's copy", () => {
    taskDir("mirror-bind");
    task("status", "mirror-bind", "--init");
    git(root, ["add", "-A"], env);
    git(root, ["commit", "-q", "-m", "mirror-bind task"], env);
    const worktree = join(root, ".claude", "worktrees", "mirror-bind");
    git(root, ["worktree", "add", "-q", "-b", "mirror-bind", worktree], env);
    try {
      const result = spawnSync(process.execPath, [join(worktree, ".agentic-toolkit/bin/task.ts"), "bind", "mirror-bind"], { cwd: worktree, encoding: "utf8", env });
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /^also in .+:$/m);
      const inWorktree = JSON.parse(readFileSync(join(worktree, "tasks", "mirror-bind", "status.json"), "utf8"));
      assert.deepEqual(inWorktree.binding, { branch: "mirror-bind", repositories: [] });
      assert.deepEqual(readStatus("mirror-bind").binding, { branch: "mirror-bind", repositories: [] });

      const fromMain = task("bind", "mirror-bind");
      assert.equal(fromMain.status, 0, fromMain.stderr + fromMain.stdout);
      assert.match(fromMain.stdout, /already binds the task on branch mirror-bind/);
    } finally {
      git(root, ["worktree", "remove", "--force", worktree], env);
    }
  });

  test("without --branch the branch is the prefix plus the slug", () => {
    taskDir("single-default");
    task("status", "single-default", "--init");
    assert.equal(task("bind", "single-default").status, 0);
    assert.deepEqual(readStatus("single-default").binding, { branch: "single-default", repositories: [] });
  });

  test("a documentation workspace still needs the repository name", () => {
    const path = join(root, ".agentic-toolkit", "workspace.json");
    writeFileSync(path, `${JSON.stringify({ repositories: [{ name: "team-docs", url: "https://example.invalid/d.git", branch: "main", role: "documentation" }] })}\n`);
    try {
      taskDir("doc-needs-repo");
      task("status", "doc-needs-repo", "--init");
      const result = task("bind", "doc-needs-repo", "--branch", "x");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /bind requires a repository name in a documentation workspace/);
    } finally {
      rmSync(path, { force: true });
    }
  });
});

describe("validator and transitions (module)", () => {
  test("the lifecycle and side states are the PRD's states", () => {
    assert.deepEqual(LIFECYCLE, ["captured", "research", "design", "outline", "plan", "implementing", "acceptance", "done"]);
    assert.deepEqual(STATES, [...LIFECYCLE, "blocked", "cancelled"]);
  });

  test("transition outcomes", () => {
    assert.equal(transition("captured", "plan"), "set");
    assert.equal(transition("plan", "research"), "kept");
    assert.equal(transition("plan", "plan"), "unchanged");
    assert.equal(transition("blocked", "captured"), "set");
    assert.equal(transition("acceptance", "blocked"), "set");
    assert.throws(() => transition("done", "plan"), /task is done/);
  });

  test("validateStatus accepts the documented shape with a binding", () => {
    const status = { ...validStatus(), binding: { branch: "order-export", repositories: ["product-a"] } };
    assert.equal(validateStatus(status), status);
    assert.throws(() => validateStatus({ ...validStatus(), assignees: ["a", "a"] }), /assignees must be unique/);
    assert.throws(() => validateStatus({ ...validStatus(), responsible: "a@b" }), /responsible/);
    assert.throws(() => validateStatus({ ...validStatus(), binding: { branch: null } }), /binding requires/);
    assert.throws(() => validateStatus({ ...validStatus(), binding: { branch: null, repositories: ["product-a"] } }), /binding\.branch must name/);
  });
});

function validStatus() {
  return {
    schema_version: 1,
    state: "captured",
    responsible: USER,
    assignees: [USER],
    binding: { branch: null, repositories: [] },
    updated: "2026-11-19",
    history: [{ state: "captured", on: "2026-11-19", by: USER }],
  };
}
