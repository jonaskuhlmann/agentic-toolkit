// Installed .agentic-toolkit/bin/task.mjs check (documentation-repo-team-setup-config,
// structure outline Phase 6): each PRD way of breaking alignment, its reported line and
// exit code, and that Git state changes only through a fix confirmed with "y".
// Real setup builds a documentation workspace from file:// remotes; the installed copy
// runs with HOME overridden. Confirmed fixes run in-process (core/bin/task.mjs, the
// source of the installed copy) with an injected confirmation, because the test has no
// terminal; the installed copy proves that a non-interactive --fix never fixes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CHECK_EXIT, compareVersions, runCheck } from "../core/bin/task.mjs";
import { git, gitEnv, makeRemote, pushCommit } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));
const SKILLS = fileURLToPath(new URL("../core/skills", import.meta.url));
const USER = "Test User";
const SLUG = "order-export";

let scratch;
let env;
let workspace;
let docs;
let remotes;

/**
 * The founder's workspace: Documentation Repo (committed and pushed), two own code
 * repositories, and the task order-export bound to both on branch order-export.
 */
function setupWorkspace() {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-check-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  remotes = {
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
    const created = spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/worktree.mjs"), SLUG, "--repo", repository], {
      cwd: docs, encoding: "utf8", env,
    });
    assert.equal(created.status, 0, created.stderr + created.stdout);
  }
  git(docs, ["add", "-A"], env);
  git(docs, ["commit", "-q", "-m", "install and task"], env);
  git(docs, ["push", "-q", "origin", "main"], env);
}

function useWorkspace() {
  beforeEach(setupWorkspace);
  afterEach(() => rmSync(scratch, { recursive: true, force: true }));
}

function task(...args) {
  return spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/task.mjs"), ...args], { cwd: docs, encoding: "utf8", env });
}

/** The installed check with stdin from a pipe (never a terminal). */
function check(slug = SLUG, ...args) {
  return spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/task.mjs"), "check", slug, ...args], {
    cwd: docs, encoding: "utf8", env, input: "y\ny\ny\n",
  });
}

const worktree = (repository) => join(workspace, "worktrees", repository, SLUG);
const mainCheckout = (repository) => join(workspace, "repos", repository);
const branchOf = (path) => git(path, ["branch", "--show-current"], env);

/** Refs, worktree registrations, HEADs and working-tree status of every repository. */
function gitState() {
  const state = {};
  const paths = [docs, mainCheckout("product-a"), mainCheckout("service-b"), worktree("product-a"), worktree("service-b")];
  for (const path of paths) {
    if (!existsSync(path)) {
      state[path] = "missing";
      continue;
    }
    state[path] = {
      refs: git(path, ["for-each-ref", "--format=%(refname) %(objectname)"], env),
      worktrees: git(path, ["worktree", "list", "--porcelain"], env),
      head: git(path, ["rev-parse", "HEAD"], env),
      branch: git(path, ["branch", "--show-current"], env),
      status: git(path, ["status", "--porcelain"], env),
    };
  }
  return state;
}

/** In-process check with a scripted confirmation; returns exit code, output and questions asked. */
async function confirmedCheck(answer, { fix = true } = {}) {
  let output = "";
  const questions = [];
  const code = await runCheck(docs, SLUG, {
    fix,
    interactive: true,
    confirm: async (question) => {
      questions.push(question);
      return answer;
    },
    out: (text) => {
      output += text;
    },
  });
  return { code, output, questions };
}

/** Assert that a non-interactive --fix (with "y" on stdin) reports and changes nothing. */
function assertNoFixWithoutTerminal(expected) {
  const before = gitState();
  const result = check(SLUG, "--fix");
  assert.equal(result.status, expected, result.stderr + result.stdout);
  assert.match(result.stdout, /^Fixes run only after confirmation in a terminal; this run is not interactive, so nothing was changed\.$/m);
  assert.deepEqual(gitState(), before);
}

