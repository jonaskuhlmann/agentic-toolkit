// Installed .agentic-toolkit/bin/worktree.mjs (PRD R7, R9, addendum A1; AC-06, AC-08).
// Each test installs the script with real setup into a temp Git repository outside
// the toolkit, commits the shared files, and runs the installed copy with HOME overridden.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { git as fixtureGit, makeRemote, pushCommit } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));
const MARKER_COMMAND = "node -e \"require('fs').writeFileSync('bootstrapped.txt', process.cwd())\"";

let scratch;
let root;
let home;
let env;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-wtscript-")));
  root = join(scratch, "project");
  home = join(scratch, "home");
  mkdirSync(home);
  env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  writeFileSync(join(root, "tracked.txt"), "committed\n");
  git("add", "tracked.txt");
  git("commit", "-q", "-m", "initial");
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function git(...args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", env });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

/** Install the worktree workflow, write shared bootstrap steps and commit the shared files. */
function install(location, { host = "claude-code", base, copy = [], commands = [] } = {}) {
  const args = [root, "--operation", "setup", "--host", host, "--include-optional", "setup-worktree", "--worktree-location", location];
  if (base) args.push("--worktree-base", base);
  const result = spawnSync(process.execPath, [BIN, ...args, "--non-interactive", "--authorize"], { encoding: "utf8", env });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  writeFileSync(join(root, ".agentic-toolkit/worktree.json"), `${JSON.stringify({ copy, commands }, null, 2)}\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "install agentic-toolkit");
  assert.equal(git("status", "--porcelain"), "");
}

function script(...args) {
  return spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/worktree.mjs"), ...args], { cwd: root, encoding: "utf8", env });
}

function worktreeCount() {
  return git("worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length;
}

describe("locations", () => {
  const cases = {
    repo: () => join(root, ".claude/worktrees/feature-a"),
    home: () => join(home, ".agentic-toolkit/workspaces/project/feature-a"),
    custom: () => join(scratch, "custom/project/feature-a"),
  };
  for (const [location, expected] of Object.entries(cases)) {
    test(`${location}: creates a ready worktree and leaves the main status clean`, () => {
      install(location, { base: location === "custom" ? join(scratch, "custom") : undefined });
      const result = script("feature-a");
      assert.equal(result.status, 0, result.stderr + result.stdout);
      const path = expected();
      assert.equal(realpathSync(spawnSync("git", ["-C", path, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim()), path);
      assert.equal(spawnSync("git", ["-C", path, "branch", "--show-current"], { encoding: "utf8" }).stdout.trim(), "feature-a");
      assert.equal(git("rev-parse", "feature-a"), git("rev-parse", "main"), "new branch starts at HEAD");
      assert.ok(existsSync(join(path, "tasks/feature-a")), "task directory created");
      assert.equal(git("status", "--porcelain", "--untracked-files=all"), "", "main worktree status stays clean");
    });
  }

  test("each host uses its own in-repository directory", () => {
    install("repo", { host: "copilot-vscode" });
    assert.equal(script("feature-b").status, 0);
    assert.ok(existsSync(join(root, ".github/worktrees/feature-b/.git")));
    assert.equal(git("status", "--porcelain", "--untracked-files=all"), "");
  });

  test("repo location stops when the worktree directory is not Git-ignored", () => {
    install("repo");
    rmSync(join(root, ".claude/worktrees/.gitignore"));
    const result = script("feature-a");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /not Git-ignored/);
    assert.equal(worktreeCount(), 1);
  });
});

describe("collisions and reuse", () => {
  test("an existing branch is checked out without -b", () => {
    install("home");
    git("branch", "existing");
    git("checkout", "-q", "existing");
    writeFileSync(join(root, "branch-only.txt"), "on branch\n");
    git("add", "branch-only.txt");
    git("commit", "-q", "-m", "branch commit");
    git("checkout", "-q", "main");
    const result = script("existing");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /branch: reuse existing existing/);
    const path = join(home, ".agentic-toolkit/workspaces/project/existing");
    assert.equal(readFileSync(join(path, "branch-only.txt"), "utf8"), "on branch\n");
    assert.equal(spawnSync("git", ["-C", path, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim(), git("rev-parse", "existing"));
  });

  test("an existing path stops without changes", () => {
    install("home");
    const path = join(home, ".agentic-toolkit/workspaces/project/taken");
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "keep.txt"), "mine\n");
    const result = script("taken");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /worktree path already exists; nothing changed/);
    assert.doesNotMatch(result.stderr, /usage:/, "usage is printed only for argument errors");
    assert.deepEqual(readdirSync(path), ["keep.txt"]);
    assert.equal(spawnSync("git", ["-C", root, "show-ref", "--verify", "--quiet", "refs/heads/taken"]).status, 1, "no branch created");
    assert.equal(worktreeCount(), 1);
  });

  test("--from with an existing branch stops without changes", () => {
    install("home");
    git("branch", "existing");
    const result = script("existing", "--from", "main");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /already exists; omit --from/);
    assert.equal(worktreeCount(), 1);
  });

  test("invalid slugs and unresolved refs are rejected", () => {
    install("home");
    for (const args of [["Bad_Slug"], ["-x"], ["a", "b"], ["ok", "--from", "-HEAD"], ["KEY-111"], ["key-111-Title"], ["KEY-0-title"], ["KEY_111-title"]]) {
      const result = script(...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, /^usage: worktree\.mjs/, `argument error prints usage: ${args.join(" ")}`);
    }
    const unresolved = script("ok", "--from", "no-such-ref");
    assert.equal(unresolved.status, 2);
    assert.match(unresolved.stderr, /starting ref does not resolve to a commit/);
    assert.doesNotMatch(unresolved.stderr, /usage:/);
    assert.equal(worktreeCount(), 1);
  });

  test("a Jira issue key may lead the slug and names the branch and task folder", () => {
    install("home");
    const result = script("ABC-111-order-export");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const worktree = join(home, ".agentic-toolkit/workspaces/project/ABC-111-order-export");
    assert.equal(git("-C", worktree, "branch", "--show-current"), "ABC-111-order-export");
    assert.ok(existsSync(join(worktree, "tasks/ABC-111-order-export")), "task folder uses the same slug");
  });

  test("a GitHub issue number may lead the slug and names the branch and task folder", () => {
    install("home");
    const result = script("32-order-export");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const worktree = join(home, ".agentic-toolkit/workspaces/project/32-order-export");
    assert.equal(git("-C", worktree, "branch", "--show-current"), "32-order-export");
    assert.ok(existsSync(join(worktree, "tasks/32-order-export")), "task folder uses the same slug");
  });

  test("a missing location configuration is reported", () => {
    install("home");
    rmSync(join(root, ".agentic-toolkit/local.json"));
    const result = script("feature-a");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /no worktree location configured/);
    assert.doesNotMatch(result.stderr, /usage:/);
  });
});

describe("--from and task directory", () => {
  test("--from starts the new branch at the given ref", () => {
    install("home");
    const first = git("rev-list", "--max-parents=0", "HEAD");
    const result = script("old-start", "--from", first);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(git("rev-parse", "old-start"), first);
  });

  test("an existing task directory is left unchanged", () => {
    install("home");
    mkdirSync(join(root, "tasks/planned"), { recursive: true });
    writeFileSync(join(root, "tasks/planned/01-task.md"), "# Task\n");
    git("add", "tasks");
    git("commit", "-q", "-m", "task");
    const result = script("planned");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /task directory exists, unchanged: tasks\/planned\//);
    const taskDir = join(home, ".agentic-toolkit/workspaces/project/planned/tasks/planned");
    assert.deepEqual(readdirSync(taskDir), ["01-task.md"]);
    assert.equal(readFileSync(join(taskDir, "01-task.md"), "utf8"), "# Task\n");
  });
});

describe("task binding (single repository)", () => {
  /** Commit tasks/<slug>/status.json (a captured task) on main. */
  function commitTask(slug) {
    mkdirSync(join(root, "tasks", slug), { recursive: true });
    const init = spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.mjs"), "status", slug, "--init"], { cwd: root, encoding: "utf8", env });
    assert.equal(init.status, 0, init.stderr + init.stdout);
    git("add", "tasks");
    git("commit", "-q", "-m", "task");
  }
  const statusIn = (path, slug) => JSON.parse(readFileSync(join(path, "tasks", slug, "status.json"), "utf8"));

  for (const location of ["repo", "home", "custom"]) {
    test(`${location}: the worktree's status.json gets binding.branch`, () => {
      install(location, { base: location === "custom" ? join(scratch, "custom") : undefined });
      git("config", "user.name", "Test User");
      commitTask("bound-task");
      const result = script("bound-task");
      assert.equal(result.status, 0, result.stderr + result.stdout);
      const path = {
        repo: join(root, ".claude/worktrees/bound-task"),
        home: join(home, ".agentic-toolkit/workspaces/project/bound-task"),
        custom: join(scratch, "custom/project/bound-task"),
      }[location];
      assert.deepEqual(statusIn(path, "bound-task").binding, { branch: "bound-task", repositories: [] });
      assert.match(result.stdout, /binding\s+no repository yet, branch bound-task/);
      assert.deepEqual(statusIn(root, "bound-task").binding, { branch: "bound-task", repositories: [] }, "the main checkout's copy is bound too");
      const check = spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.mjs"), "check", "bound-task"], { cwd: root, encoding: "utf8", env });
      assert.equal(check.status, 0, check.stderr + check.stdout);
      assert.match(check.stdout, /✓ worktree/);
      rmSync(path, { recursive: true, force: true });
      const missing = spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.mjs"), "check", "bound-task"], { cwd: root, encoding: "utf8", env });
      assert.equal(missing.status, 2, "a missing worktree blocks from the main checkout: " + missing.stdout);
    });
  }

  test("without status.json the task directory is created and the next step is named", () => {
    install("repo");
    const result = script("plain-task");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /binding not recorded: tasks\/plain-task\/status\.json does not exist in the new worktree; create it with: node \.agentic-toolkit\/bin\/task\.mjs status plain-task --init/);
    assert.equal(existsSync(join(root, ".claude/worktrees/plain-task/tasks/plain-task/status.json")), false);
  });

  test("--dry-run names the binding it would write, or the missing status.json", () => {
    install("repo");
    git("config", "user.name", "Test User");
    commitTask("dry-bound");
    const bound = script("dry-bound", "--dry-run");
    assert.equal(bound.status, 0, bound.stderr + bound.stdout);
    assert.match(bound.stdout, /^binding: tasks\/dry-bound\/status\.json gets binding\.branch dry-bound in the new worktree and, when present, in the main checkout$/m);
    const unbound = script("dry-unbound", "--dry-run");
    assert.match(unbound.stdout, /^binding: not recorded, tasks\/dry-unbound\/status\.json is not on HEAD; create it with:/m);
    assert.equal(statusIn(root, "dry-bound").binding.branch, null);
  });
});

