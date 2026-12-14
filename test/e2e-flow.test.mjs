// End-to-end setup flow after stage 1 (PRD R7, R8, R10, R11, R14, R15, R18):
// bootstrap detection on the real checkout, first-commit offer, further repositories,
// next steps (AC-09, AC-10, AC-11, AC-15 further repository, AC-16).
// Remotes are local bare repositories reached through file:// URLs; no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseCliArgs, run } from "../bin/agentic-toolkit.mjs";
import { CancelledError } from "../lib/ui/index.mjs";
import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));
const AUTHORIZED = ["--non-interactive", "--authorize"];

let scratch;
let env;
let target;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-e2e-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  target = join(scratch, "team");
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function setup(args, input = "", path = target) {
  return spawnSync(process.execPath, [BIN, path, "--host", "claude-code", ...args], { input, encoding: "utf8", env });
}

const primary = (name = "app") => join(target, "repos", name);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const commitCount = (path) => Number(git(path, ["rev-list", "--count", "HEAD"], env));
const hasHead = (path) => spawnSync("git", ["-C", path, "rev-parse", "--verify", "--quiet", "HEAD"], { env }).status === 0;

describe("first commit (R11)", () => {
  test("a repository created by setup gets exactly one commit with the toolkit files; worktree.mjs works (AC-10)", () => {
    const result = setup(["--mode", "workspace", "--primary-name", "app", "--primary-role", "own", "--initial-commit", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /First commit/);
    assert.match(result.stdout, /git commit -m "Add agentic-toolkit setup for claude-code"/);
    assert.match(result.stdout, /^First commit created: [0-9a-f]{40}$/m);
    assert.equal(commitCount(primary()), 1);
    const files = git(primary(), ["ls-files"], env).split("\n");
    for (const path of [".claude/skills/create-task/SKILL.md", ".agentic-toolkit/managed.json", ".agentic-toolkit/workspace.json",
      ".agentic-toolkit/bin/worktree.mjs", ".gitignore"]) {
      assert.ok(files.includes(path), `committed: ${path}`);
    }
    assert.ok(!files.includes(".agentic-toolkit/local.json"), "personal settings stay uncommitted");
    assert.equal(git(primary(), ["status", "--porcelain"], env), "");
    assert.match(result.stdout, /^new repository: app \(own\) \(this repository\) has no commits yet|^no remote yet: app \(own\) \(this repository\) has no origin remote/m);
    assert.doesNotMatch(result.stdout, /not fast-forwarded/);
    assert.match(result.stdout, /First save \(commit\) created: [0-9a-f]{12} "Add agentic-toolkit setup for claude-code"/);

    const worktree = spawnSync(process.execPath, [join(primary(), ".agentic-toolkit/bin/worktree.mjs"), "task-one"], { cwd: primary(), encoding: "utf8", env });
    assert.equal(worktree.status, 0, worktree.stderr + worktree.stdout);
    assert.ok(existsSync(join(target, "worktrees", "app", "task-one", ".claude/skills/create-task/SKILL.md")));
  });

  test("interactive: the commit message is shown and needs its own approval", () => {
    // host, URL blank, name, structure approval, no further repository, no details, apply, commit
    // (no bootstrap question: nothing detected)
    const input = "claude-code\n\napp\ny\n\nn\ny\ny\n";
    const result = spawnSync(process.execPath, [BIN, target, "--mode", "workspace", "--primary-role", "own"], { input, encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.ok(result.stdout.indexOf("Write these toolkit files now?") < result.stdout.indexOf("Create this first commit? [y/N]"));
    assert.equal(commitCount(primary()), 1);
  });

  test("without approval no commit is created and the commit hint is printed", () => {
    const result = setup(["--mode", "workspace", "--primary-name", "app", "--primary-role", "own", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /First commit not created \(pass --initial-commit to approve it\)\./);
    assert.equal(hasHead(primary()), false);
    assert.match(result.stdout, /Review the new toolkit files and save them with Git: git -C .*repos\/app status/);
    assert.match(result.stdout, /has no commits yet; nothing to fast-forward/);
  });

  test("single mode offers the first commit as well and keeps other files out of it", () => {
    mkdirSync(target);
    writeFileSync(join(target, "notes.txt"), "keep me\n");
    const result = setup(["--mode", "single", "--initial-commit", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(commitCount(target), 1);
    assert.equal(git(target, ["status", "--porcelain"], env), "?? notes.txt");
  });

  test("a cloned repository is never committed; the hint is printed (AC-10)", () => {
    const remote = makeRemote(scratch, "app", env);
    const result = setup(["--primary-repo", pathToFileURL(remote.bare).href, "--primary-role", "own", "--initial-commit", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.doesNotMatch(result.stdout, /First commit/);
    assert.equal(commitCount(primary()), 1, "only the remote's commit");
    assert.match(result.stdout, /Review the new toolkit files and save them with Git/);
  });

  test("Ctrl+C at the commit question names the written toolkit files (R18)", async () => {
    const asked = [];
    const ui = {
      out: () => {},
      box: () => {},
      diff: (text) => text,
      spinner: () => ({ stop() {} }),
      step: () => {},
      close: () => {},
      input: async () => "",
      editList: async () => [],
      select: async ({ fallback, initial }) => fallback ?? initial,
      confirm: async ({ message }) => {
        asked.push(message);
        throw new CancelledError("cancelled (Ctrl+C)");
      },
    };
    const args = parseCliArgs([target, "--host", "claude-code", "--mode", "workspace", "--primary-name", "app", "--authorize"]);
    await assert.rejects(run(args, { ui }), (error) => {
      assert.ok(error instanceof CancelledError);
      assert.ok(error.done.some((item) => item.startsWith("create folder")));
      assert.ok(error.done.includes(`toolkit files written to ${primary()} (not committed)`));
      return true;
    });
    assert.deepEqual(asked, ["Create this first commit?"]);
    assert.ok(existsSync(join(primary(), ".agentic-toolkit/managed.json")));
  });
});

describe("bootstrap, further repositories and next steps", () => {
  test("bootstrap detection reads the cloned Primary Repository (AC-09)", () => {
    const remote = makeRemote(scratch, "app", env);
    writeFileSync(join(remote.seed, "package-lock.json"), "{}\n");
    git(remote.seed, ["add", "-A"], env);
    git(remote.seed, ["commit", "-q", "-m", "lockfile"], env);
    git(remote.seed, ["push", "-q", "origin", "main"], env);
    // name (Enter: derived), branch (Enter: remote default), stage 1, no further
    // repository, store the detected bootstrap steps, no details, apply
    const input = "\n\ny\n\ny\nn\ny\n";
    const result = setup(["--primary-repo", pathToFileURL(remote.bare).href, "--primary-role", "own"], input);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /Primary Repository name \[app\]/);
    assert.match(result.stdout, /Primary Repository branch \[main\]/);
    assert.ok(result.stdout.indexOf("done: download") < result.stdout.indexOf("Worktree bootstrap proposal"));
    assert.match(result.stdout, /Worktree bootstrap proposal \(detected in the repository\):[\s\S]*npm ci/);
    assert.deepEqual(readJson(join(primary(), ".agentic-toolkit/worktree.json")).commands, ["npm ci"]);
  });

  test("the primary clone uses the remote default branch from git ls-remote (AC-04)", () => {
    const remote = makeRemote(scratch, "app", env);
    git(remote.seed, ["push", "-q", "origin", "main:trunk"], env);
    git(remote.bare, ["symbolic-ref", "HEAD", "refs/heads/trunk"], env);
    const result = setup(["--primary-repo", pathToFileURL(remote.bare).href, "--primary-role", "own", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /default branch of .*app\.git: trunk/);
    assert.ok(result.stdout.includes(`| download ${pathToFileURL(remote.bare).href} into ${primary()} (branch trunk)`));
    assert.equal(git(primary(), ["branch", "--show-current"], env), "trunk");
    assert.equal(readJson(join(primary(), ".agentic-toolkit/workspace.json")).repositories[0].branch, "trunk");
  });

  test("--primary-repo URL#BRANCH clones that branch without asking the remote", () => {
    const remote = makeRemote(scratch, "app", env);
    git(remote.seed, ["push", "-q", "origin", "main:release"], env);
    const result = setup(["--primary-repo", `${pathToFileURL(remote.bare).href}#release`, "--primary-role", "own", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.doesNotMatch(result.stdout, /querying the default branch/);
    assert.equal(git(primary(), ["branch", "--show-current"], env), "release");
  });

  test("further repositories are cloned without toolkit files (AC-11) and next steps follow (AC-16)", () => {
    const ref = makeRemote(scratch, "lib-x", env);
    const result = setup([
      "--mode", "workspace", "--primary-name", "app", "--primary-role", "own", "--workspace-repo", `lib-x=${pathToFileURL(ref.bare).href}`, ...AUTHORIZED,
    ]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const clone = join(target, "refs", "lib-x");
    assert.equal(git(clone, ["rev-parse", "HEAD"], env), git(ref.seed, ["rev-parse", "HEAD"], env));
    for (const path of [".agentic-toolkit", ".claude", ".gitignore"]) assert.equal(existsSync(join(clone, path)), false, path);
    assert.equal(git(clone, ["status", "--porcelain"], env), "");
    const next = result.stdout.slice(result.stdout.indexOf("What to do next:"));
    assert.ok(next.includes(`Open your repository folder: ${primary()} (workspace map: ${target}/INDEX.md)`));
    assert.match(next, /Open your AI tool: cd .*repos\/app && claude/);
    assert.match(next, /Start with \/create-task/);
    assert.match(next, /record it for your teammates: rerun setup with --workspace-repo app=<URL>:own/);
  });

  test("an unreachable further repository is reported; setup completes and exits non-zero (AC-15)", () => {
    const missing = pathToFileURL(join(scratch, "remotes", "gone.git")).href;
    const result = setup(["--mode", "workspace", "--primary-name", "app", "--primary-role", "own", "--workspace-repo", `gone=${missing}`, ...AUTHORIZED]);
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.match(result.stdout, /Setup complete for /);
    assert.match(result.stdout, /sync stopped for gone \(reference\): git clone failed/);
    assert.match(result.stdout, /What to do next:[\s\S]*Try again for the repositories that could not be downloaded or updated/);
    assert.ok(existsSync(join(primary(), ".agentic-toolkit/workspace.json")));
  });

  test("interactive repository loop: URL only, unreachable URL proposes main, name and role editable (AC-05)", () => {
    const ref = makeRemote(scratch, "lib-x", env);
    const missing = pathToFileURL(join(scratch, "remotes", "gone.git")).href;
    // host, URL blank, name, stage 1; repository 1: URL, accept; repository 2:
    // unreachable URL, change name (taken "lib-x" asked again, then "gone-2"),
    // change role to own, accept; blank URL; bootstrap none; apply declined
    const input = ["claude-code", "", "app", "y", pathToFileURL(ref.bare).href, "",
      missing, "n", "lib-x", "gone-2", "r", "own", "a", "", "n", "n", ""].join("\n");
    const result = spawnSync(process.execPath, [BIN, target, "--mode", "workspace", "--primary-role", "own"], { input, encoding: "utf8", env });
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stdout, /proposed: lib-x \(reference, main\) file:/);
    assert.match(result.stdout, /git ls-remote failed for .*gone\.git; proposing main/);
    assert.match(result.stdout, /proposed: gone \(reference, main\) file:/);
    assert.match(result.stdout, /The name lib-x is already listed; choose another\./);
    assert.match(result.stdout, /proposed: gone-2 \(own, main\) file:/);
    assert.match(result.stdout, /clone: lib-x \(reference, main\)/);
    assert.match(result.stdout, /clone: gone-2 \(own, main\)/);
    assert.match(result.stdout, /Cancelled; no toolkit files written\./);
  });
});