describe("task.mjs check: in sync", () => {
  useWorkspace();

  test("a bound task in a pushed documentation workspace reports every rule ok (exit 0)", () => {
    const before = gitState();
    const result = check();
    assert.equal(result.status, CHECK_EXIT.ok, result.stderr + result.stdout);
    assert.match(result.stdout, /^task check: order-export$/m);
    assert.match(result.stdout, /^ {2}✓ status {6}state captured, responsible Test User$/m);
    assert.match(result.stdout, /^ {2}✓ product-a {3}worktree present, branch order-export, 0 commit\(s\) ahead of origin\/main$/m);
    assert.match(result.stdout, /^ {2}✓ service-b {3}worktree present, branch order-export, 0 commit\(s\) ahead of origin\/main$/m);
    assert.match(result.stdout, /^ {2}✓ team-docs {3}up to date with origin\/main$/m);
    assert.match(result.stdout, /^ {2}→ in sync$/m);
    assert.doesNotMatch(result.stdout, /[⚠✗]/);
    assert.deepEqual(gitState(), before, "the check only reads");
  });

  test("a task without binding is in sync; without status.json it warns; an invalid one blocks", () => {
    mkdirSync(join(docs, "tasks", "fresh"));
    assert.equal(task("status", "fresh", "--init").status, 0);
    assert.equal(check("fresh").status, CHECK_EXIT.ok);

    mkdirSync(join(docs, "tasks", "unstarted"));
    const unstarted = check("unstarted");
    assert.equal(unstarted.status, CHECK_EXIT.warn);
    assert.match(unstarted.stdout, /⚠ status {6}tasks\/unstarted\/ has no status\.json; create it with: task\.mjs status unstarted --init$/m);

    writeFileSync(join(docs, "tasks", "fresh", "status.json"), "{}\n");
    const invalid = check("fresh");
    assert.equal(invalid.status, CHECK_EXIT.block);
    assert.match(invalid.stderr, /^task: invalid status\.json: status requires exactly the fields/m);
  });

  test("the command line takes one slug and only --fix; --fix belongs to check only", () => {
    for (const args of [["check"], ["check", SLUG, "--state", "plan"], ["check", SLUG, "other"], ["status", SLUG, "--fix"]]) {
      const result = task(...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, /^usage: task\.mjs status/m, args.join(" "));
    }
  });
});