describe("bootstrap", () => {
  test("copies only missing configured files and runs confirmed commands in the worktree", () => {
    install("home", { copy: [".env", "config/local.json", "tracked.txt", "absent.txt"], commands: [MARKER_COMMAND] });
    writeFileSync(join(root, ".env"), "SECRET=1\n");
    mkdirSync(join(root, "config"));
    writeFileSync(join(root, "config/local.json"), "{}\n");
    writeFileSync(join(root, "tracked.txt"), "modified in main\n");
    const result = script("boot");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const path = join(home, ".agentic-toolkit/workspaces/project/boot");
    assert.equal(readFileSync(join(path, ".env"), "utf8"), "SECRET=1\n");
    assert.equal(readFileSync(join(path, "config/local.json"), "utf8"), "{}\n");
    assert.equal(readFileSync(join(path, "tracked.txt"), "utf8"), "committed\n", "existing file is not overwritten");
    assert.match(result.stdout, /skipped copy \(exists in worktree\): tracked\.txt/);
    assert.match(result.stdout, /skipped copy \(no regular file in repository\): absent\.txt/);
    assert.equal(realpathSync(readFileSync(join(path, "bootstrapped.txt"), "utf8")), path, "command ran in the worktree");
    assert.equal(existsSync(join(root, "bootstrapped.txt")), false);
  });

  test("a failing command stops the remaining commands and exits nonzero", () => {
    install("home", { commands: ["node -e \"process.exit(3)\"", MARKER_COMMAND] });
    const result = script("failing");
    assert.equal(result.status, 1);
    assert.match(result.stdout, /command failed \(exit 3\)/);
    assert.equal(existsSync(join(home, ".agentic-toolkit/workspaces/project/failing/bootstrapped.txt")), false);
  });

  test("--dry-run reports the intended actions and changes nothing", () => {
    install("repo", { copy: [".env"], commands: [MARKER_COMMAND] });
    writeFileSync(join(root, ".env"), "SECRET=1\n");
    const before = git("for-each-ref");
    const result = script("preview", "--dry-run");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^worktree: .*\/\.claude\/worktrees\/preview$/m);
    assert.match(result.stdout, /^branch: create preview from HEAD \([0-9a-f]{40}\)$/m);
    assert.match(result.stdout, /^copy when missing: \.env$/m);
    assert.match(result.stdout, /^run in worktree: node -e/m);
    assert.match(result.stdout, /Dry run; nothing changed\./);
    assert.equal(existsSync(join(root, ".claude/worktrees/preview")), false);
    assert.equal(git("for-each-ref"), before);
    assert.equal(worktreeCount(), 1);
    assert.deepEqual(readdirSync(join(root, ".claude/worktrees")), [".gitignore"]);
  });
});

