// Stage 1 (structure) of setup: modes, Primary Repository, approval, clone failure
// (PRD R1-R6, R10, R14; AC-01-AC-03, AC-06-AC-08, AC-15 primary part).
// Remotes are local bare repositories reached through file:// URLs; no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describeStep, executeStructure, planStructure } from "../lib/structure-plan.mjs";
import { deriveName } from "../lib/workspace-config.mjs";
import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));

let scratch;
let env;
let target;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-structure-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  target = join(scratch, "team");
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function setup(args, input = "") {
  return spawnSync(process.execPath, [BIN, target, "--host", "claude-code", ...args], { input, encoding: "utf8", env });
}

const AUTHORIZED = ["--non-interactive", "--authorize"];
const primary = (name = "product-a") => join(target, "repos", name);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

describe("workspace mode", () => {
  test("a missing target gets folders and git init in repos/<name>, never at the root (AC-01)", () => {
    const result = setup(["--mode", "workspace", "--primary-name", "product-a", "--primary-role", "own", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^Target: .*team \(does not exist yet; it is created after your approval\)$/m);
    for (const line of [
      `create folder ${target}`,
      `create folder ${join(target, "repos")}`,
      `create folder ${join(target, "refs")}`,
      `create folder ${join(target, "worktrees")}`,
      `create a new Git repository in ${primary()} (branch main)`,
    ]) {
      assert.ok(result.stdout.includes(`| ${line}`), `stage 1 preview shows: ${line}`);
    }
    assert.ok(result.stdout.indexOf("Folders and repositories to create") < result.stdout.indexOf("done: create folder"), "preview before execution");
    assert.equal(existsSync(join(target, ".git")), false, "no repository at the Workspace Root");
    assert.equal(git(primary(), ["symbolic-ref", "HEAD"], env), "refs/heads/main");
    assert.ok(existsSync(join(primary(), ".claude/skills/create-task/SKILL.md")), "toolkit files in the Primary Repository");
    assert.deepEqual(readdirSync(target).sort(), ["INDEX.md", "refs", "repos", "worktrees"]);
    assert.deepEqual(readJson(join(primary(), ".agentic-toolkit/local.json")), {
      host: "claude-code", worktree_location: "workspace", worktree_base: null, workspace_root: target,
    });
    assert.deepEqual(readJson(join(primary(), ".agentic-toolkit/workspace.json")).repositories, [
      { name: "product-a", url: primary(), branch: "main", role: "own" },
    ]);
  });

  test("interactive: a new repository without a name is asked again (AC-03)", () => {
    // host, mode, URL blank (new repository), role (Enter: documentation), name blank
    // (asked again), name, stage 1 approval; stage 2: no further repository, apply (no
    // bootstrap question: nothing detected); first commit declined
    const input = "claude-code\nworkspace\n\n\n\nproduct-a\ny\n\nn\ny\nn\n";
    const result = spawnSync(process.execPath, [BIN, target], { input, encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /How do you want to set up\? \(choices: workspace, single; blank cancels\): /);
    assert.match(result.stdout, /URL of your team's Documentation Repo \(blank creates a new repository with git init\): /);
    assert.ok(result.stdout.indexOf("Is this repository the Documentation Repo? [Y/n] ") > result.stdout.indexOf("URL of your team's"));
    assert.ok(result.stdout.indexOf("Is this repository the Documentation Repo? [Y/n] ") < result.stdout.indexOf("Create these folders and repositories?"), "the role comes before the structure box");
    assert.ok(result.stdout.indexOf("Your team workspace") < result.stdout.indexOf("URL of your team's"), "the introduction comes first");
    assert.match(readFileSync(join(primary(), ".agentic-toolkit/workspace.json"), "utf8"), /"role": "documentation"/, "Enter gives documentation");
    assert.equal(result.stdout.match(/Primary Repository name \(required\): /g)?.length, 2);
    assert.match(result.stdout, /A name is required for the Primary Repository\./);
    assert.match(result.stdout, /Create these folders and repositories\? \[y\/N\] /);
    assert.doesNotMatch(result.stdout, /worktree location|workspace root \[/, "workspace mode fixes the location and root");
    assert.equal(git(primary(), ["symbolic-ref", "HEAD"], env), "refs/heads/main");
  });

  test("non-interactive: a missing name stops with a missing-value error (AC-03)", () => {
    const result = setup(["--mode", "workspace", ...AUTHORIZED]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /missing required value: Primary Repository name/);
    assert.equal(existsSync(target), false);
  });

  test("cancelling at stage 1 leaves the file system unchanged (AC-02)", () => {
    const declined = spawnSync(process.execPath, [BIN, target], { input: "claude-code\nworkspace\n\n\nproduct-a\nn\n", encoding: "utf8", env });
    assert.equal(declined.status, 2, declined.stderr + declined.stdout);
    assert.match(declined.stdout, /Cancelled; nothing created\./);
    assert.equal(existsSync(target), false);
    const unapproved = setup(["--mode", "workspace", "--primary-name", "product-a", "--non-interactive"]);
    assert.equal(unapproved.status, 2);
    assert.match(unapproved.stdout, /Creating folders and repositories requires approval: rerun with --authorize\. Nothing created\./);
    assert.equal(existsSync(target), false);
  });

  test("a URL is cloned to repos/<derived-name>/ on the remote default branch", () => {
    const remote = makeRemote(scratch, "product-a", env);
    const url = pathToFileURL(remote.bare).href;
    const result = setup(["--primary-repo", url, "--primary-role", "own", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.ok(result.stdout.includes(`| download ${url} into ${primary()} (branch main)`));
    assert.equal(git(primary(), ["rev-parse", "HEAD"], env), git(remote.seed, ["rev-parse", "HEAD"], env));
    assert.equal(git(primary(), ["branch", "--show-current"], env), "main");
    assert.deepEqual(readJson(join(primary(), ".agentic-toolkit/workspace.json")).repositories, [
      { name: "product-a", url, branch: "main", role: "own" },
    ]);
  });

  test("an unreachable Primary Repository stops stage 1, writes no toolkit files and names created folders (AC-15)", () => {
    const url = pathToFileURL(join(scratch, "remotes", "missing.git")).href;
    const result = setup(["--primary-repo", url, ...AUTHORIZED]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /creating folders and repositories stopped: download .*missing\.git into .*repos\/missing \(branch main\) failed: /);
    assert.match(result.stderr, /No toolkit files were written\./);
    assert.ok(result.stderr.includes(`Created and kept: create folder ${target}; create folder ${join(target, "repos")}`));
    assert.deepEqual(readdirSync(target).sort(), ["refs", "repos", "worktrees"]);
    assert.deepEqual(readdirSync(join(target, "repos")), [], "no partial clone");
  });

  test("a rerun continues from a partial structure and skips present steps", () => {
    git(scratch, ["init", "-q", "-b", "main", primary()], env);
    const result = setup(["--mode", "workspace", "--primary-name", "product-a", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /its existing files are never changed/);
    assert.ok(result.stdout.includes(`| already there, kept as is: repository ${primary()}`));
    assert.ok(result.stdout.includes(`| create folder ${join(target, "refs")}`));
    assert.doesNotMatch(result.stdout, /done: create a new Git repository/);
    // The completed Workspace Root is now an installation: nothing is asked or created again.
    const rerun = setup(["--non-interactive"]);
    assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
    assert.match(rerun.stdout, /toolkit already installed in .*repos\/product-a/);
    assert.match(rerun.stdout, /Nothing to change: \d+ managed files are current\./);
    assert.doesNotMatch(rerun.stdout, /Folders and repositories to create/);
  });

  test("a name taken by a non-empty folder is refused before any change", () => {
    mkdirSync(primary(), { recursive: true });
    writeFileSync(join(primary(), "file.txt"), "x\n");
    const result = setup(["--mode", "workspace", "--primary-name", "product-a", ...AUTHORIZED]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /exists and is not an empty folder or a Git repository/);
    assert.equal(existsSync(join(target, "refs")), false);
  });

  test("--workspace-root other than the target is refused", () => {
    const result = setup(["--mode", "workspace", "--primary-name", "product-a", "--workspace-root", join(scratch, "elsewhere"), ...AUTHORIZED]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /in workspace mode the target is the Workspace Root/);
    assert.equal(existsSync(target), false);
  });

  test("cancelling after stage 1 keeps and names the structure", () => {
    // host, mode, URL blank, name, stage 1 approval; no further repository, bootstrap none, apply declined
    const input = "claude-code\nworkspace\n\n\nproduct-a\ny\n\nn\nn\n";
    const result = spawnSync(process.execPath, [BIN, target], { input, encoding: "utf8", env });
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stdout, /Cancelled; no toolkit files written\. The folders and repositories created before stay \(create folder .*\); rerun setup to continue\./);
    assert.ok(existsSync(join(primary(), ".git")));
    assert.equal(existsSync(join(primary(), ".agentic-toolkit")), false);
  });
});

describe("single mode and existing folders", () => {
  test("single mode runs git init -b main in the target itself (AC-07)", () => {
    mkdirSync(target);
    const result = setup(["--mode", "single", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^Target: .* \(empty folder\)$/m);
    assert.ok(result.stdout.includes(`| create a new Git repository in ${target} (branch main)`));
    assert.equal(git(target, ["symbolic-ref", "HEAD"], env), "refs/heads/main");
    assert.equal(git(target, ["rev-parse", "--show-toplevel"], env), target);
    assert.ok(existsSync(join(target, ".claude/skills/create-task/SKILL.md")));
    assert.equal(existsSync(join(target, "repos")), false);
    assert.equal(readJson(join(target, ".agentic-toolkit/local.json")).worktree_location, "repo");
  });

  test("a non-empty folder asks the mode and keeps its files in both modes (AC-06)", () => {
    mkdirSync(target);
    writeFileSync(join(target, "notes.txt"), "keep me\n");
    const asked = spawnSync(process.execPath, [BIN, target], { input: "claude-code\n", encoding: "utf8", env });
    assert.match(asked.stdout, /its existing files are never changed/);
    assert.match(asked.stdout, /How do you want to set up\? \(choices: workspace, single; blank cancels\): /);
    assert.equal(existsSync(join(target, ".git")), false);

    const workspace = setup(["--mode", "workspace", "--primary-name", "product-a", ...AUTHORIZED]);
    assert.equal(workspace.status, 0, workspace.stderr + workspace.stdout);
    assert.ok(workspace.stdout.includes(`existing files in ${target} stay unchanged`));
    assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), "keep me\n");
    assert.equal(existsSync(join(target, ".git")), false);

    const other = join(scratch, "other");
    mkdirSync(other);
    writeFileSync(join(other, "notes.txt"), "keep me too\n");
    const single = spawnSync(process.execPath, [BIN, other, "--host", "claude-code", "--mode", "single", ...AUTHORIZED], { encoding: "utf8", env });
    assert.equal(single.status, 0, single.stderr + single.stdout);
    assert.equal(readFileSync(join(other, "notes.txt"), "utf8"), "keep me too\n");
    assert.ok(existsSync(join(other, ".git")));
  });

  test("non-interactive without a mode stops before any change", () => {
    const result = setup(AUTHORIZED);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /missing required value: mode \(pass --mode single\|workspace\)/);
    assert.equal(existsSync(target), false);
  });

  test("a repository in <workspace>/repos/ proposes workspace mode; elsewhere single (AC-08)", () => {
    const inside = join(scratch, "ws", "repos", "product-a");
    git(scratch, ["init", "-q", "-b", "main", inside], env);
    const proposed = spawnSync(process.execPath, [BIN, inside, "--host", "claude-code"], { input: "", encoding: "utf8", env });
    assert.match(proposed.stdout, /How do you want to set up\? \[workspace\] \(choices: workspace, single; Enter accepts the default\): /);
    const outside = join(scratch, "project");
    git(scratch, ["init", "-q", "-b", "main", outside], env);
    const single = spawnSync(process.execPath, [BIN, outside, "--host", "claude-code"], { input: "", encoding: "utf8", env });
    assert.match(single.stdout, /How do you want to set up\? \[single\] /);
    assert.doesNotMatch(single.stdout, /^Target: /m, "a repository target keeps the 1.0.0 transcript");
    const primaryFlags = spawnSync(process.execPath, [BIN, outside, "--host", "claude-code", "--primary-name", "x", ...AUTHORIZED], { encoding: "utf8", env });
    assert.equal(primaryFlags.status, 2);
    assert.match(primaryFlags.stderr, /apply only to a target without a Git repository/);
  });

  test("conflicting mode flags are usage errors", () => {
    for (const flags of [
      ["--mode", "both"],
      ["--mode", "single", "--primary-name", "x"],
      ["--mode", "single", "--worktree-location", "workspace"],
      ["--mode", "workspace", "--no-worktree"],
      ["--primary-repo", "https://git.example/x.git", "--worktree-location", "home"],
    ]) {
      const result = setup([...flags, ...AUTHORIZED]);
      assert.equal(result.status, 2, flags.join(" "));
      assert.match(result.stderr, /^usage: agentic-toolkit/, flags.join(" "));
    }
    assert.equal(existsSync(target), false);
  });
});

describe("structure plan", () => {
  test("names derive from URLs; invalid names give no proposal", () => {
    assert.equal(deriveName("https://git.example/team/product-a.git"), "product-a");
    assert.equal(deriveName("git@git.example:team/repo.git"), "repo");
    assert.equal(deriveName("file:///srv/remotes/product-a.git/"), "product-a");
    assert.equal(deriveName("https://git.example/team/-bad"), null);
  });

  test("plans skip present results and execute the rest in order", async () => {
    mkdirSync(join(target, "repos"), { recursive: true });
    const { steps, root } = planStructure({ mode: "workspace", target, primary: { name: "product-a" } });
    assert.equal(root, primary());
    assert.deepEqual(steps.map(describeStep), [
      `already there: ${target}`,
      `already there: ${join(target, "repos")}`,
      `create folder ${join(target, "refs")}`,
      `create folder ${join(target, "worktrees")}`,
      `create a new Git repository in ${primary()} (branch main)`,
    ]);
    const completed = await executeStructure(steps);
    assert.deepEqual(completed, steps.filter((step) => !step.present).map(describeStep));
    assert.ok(planStructure({ mode: "workspace", target, primary: { name: "product-a" } }).steps.every((step) => step.present));
  });
});