describe("task.mjs check: hard mismatches block", () => {
  useWorkspace();

  test("a worktree on another branch blocks; the switch runs only after y", async () => {
    git(worktree("service-b"), ["switch", "-q", "-c", "hotfix"], env);
    const before = gitState();
    const result = check();
    assert.equal(result.status, CHECK_EXIT.block, result.stderr + result.stdout);
    assert.match(result.stdout, /^ {2}✗ service-b {3}worktree on branch hotfix {2}\(binding: order-export\)$/m);
    assert.match(result.stdout, /^ {6}fix: switch worktrees\/service-b\/order-export back to order-export {2}\(run task\.mjs check order-export --fix in a terminal; it asks first\)$/m);
    assert.match(result.stdout, /^ {2}→ blocked: 1 hard mismatch\(es\); the task does not continue until they are fixed$/m);
    assert.deepEqual(gitState(), before);
    assertNoFixWithoutTerminal(CHECK_EXIT.block);

    const declined = await confirmedCheck(false);
    assert.equal(declined.code, CHECK_EXIT.block);
    assert.deepEqual(declined.questions, ["Apply this fix? [y/N] "]);
    assert.match(declined.output, new RegExp(`^ {2}git -C ${worktree("service-b")} switch order-export$`, "m"));
    assert.match(declined.output, /^ {2}skipped; nothing changed$/m);
    assert.deepEqual(gitState(), before, "a declined fix changes nothing");

    const accepted = await confirmedCheck(true);
    assert.equal(accepted.code, CHECK_EXIT.ok, accepted.output);
    assert.match(accepted.output, /^ {2}applied$/m);
    assert.equal(branchOf(worktree("service-b")), "order-export");
    assert.match(accepted.output.split("applied")[1], /→ in sync/, "the check runs again after a fix");
  });

  test("a worktree with local changes on another branch gets no fix", async () => {
    git(worktree("service-b"), ["switch", "-q", "-c", "hotfix"], env);
    writeFileSync(join(worktree("service-b"), "README.md"), "changed\n");
    const result = check();
    assert.equal(result.status, CHECK_EXIT.block);
    assert.match(result.stdout, /^ {6}worktrees\/service-b\/order-export has local changes; commit or stash them, then rerun the check$/m);
    assert.doesNotMatch(result.stdout, /fix:/);
    const before = gitState();
    const run = await confirmedCheck(true);
    assert.equal(run.code, CHECK_EXIT.block);
    assert.deepEqual(run.questions, [], "nothing to confirm");
    assert.deepEqual(gitState(), before);
  });

  test("a deleted worktree blocks; it is recreated from the local branch only after y", async () => {
    rmSync(worktree("product-a"), { recursive: true, force: true });
    const before = gitState();
    const result = check();
    assert.equal(result.status, CHECK_EXIT.block, result.stderr + result.stdout);
    assert.match(result.stdout, /^ {2}✗ product-a {3}worktree missing at worktrees\/product-a\/order-export {2}\(binding: order-export\)$/m);
    assert.match(result.stdout, /^ {6}fix: recreate worktrees\/product-a\/order-export from the local branch order-export/m);
    assertNoFixWithoutTerminal(CHECK_EXIT.block);

    const declined = await confirmedCheck(false);
    assert.equal(declined.code, CHECK_EXIT.block);
    assert.deepEqual(gitState(), before);
    assert.equal(existsSync(worktree("product-a")), false);

    const accepted = await confirmedCheck(true);
    assert.equal(accepted.code, CHECK_EXIT.ok, accepted.output);
    assert.equal(branchOf(worktree("product-a")), "order-export");
    assert.equal(readFileSync(join(worktree("product-a"), "README.md"), "utf8"), "product-a\n");
  });

  test("another member takes over a pushed task branch: the worktree is created from origin after y", async () => {
    writeFileSync(join(worktree("product-a"), "export.txt"), "export\n");
    git(worktree("product-a"), ["add", "-A"], env);
    git(worktree("product-a"), ["commit", "-q", "-m", "export"], env);
    git(worktree("product-a"), ["push", "-q", "origin", "order-export"], env);
    const pushed = git(worktree("product-a"), ["rev-parse", "HEAD"], env);
    // This machine never had the worktree: no worktree, no local branch, no fetched ref.
    git(mainCheckout("product-a"), ["worktree", "remove", worktree("product-a")], env);
    git(mainCheckout("product-a"), ["branch", "-q", "-D", "order-export"], env);
    git(mainCheckout("product-a"), ["update-ref", "-d", "refs/remotes/origin/order-export"], env);
    const before = gitState();

    const result = check();
    assert.equal(result.status, CHECK_EXIT.block, result.stderr + result.stdout);
    assert.match(result.stdout, /^ {6}fix: take over the pushed branch: create worktrees\/product-a\/order-export from origin\/order-export/m);
    assert.match(result.stdout, /^ {6}the worktree bootstrap of \.agentic-toolkit\/worktree-repos\/product-a\.json is not run by the check$/m);
    assert.deepEqual(gitState(), before, "ls-remote reads origin without fetching");
    assertNoFixWithoutTerminal(CHECK_EXIT.block);

    const declined = await confirmedCheck(false);
    assert.equal(declined.code, CHECK_EXIT.block);
    assert.deepEqual(gitState(), before);

    const accepted = await confirmedCheck(true);
    assert.equal(accepted.code, CHECK_EXIT.ok, accepted.output);
    assert.equal(branchOf(worktree("product-a")), "order-export");
    assert.equal(git(worktree("product-a"), ["rev-parse", "HEAD"], env), pushed);
    assert.equal(git(worktree("product-a"), ["rev-parse", "--abbrev-ref", "@{upstream}"], env), "origin/order-export");
  });

  test("a branch that exists only on another machine is reported and never created fresh", async () => {
    git(mainCheckout("product-a"), ["worktree", "remove", worktree("product-a")], env);
    git(mainCheckout("product-a"), ["branch", "-q", "-D", "order-export"], env);
    const before = gitState();
    const result = check();
    assert.equal(result.status, CHECK_EXIT.block, result.stderr + result.stdout);
    assert.match(result.stdout,
      /^ {6}branch order-export is neither on origin nor in repos\/product-a: it exists only on the machine that created the worktree; ask Test User to push it\. A fresh branch of that name is never created\.$/m);
    assert.doesNotMatch(result.stdout, /fix:/);

    const run = await confirmedCheck(true);
    assert.equal(run.code, CHECK_EXIT.block);
    assert.deepEqual(run.questions, [], "no fix is offered");
    assert.deepEqual(gitState(), before);
    assert.equal(spawnSync("git", ["-C", mainCheckout("product-a"), "show-ref", "--verify", "--quiet", "refs/heads/order-export"]).status, 1);
  });
});