describe("--list-stale", () => {
  test("lists only linked worktrees whose branch is merged and removes nothing", () => {
    install("home");
    assert.equal(script("merged-task").status, 0);
    assert.equal(script("open-task").status, 0);
    const base = join(home, ".agentic-toolkit/workspaces/project");
    for (const [slug, file] of [["merged-task", "merged.txt"], ["open-task", "open.txt"]]) {
      writeFileSync(join(base, slug, file), "x\n");
      spawnSync("git", ["-C", join(base, slug), "add", file], { env });
      assert.equal(spawnSync("git", ["-C", join(base, slug), "commit", "-q", "-m", slug], { env }).status, 0);
    }
    git("merge", "-q", "--ff-only", "merged-task");
    const result = script("--list-stale");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, new RegExp(`^git worktree remove "${join(base, "merged-task")}" {3}# branch merged-task merged into main; no commits beyond main: fast-forward merged, or a task that has not started$`, "m"));
    assert.doesNotMatch(result.stdout, /open-task/);
    assert.match(result.stdout, /1 stale worktree\(s\) listed; nothing was removed\./);
    assert.equal(worktreeCount(), 3, "nothing removed");
  });

  test("reports when nothing is stale and rejects a slug", () => {
    install("home");
    assert.match(script("--list-stale").stdout, /No stale worktrees: no linked worktree branch is merged into main\./);
    const misuse = script("x", "--list-stale");
    assert.equal(misuse.status, 2);
    assert.match(misuse.stderr, /^usage: worktree\.mjs/);
  });

  test("a new task branch without own commits is marked as possibly not started", () => {
    install("home");
    assert.equal(script("fresh").status, 0);
    assert.match(script("--list-stale").stdout, /# branch fresh merged into main; no commits beyond main: fast-forward merged, or a task that has not started/);
  });
});