describe("task.mjs check: drift warns", () => {
  useWorkspace();

  /** A teammate's clone of the documentation repository that pushes a change. */
  function teammatePush(change) {
    const clone = join(scratch, "teammate-docs");
    if (!existsSync(clone)) git(scratch, ["clone", "-q", remotes.docs.bare, clone], env);
    change(clone);
    git(clone, ["add", "-A"], env);
    git(clone, ["commit", "-q", "-m", "teammate change"], env);
    git(clone, ["push", "-q", "origin", "main"], env);
  }

  test("a moved base branch and a code main checkout off its branch warn (exit 1)", () => {
    pushCommit(remotes.product, "base.txt", "moved\n", env);
    git(mainCheckout("product-a"), ["fetch", "-q", "origin"], env);
    git(mainCheckout("service-b"), ["switch", "-q", "-c", "hotfix-7"], env);
    const before = gitState();
    const result = check();
    assert.equal(result.status, CHECK_EXIT.warn, result.stderr + result.stdout);
    assert.match(result.stdout, /^ {2}⚠ product-a {3}origin\/main moved 1 commit\(s\) since the task branch left it$/m);
    assert.match(result.stdout, /^ {2}⚠ repos\/service-b main checkout on branch hotfix-7 {2}\(base branch: main\)$/m);
    assert.match(result.stdout, /^ {2}→ 2 warning\(s\); work can continue$/m);
    assert.doesNotMatch(result.stdout, /fix:/);
    const withFix = check(SLUG, "--fix");
    assert.equal(withFix.status, CHECK_EXIT.warn, "drift offers no fix; --fix changes nothing");
    assert.deepEqual(gitState(), before);
  });

  test("changed team settings on origin put the documentation repository behind (exit 1)", () => {
    teammatePush((clone) => {
      const path = join(clone, ".agentic-toolkit/project.json");
      writeFileSync(path, `${JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), branch_prefix: "feature/" }, null, 2)}\n`);
    });
    const before = gitState();
    const unfetched = check();
    assert.equal(unfetched.status, CHECK_EXIT.warn, unfetched.stderr + unfetched.stdout);
    assert.match(unfetched.stdout,
      new RegExp(`^ {2}⚠ team-docs {3}behind origin/main: origin has commits not fetched yet \\(skills or team settings may have changed\\); update with: git -C ${docs} pull --ff-only$`, "m"));
    assert.deepEqual(gitState(), before, "the check does not fetch");

    git(docs, ["fetch", "-q", "origin"], env);
    const fetched = check();
    assert.equal(fetched.status, CHECK_EXIT.warn);
    assert.match(fetched.stdout, /^ {2}⚠ team-docs {3}1 commit\(s\) behind origin\/main \(skills or team settings changed\); update with: git -C .* pull --ff-only$/m);
  });

  test("team files written by a newer toolkit on origin warn about the older local toolkit", () => {
    teammatePush((clone) => {
      const path = join(clone, ".agentic-toolkit/managed.json");
      writeFileSync(path, `${JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), toolkit_version: "99.0.0" }, null, 2)}\n`);
    });
    git(docs, ["fetch", "-q", "origin"], env);
    const local = JSON.parse(readFileSync(join(docs, ".agentic-toolkit/managed.json"), "utf8")).toolkit_version;
    const result = check();
    assert.equal(result.status, CHECK_EXIT.warn, result.stderr + result.stdout);
    assert.match(result.stdout, new RegExp(
      `^ {2}⚠ toolkit {5}origin/main has managed files from agentic-toolkit 99\\.0\\.0, this checkout from ${local.replaceAll(".", "\\.")}; ` +
      "pull, and run setup only with agentic-toolkit 99\\.0\\.0 or newer$", "m"));
  });

  test("an invalid team setting and an assignee list without you warn", () => {
    writeFileSync(join(docs, ".agentic-toolkit/test-management.json"), "{ not json\n");
    assert.equal(task("status", SLUG, "--assignees", "jonas").status, 0);
    const before = gitState();
    const result = check();
    assert.equal(result.status, CHECK_EXIT.warn, result.stderr + result.stdout);
    assert.match(result.stdout, /^ {2}⚠ settings {4}invalid \.agentic-toolkit\/test-management\.json \(written by create-test-plan, shared\): /m);
    assert.match(result.stdout, /^ {2}⚠ assignee {4}jonas \(you: Test User\)$/m);
    assert.deepEqual(gitState(), before);
  });

  test("compareVersions orders major.minor.patch", () => {
    assert.equal(compareVersions("1.2.0", "1.10.0"), -1);
    assert.equal(compareVersions("2.0.0", "1.9.9"), 1);
    assert.equal(compareVersions("1.1.0", "1.1.0"), 0);
    assert.equal(compareVersions("x", "1.0.0"), null);
  });
});

describe("task skills run the check at their start", () => {
  // Every skill that works on an existing task's artifacts; create-task starts the task.
  const TASK_SKILLS = [
    "create-research-questions", "create-research", "create-design-discussion", "create-prd",
    "create-structure-outline", "create-tech-design", "create-plan", "create-test-plan",
    "implement-plan", "implement-outline", "run-acceptance",
    "iterate-research-questions", "iterate-research", "iterate-design-discussion", "iterate-prd",
    "iterate-structure-outline", "iterate-tech-design", "iterate-plan", "iterate-implementation",
  ];
  const section = (name) => {
    const text = readFileSync(join(SKILLS, name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
    const match = /^## Task Sync Check\n[\s\S]*?(?=^## )/m.exec(text);
    return { text, match };
  };

  test("each task skill carries the one shared paragraph as its first section", () => {
    const shared = section(TASK_SKILLS[0]).match?.[0];
    assert.ok(shared, "the shared section exists");
    assert.match(shared, /run `node \.agentic-toolkit\/bin\/task\.mjs check <task-slug>`/);
    assert.match(shared, /Exit 2 means a hard mismatch[\s\S]*and stop\./);
    assert.match(shared, /Exit 1 means drift: show the\nwarnings to the user and continue\./);
    assert.match(shared, /`task\.mjs check <task-slug> --fix` in a terminal, which asks before each\./);
    for (const name of TASK_SKILLS) {
      const { text, match } = section(name);
      assert.equal(match?.[0], shared, `${name}: identical shared section`);
      const firstSection = /^## .*$/m.exec(text.replace(/^```[\s\S]*?^```/gm, ""))?.[0];
      assert.equal(firstSection, "## Task Sync Check", `${name}: the check comes before the skill's own work`);
    }
  });

  test("skills outside the task flow do not run the check", () => {
    const listed = new Set(TASK_SKILLS);
    for (const name of readdirSync(SKILLS).filter((entry) => !listed.has(entry))) {
      const path = join(SKILLS, name, "SKILL.md");
      if (existsSync(path)) assert.doesNotMatch(readFileSync(path, "utf8"), /task\.mjs check/, name);
    }
  });
});

describe("task.mjs check: branch-only binding (single repository)", () => {
  let single;
  let singleEnv;
  let project;

  beforeEach(() => {
    single = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-check-single-")));
    mkdirSync(join(single, "home"));
    singleEnv = gitEnv(join(single, "home"));
    project = join(single, "project");
    git(single, ["init", "-q", "-b", "main", project], singleEnv);
    git(project, ["config", "user.name", USER], singleEnv);
    const setup = spawnSync(process.execPath, [
      BIN, project, "--operation", "setup", "--host", "claude-code", "--include-optional", "setup-worktree",
      "--worktree-location", "repo", "--non-interactive", "--authorize",
    ], { encoding: "utf8", env: singleEnv });
    assert.equal(setup.status, 0, setup.stderr + setup.stdout);
    mkdirSync(join(project, "tasks", SLUG), { recursive: true });
    const script = (...args) => spawnSync(process.execPath, [join(project, ".agentic-toolkit/bin", args.shift()), ...args], { cwd: project, encoding: "utf8", env: singleEnv });
    assert.equal(script("task.mjs", "status", SLUG, "--init").status, 0);
    git(project, ["add", "-A"], singleEnv);
    git(project, ["commit", "-q", "-m", "install and task"], singleEnv);
    const created = script("worktree.mjs", SLUG);
    assert.equal(created.status, 0, created.stderr + created.stdout);
  });
  afterEach(() => rmSync(single, { recursive: true, force: true }));

  const taskWorktree = () => join(project, ".claude/worktrees", SLUG);
  const run = (cwd) => spawnSync(process.execPath, [join(project, ".agentic-toolkit/bin/task.mjs"), "check", SLUG], { cwd, encoding: "utf8", env: singleEnv });
  /**
   * Commit the worktree's binding on the task branch. worktree.mjs already wrote the same
   * binding into the main checkout's copy, so the check blocks there without a merge.
   */
  function shareBinding() {
    git(taskWorktree(), ["add", "-A"], singleEnv);
    git(taskWorktree(), ["commit", "-q", "-m", "bind"], singleEnv);
    const status = JSON.parse(readFileSync(join(project, "tasks", SLUG, "status.json"), "utf8"));
    assert.deepEqual(status.binding, { branch: SLUG, repositories: [] });
  }

  test("the worktree on the bound branch is in sync", () => {
    const result = run(taskWorktree());
    assert.equal(result.status, CHECK_EXIT.ok, result.stdout + result.stderr);
    assert.match(result.stdout, /✓ worktree\s+.*on branch order-export/);
    shareBinding();
    assert.equal(run(project).status, CHECK_EXIT.ok, "also from the main checkout");
  });

  test("a missing worktree blocks and offers a recreation from the local branch", async () => {
    shareBinding();
    git(project, ["worktree", "remove", taskWorktree()], singleEnv);
    const result = run(project);
    assert.equal(result.status, CHECK_EXIT.block, result.stdout);
    assert.match(result.stdout, /✗ worktree\s+no worktree on branch order-export at .*\.claude\/worktrees\/order-export/);
    assert.match(result.stdout, /fix: recreate .* from the local branch order-export/);
    let output = "";
    const code = await runCheck(project, SLUG, { fix: true, interactive: true, confirm: async () => true, out: (text) => { output += text; } });
    assert.equal(code, CHECK_EXIT.ok, output);
    assert.equal(git(taskWorktree(), ["branch", "--show-current"], singleEnv), SLUG);
  });

  test("a worktree on another branch blocks", () => {
    shareBinding();
    git(taskWorktree(), ["switch", "-q", "-c", "elsewhere"], singleEnv);
    const result = run(project);
    assert.equal(result.status, CHECK_EXIT.block, result.stdout);
    assert.match(result.stdout, /✗ worktree\s+.* on branch elsewhere {2}\(binding: order-export\)/);
    assert.match(result.stdout, /fix: switch .* back to order-export/);
  });

  test("a closed task is not checked", () => {
    shareBinding();
    git(project, ["worktree", "remove", taskWorktree()], singleEnv);
    const done = spawnSync(process.execPath, [join(project, ".agentic-toolkit/bin/task.mjs"), "status", SLUG, "--state", "done"], { cwd: project, encoding: "utf8", env: singleEnv });
    assert.equal(done.status, 0, done.stderr);
    assert.doesNotMatch(run(project).stdout, /worktree/);
  });
});