describe("workspace location", () => {
  let remotes;
  let workspace;
  let target;

  /** A workspace with the own repository in repos/ and two reference remotes. */
  function installWorkspace() {
    remotes = { product: makeRemote(scratch, "product-a", env), x: makeRemote(scratch, "producer-x", env), y: makeRemote(scratch, "producer-y", env) };
    workspace = join(scratch, "team");
    target = join(workspace, "repos", "product-a");
    mkdirSync(join(workspace, "repos"), { recursive: true });
    fixtureGit(scratch, ["clone", "-q", remotes.product.bare, target], env);
    const result = spawnSync(process.execPath, [
      BIN, target, "--operation", "setup", "--host", "claude-code", "--worktree-location", "workspace", "--primary-role", "own",
      "--workspace-repo", `producer-x=${remotes.x.bare}`, "--workspace-repo", `producer-y=${pathToFileURL(remotes.y.bare).href}`,
      "--non-interactive", "--authorize",
    ], { encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    fixtureGit(target, ["add", "-A"], env);
    fixtureGit(target, ["commit", "-q", "-m", "install"], env);
  }

  const start = (...args) => spawnSync(process.execPath, [join(target, ".agentic-toolkit/bin/worktree.mjs"), ...args], { cwd: target, encoding: "utf8", env });
  const headOf = (path) => fixtureGit(path, ["rev-parse", "HEAD"], env);
  const lockOf = (slug) => JSON.parse(readFileSync(join(workspace, "worktrees/product-a", slug, "tasks", slug, "refs.lock"), "utf8"));

  test("syncs, creates the worktree in the workspace and pins the references", () => {
    installWorkspace();
    const preview = start("task-one", "--from", "main", "--dry-run");
    assert.equal(preview.status, 0, preview.stderr + preview.stdout);
    assert.match(preview.stdout, /^before creation: sync workspace .*team \(clone missing, fast-forward existing\)$/m);
    assert.match(preview.stdout, /^after creation: pin reference commits in tasks\/task-one\/refs\.lock \(kept when present\)$/m);
    assert.equal(existsSync(join(workspace, "worktrees/product-a/task-one")), false);

    const newer = pushCommit(remotes.x, "new.txt", "new\n", env);
    const result = start("task-one", "--from", "main");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const path = join(workspace, "worktrees/product-a/task-one");
    assert.ok(result.stdout.indexOf("fast-forwarded: producer-x") < result.stdout.indexOf("created worktree:"), "sync before creation");
    assert.match(result.stdout, /^wrote tasks\/task-one\/refs\.lock: 2 reference commit\(s\) pinned$/m);
    assert.equal(fixtureGit(path, ["branch", "--show-current"], env), "task-one");
    const lock = lockOf("task-one");
    assert.deepEqual(lock.repositories, { "producer-x": newer, "producer-y": headOf(remotes.y.seed) });
    assert.deepEqual(lock.paths, { "producer-x": "../../../refs/producer-x", "producer-y": "../../../refs/producer-y" });
    assert.ok(existsSync(join(path, lock.paths["producer-x"], "new.txt")), "the lock path resolves from the worktree root");
    assert.equal(fixtureGit(target, ["branch", "--show-current"], env), "main", "main checkout stays on main");
    assert.equal(fixtureGit(target, ["status", "--porcelain"], env), "", "main checkout stays clean");

    // A second task after a new reference commit pins the new commit; the first lock stays.
    const latest = pushCommit(remotes.x, "later.txt", "later\n", env);
    assert.equal(start("task-two", "--from", "main").status, 0);
    assert.equal(lockOf("task-two").repositories["producer-x"], latest);
    assert.equal(lockOf("task-one").repositories["producer-x"], newer);

    // workspace.mjs status works from inside the task worktree
    const status = spawnSync(process.execPath, [join(path, ".agentic-toolkit/bin/workspace.mjs"), "status"], { cwd: path, encoding: "utf8", env });
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, new RegExp(`^reference producer-x: ${join(workspace, "refs/producer-x")} on main at ${latest}`, "m"));
  });

  test("a new task starts from the fast-forwarded own branch", () => {
    installWorkspace();
    fixtureGit(target, ["push", "-q", "origin", "main"], env);
    fixtureGit(remotes.product.seed, ["pull", "-q", "--ff-only", "origin", "main"], env);
    const upstream = pushCommit(remotes.product, "upstream.txt", "x\n", env);
    const result = start("from-upstream", "--from", "main");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^fast-forwarded: product-a \(own\)/m);
    assert.equal(fixtureGit(target, ["rev-parse", "from-upstream"], env), upstream);
  });

  test("a sync failure creates no branch and no worktree", () => {
    installWorkspace();
    writeFileSync(join(workspace, "refs/producer-y/dirty.txt"), "x\n");
    const result = start("blocked", "--from", "main");
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.match(result.stdout, /sync stopped for producer-y \(reference\): has local changes/);
    assert.match(result.stdout, /Workspace sync failed; no branch or worktree was created\./);
    assert.equal(existsSync(join(workspace, "worktrees/product-a/blocked")), false);
    assert.equal(spawnSync("git", ["-C", target, "show-ref", "--verify", "--quiet", "refs/heads/blocked"]).status, 1);
  });

  test("--no-sync skips sync and lock", () => {
    installWorkspace();
    writeFileSync(join(workspace, "refs/producer-y/dirty.txt"), "x\n");
    const before = headOf(join(workspace, "refs/producer-x"));
    pushCommit(remotes.x, "new.txt", "new\n", env);
    const result = start("offline", "--no-sync");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /workspace sync and refs\.lock: skipped \(--no-sync\)/);
    assert.equal(headOf(join(workspace, "refs/producer-x")), before);
    assert.ok(existsSync(join(workspace, "worktrees/product-a/offline/tasks/offline")));
    assert.equal(existsSync(join(workspace, "worktrees/product-a/offline/tasks/offline/refs.lock")), false);
  });

  test("an existing branch with a committed lock keeps it", () => {
    installWorkspace();
    assert.equal(start("kept", "--from", "main").status, 0);
    const path = join(workspace, "worktrees/product-a/kept");
    fixtureGit(path, ["add", "tasks"], env);
    fixtureGit(path, ["commit", "-q", "-m", "lock"], env);
    const pinned = lockOf("kept");
    fixtureGit(target, ["worktree", "remove", path], env);
    pushCommit(remotes.x, "new.txt", "new\n", env);
    const again = start("kept");
    assert.equal(again.status, 0, again.stderr + again.stdout);
    assert.match(again.stdout, /refs\.lock exists, unchanged: tasks\/kept\/refs\.lock/);
    assert.deepEqual(lockOf("kept"), pinned);
  });
});

// Documentation workspace (documentation-repo-team-setup-config, Phase 5): code
// worktrees per own repository, bound to the task on one branch; the documentation
// repository stays on main and never gets a task worktree.
describe("documentation workspace (--repo)", () => {
  let workspace;
  let docs;
  let remotes;

  /** The founder's setup: Documentation Repo, two own repositories and a reference. */
  function installDocumentation() {
    remotes = {
      docs: makeRemote(scratch, "team-docs", env),
      product: makeRemote(scratch, "product-a", env),
      service: makeRemote(scratch, "service-b", env),
      x: makeRemote(scratch, "producer-x", env),
    };
    workspace = join(scratch, "team");
    const url = (remote) => pathToFileURL(remote.bare).href;
    const result = spawnSync(process.execPath, [
      BIN, workspace, "--host", "claude-code",
      "--primary-repo", url(remotes.docs), "--primary-role", "documentation",
      "--workspace-repo", `product-a=${url(remotes.product)}:own`,
      "--workspace-repo", `service-b=${url(remotes.service)}:own`,
      "--workspace-repo", `producer-x=${url(remotes.x)}:reference`,
      "--non-interactive", "--authorize",
    ], { encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    docs = join(workspace, "repos", "team-docs");
    fixtureGit(docs, ["config", "user.name", "Test User"], env);
    fixtureGit(docs, ["add", "-A"], env);
    fixtureGit(docs, ["commit", "-q", "-m", "install"], env);
  }

  const run = (...args) => spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/worktree.mjs"), ...args], { cwd: docs, encoding: "utf8", env });
  const task = (...args) => spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/task.mjs"), ...args], { cwd: docs, encoding: "utf8", env });
  const status = (slug) => JSON.parse(readFileSync(join(docs, "tasks", slug, "status.json"), "utf8"));
  const worktree = (repository, slug) => join(workspace, "worktrees", repository, slug);
  const branchOf = (path) => fixtureGit(path, ["branch", "--show-current"], env);

  /** A captured task in the documentation repository. */
  function createTask(slug) {
    mkdirSync(join(docs, "tasks", slug), { recursive: true });
    const result = task("status", slug, "--init");
    assert.equal(result.status, 0, result.stderr);
  }

  test("two code repositories get worktrees on one branch, bound in one status.json (AC: Phase 5)", () => {
    installDocumentation();
    createTask("order-export");
    const preview = run("order-export", "--repo", "product-a", "--dry-run");
    assert.equal(preview.status, 0, preview.stderr + preview.stdout);
    assert.match(preview.stdout, new RegExp(`^repository: ${join(workspace, "repos", "product-a")}$`, "m"));
    assert.match(preview.stdout, /^binding: tasks\/order-export\/status\.json binds product-a on branch order-export$/m);
    assert.match(preview.stdout, /^task directory: none in the code worktree; task artifacts stay in the documentation repository's tasks\/order-export\/$/m);
    assert.equal(existsSync(worktree("product-a", "order-export")), false);
    assert.deepEqual(status("order-export").binding, { branch: null, repositories: [] }, "a dry run binds nothing");

    for (const repository of ["product-a", "service-b"]) {
      const result = run("order-export", "--repo", repository);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, new RegExp(`^created worktree: ${worktree(repository, "order-export")} on branch order-export$`, "m"));
      assert.match(result.stdout, /^updated: tasks\/order-export\/status\.json$/m);
      const path = worktree(repository, "order-export");
      assert.equal(branchOf(path), "order-export");
      assert.equal(existsSync(join(path, "tasks")), false, `${repository}: no tasks/ in the code worktree`);
      assert.equal(existsSync(join(path, ".agentic-toolkit")), false, `${repository}: no toolkit files`);
      assert.equal(branchOf(join(workspace, "repos", repository)), "main", `${repository}: main checkout stays on main`);
    }
    const bound = status("order-export");
    assert.deepEqual(bound.binding, { branch: "order-export", repositories: ["product-a", "service-b"] });
    assert.deepEqual(bound.history.slice(1).map((entry) => entry.change), [
      "bound product-a on branch order-export", "bound service-b on branch order-export",
    ]);
    assert.equal(branchOf(docs), "main", "the documentation repository stays on main");
    assert.equal(fixtureGit(docs, ["worktree", "list", "--porcelain"], env).split("\n").filter((line) => line.startsWith("worktree ")).length, 1,
      "the documentation repository has no task worktree");
    assert.equal(existsSync(worktree("team-docs", "order-export")), false);

    // refs.lock stays with the task artifacts; its paths are relative to the documentation repository.
    const lock = JSON.parse(readFileSync(join(docs, "tasks/order-export/refs.lock"), "utf8"));
    assert.deepEqual(Object.keys(lock.repositories), ["producer-x"]);
    assert.equal(lock.paths["producer-x"], "../../refs/producer-x");
    assert.match(readFileSync(join(workspace, "INDEX.md"), "utf8"), /A code worktree has no `tasks\/`/);
  });

  test("without --repo, or with a repository that is no own one, nothing is created", () => {
    installDocumentation();
    createTask("refused");
    const before = readFileSync(join(docs, "tasks/refused/status.json"));
    const cases = [
      [[], /team-docs is the documentation repository and works on main; pass --repo <name> for a code repository \(own repositories: product-a, service-b\)/],
      [["--repo", "team-docs"], /--repo team-docs: the documentation repository works on main and gets no task worktree/],
      [["--repo", "producer-x"], /--repo producer-x: a reference repository gets no task worktree/],
      [["--repo", "unknown"], /--repo unknown: not listed in \.agentic-toolkit\/workspace\.json/],
    ];
    for (const [args, pattern] of cases) {
      const result = run("refused", ...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, pattern, args.join(" "));
      assert.doesNotMatch(result.stderr, /usage:/);
    }
    assert.ok(readFileSync(join(docs, "tasks/refused/status.json")).equals(before));
    assert.equal(existsSync(join(workspace, "worktrees", "team-docs")), false);

    const untracked = run("no-such-task", "--repo", "product-a");
    assert.equal(untracked.status, 2);
    assert.match(untracked.stderr, /task directory not found: tasks\/no-such-task\//);
    assert.equal(existsSync(worktree("product-a", "no-such-task")), false);
    assert.equal(spawnSync("git", ["-C", join(workspace, "repos/product-a"), "show-ref", "--verify", "--quiet", "refs/heads/no-such-task"]).status, 1);
  });

  test("the branch prefix and the per-repository bootstrap apply; a rebound task moves later repositories", () => {
    installDocumentation();
    const project = join(docs, ".agentic-toolkit/project.json");
    writeFileSync(project, `${JSON.stringify({ ...JSON.parse(readFileSync(project, "utf8")), branch_prefix: "feature/" }, null, 2)}\n`);
    mkdirSync(join(docs, ".agentic-toolkit/worktree-repos"));
    writeFileSync(join(docs, ".agentic-toolkit/worktree-repos/product-a.json"), `${JSON.stringify({ copy: [".env"], commands: [MARKER_COMMAND] }, null, 2)}\n`);
    // A real .env is Git-ignored; an untracked one would stop the workspace sync as a local change.
    writeFileSync(join(workspace, "repos/product-a/.git/info/exclude"), ".env\n");
    writeFileSync(join(workspace, "repos/product-a/.env"), "SECRET=1\n");
    createTask("prefixed");
    const result = run("prefixed", "--repo", "product-a");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const path = worktree("product-a", "prefixed");
    assert.equal(branchOf(path), "feature/prefixed");
    assert.equal(readFileSync(join(path, ".env"), "utf8"), "SECRET=1\n", "copied from the code repository's main checkout");
    assert.equal(realpathSync(readFileSync(join(path, "bootstrapped.txt"), "utf8")), path, "command ran in the code worktree");
    assert.deepEqual(status("prefixed").binding, { branch: "feature/prefixed", repositories: ["product-a"] });

    // service-b has no bootstrap file: nothing copied, nothing run.
    const rebind = task("bind", "prefixed", "product-a", "--branch", "moved", "--rebind");
    assert.equal(rebind.status, 0, rebind.stderr);
    const second = run("prefixed", "--repo", "service-b");
    assert.equal(second.status, 0, second.stderr + second.stdout);
    assert.equal(branchOf(worktree("service-b", "prefixed")), "moved", "a later repository uses the bound branch");
    assert.equal(existsSync(join(worktree("service-b", "prefixed"), "bootstrapped.txt")), false);
    assert.deepEqual(status("prefixed").binding, { branch: "moved", repositories: ["product-a", "service-b"] });
  });
});
