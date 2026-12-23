// Root layout: the Documentation Repo's own checkout is the workspace root. The
// repositories, refs and worktrees folders lie inside it and must be Git-ignored.
// Remotes are local bare repositories; no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));

let scratch;
let target;
let env;
let remotes;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-rootlayout-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  remotes = { doc: makeRemote(scratch, "werkbank", env), code: makeRemote(scratch, "code-a", env) };
  target = join(scratch, "werkbank");
  git(scratch, ["clone", "-q", remotes.doc.bare, target], env);
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function setup(args) {
  return spawnSync(process.execPath, [BIN, target, "--operation", "setup", "--host", "claude-code", ...args], { encoding: "utf8", env });
}

const rootFlags = (...extra) => [
  "--worktree-location", "workspace", "--workspace-root", target, "--primary-role", "documentation",
  "--workspace-repo", `code-a=${remotes.code.bare}`, "--non-interactive", "--authorize", ...extra,
];

function script(...args) {
  return spawnSync(process.execPath, [join(target, ".agentic-toolkit/bin/workspace.ts"), ...args], { cwd: target, encoding: "utf8", env });
}

function installRoot() {
  const result = setup(rootFlags());
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result;
}

describe("root layout setup", () => {
  test("proposes the ignore rules, writes local.json and creates the folders", () => {
    const result = installRoot();
    assert.match(result.stdout, /^Root layout: .*werkbank is the documentation repository$/m);
    assert.doesNotMatch(result.stdout, /not in .*never moved/);
    const ignore = readFileSync(join(target, ".gitignore"), "utf8");
    for (const rule of [".agentic-toolkit/local.json", "/repos/", "/refs/", "/worktrees/", "/INDEX.md"]) {
      assert.ok(ignore.split("\n").includes(rule), rule);
    }
    assert.deepEqual(JSON.parse(readFileSync(join(target, ".agentic-toolkit/local.json"), "utf8")), {
      worktree_location: "workspace", worktree_base: null, workspace_root: target,
    });
    for (const folder of ["repos", "refs", "worktrees"]) assert.ok(existsSync(join(target, folder)), folder);
  });

  test("without approval the .gitignore proposal is shown and nothing is written", () => {
    const result = setup(rootFlags().filter((value) => value !== "--authorize"));
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stdout, /\.gitignore/);
    assert.equal(existsSync(join(target, ".gitignore")), false);
    assert.equal(existsSync(join(target, ".agentic-toolkit")), false);
  });

  test("a root equal to the target with the role own stops before any write", () => {
    const result = setup(rootFlags()
      .map((value) => (value === "documentation" ? "own" : value)));
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /workspace root must be outside the target working tree/);
    assert.equal(existsSync(join(target, ".agentic-toolkit")), false);
    assert.equal(existsSync(join(target, ".gitignore")), false);
  });

  test("a root inside the target stays an error for the documentation role", () => {
    const flags = rootFlags();
    flags[flags.indexOf(target)] = join(target, "ws");
    const result = setup(flags);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /workspace root must be outside the target working tree/);
    assert.equal(existsSync(join(target, ".agentic-toolkit")), false);
  });

  test("an explicit INDEX.md is refused with the hint that it is the default", () => {
    const result = setup(rootFlags("--workspace-index-file", "INDEX.md"));
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /INDEX\.md is already the default, omit the field/);
  });

  test("a left-behind map is reported only when generated and untracked; renames report any generated map", () => {
    installRoot();
    // the user's own INDEX.md next to a new map name is not reported
    writeFileSync(join(target, "INDEX.md"), "# my own index\n");
    let result = setupApproved(setup, rootFlags("--workspace-index-file", "WORKSPACE.md"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.doesNotMatch(result.stdout, /old workspace map/);
    // a generated WORKSPACE.md is reported after the rename to MAP.md
    result = setupApproved(setup, rootFlags("--workspace-index-file", "MAP.md"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /old workspace map WORKSPACE\.md left in place/);
    assert.doesNotMatch(result.stdout, /old workspace map INDEX\.md/);
    // a tracked generated map is not reported
    git(target, ["add", "-f", "WORKSPACE.md"], env);
    const sync = script("sync");
    assert.equal(sync.status, 0, sync.stderr + sync.stdout);
    assert.doesNotMatch(sync.stdout, /old workspace map/);
  });

  test("a left-behind map generated by workspace.mjs of 1.5.0 is still reported", () => {
    installRoot();
    writeFileSync(join(target, "OLD.md"), "# Team Workspace\n\nGenerated by `.agentic-toolkit/bin/workspace.mjs sync` at 2026-01-01T00:00:00+00:00.\n");
    const result = script("sync");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /old workspace map OLD\.md left in place/);
  });
});

describe("root layout refuses tracked paths", () => {
  const commitFile = (name, text = "x\n") => {
    mkdirSync(join(target, name, ".."), { recursive: true });
    writeFileSync(join(target, name), text);
    git(target, ["add", "-f", name], env);
    git(target, ["commit", "-q", "-m", `track ${name}`], env);
  };

  test("setup stops before writing when INDEX.md is tracked and suggests --workspace-index-file", () => {
    commitFile("INDEX.md", "# mine\n");
    const result = setup(rootFlags());
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /Git tracks INDEX\.md/);
    assert.match(result.stderr, /--workspace-index-file <NAME>/);
    assert.equal(existsSync(join(target, ".agentic-toolkit")), false);
    assert.equal(existsSync(join(target, ".gitignore")), false);
    assert.equal(readFileSync(join(target, "INDEX.md"), "utf8"), "# mine\n");
  });

  test("setup with another map name passes and keeps the tracked INDEX.md", () => {
    commitFile("INDEX.md", "# mine\n");
    const result = setup(rootFlags("--workspace-index-file", "WORKSPACE.md"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(readFileSync(join(target, "INDEX.md"), "utf8"), "# mine\n");
  });

  test("sync stops before creating anything when content under repos/ is tracked", () => {
    installRoot();
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
    for (const name of ["repos", "refs", "worktrees"]) rmSync(join(target, name), { recursive: true, force: true });
    rmSync(join(target, "INDEX.md"), { force: true });
    commitFile("repos/notes/a.md");
    const result = script("sync");
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /Git tracks repos\/notes\/a\.md/);
    for (const name of ["refs", "worktrees", "INDEX.md"]) assert.equal(existsSync(join(target, name)), false, name);
  });

  test("sync stops without overwriting a tracked INDEX.md", () => {
    installRoot();
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
    commitFile("INDEX.md", "# mine\n");
    const result = script("sync");
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /--workspace-index-file <NAME>/);
    assert.equal(readFileSync(join(target, "INDEX.md"), "utf8"), "# mine\n");
  });
});

describe("root layout sync", () => {
  test("clones own repositories into repos/ and leaves git status clean after the commit", () => {
    installRoot();
    assert.ok(existsSync(join(target, "repos", "code-a", ".git")));
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
    const rerun = script("sync");
    assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
    assert.equal(git(target, ["status", "--porcelain"], env), "");
    assert.deepEqual(readdirSync(join(target, "repos")), ["code-a"]);
  });

  test("without the ignore rules sync stops and creates no folder", () => {
    installRoot();
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
    rmSync(join(target, "repos"), { recursive: true, force: true });
    rmSync(join(target, "refs"), { recursive: true, force: true });
    rmSync(join(target, "worktrees"), { recursive: true, force: true });
    rmSync(join(target, "INDEX.md"), { force: true });
    writeFileSync(join(target, ".gitignore"), ".agentic-toolkit/local.json\n");
    const result = script("sync");
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /not ignored by Git/);
    for (const name of ["repos", "refs", "worktrees", "INDEX.md"]) assert.equal(existsSync(join(target, name)), false, name);
  });

  test("INDEX.md names tasks/<slug>/ in the root, not a path below repos/", () => {
    installRoot();
    const index = readFileSync(join(target, "INDEX.md"), "utf8");
    assert.match(index, /task\s+artifacts live in `tasks\/<slug>\/` in this root/);
    assert.match(index, /`tasks\/<slug>\/refs\.lock` in this root/);
    assert.doesNotMatch(index, /repos\/werkbank/);
    assert.doesNotMatch(index, /lies outside `repos\/`/);
    assert.match(index, /\| werkbank \| documentation \|/);
  });
});

/** Run a setup that needs shared-file approvals: preview, then rerun with every approval it asks for. */
function setupApproved(run, flags) {
  const preview = run(flags);
  assert.equal(preview.status, 2, preview.stderr + preview.stdout);
  const approvals = [...preview.stdout.matchAll(/approval required: (\S+)\n[\s\S]*?before_sha256=(\w+)\n {2}after_sha256=(\w+)/g)]
    .flatMap(([, path, before, after]) => ["--approve-change", `${path}=${before}:${after}`]);
  assert.ok(approvals.length, preview.stdout);
  return run([...flags, ...approvals]);
}

describe("root layout with index_file", () => {
  test("setup proposes /WORKSPACE.md instead of /INDEX.md, sync writes the map under that name", () => {
    const result = setup(rootFlags("--workspace-index-file", "WORKSPACE.md"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const ignore = readFileSync(join(target, ".gitignore"), "utf8").split("\n");
    assert.ok(ignore.includes("/WORKSPACE.md"));
    assert.equal(ignore.includes("/INDEX.md"), false);
    assert.equal(JSON.parse(readFileSync(join(target, ".agentic-toolkit/workspace.json"), "utf8")).index_file, "WORKSPACE.md");
    assert.ok(existsSync(join(target, "WORKSPACE.md")));
    assert.equal(existsSync(join(target, "INDEX.md")), false);
    assert.match(result.stdout, /workspace map: .*WORKSPACE\.md/);
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
    assert.equal(git(target, ["status", "--porcelain"], env), "");
  });

  test("without the /WORKSPACE.md rule sync stops and creates no folder", () => {
    setup(rootFlags("--workspace-index-file", "WORKSPACE.md"));
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
    for (const name of ["repos", "refs", "worktrees"]) rmSync(join(target, name), { recursive: true, force: true });
    rmSync(join(target, "WORKSPACE.md"), { force: true });
    writeFileSync(join(target, ".gitignore"), ".agentic-toolkit/local.json\n/repos/\n/refs/\n/worktrees/\n/INDEX.md\n");
    const result = script("sync");
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /WORKSPACE\.md not ignored by Git/);
    assert.match(result.stderr, /add \/repos\/, \/refs\/, \/worktrees\/ and \/WORKSPACE\.md/);
    for (const name of ["repos", "refs", "worktrees", "WORKSPACE.md"]) assert.equal(existsSync(join(target, name)), false, name);
  });

  test("renaming leaves the old INDEX.md in place and sync reports it", () => {
    installRoot();
    assert.ok(existsSync(join(target, "INDEX.md")));
    const result = setupApproved(setup, rootFlags("--workspace-index-file", "WORKSPACE.md"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.ok(existsSync(join(target, "INDEX.md")), "old map stays");
    assert.ok(existsSync(join(target, "WORKSPACE.md")));
    assert.match(result.stdout, /old workspace map INDEX\.md left in place/);
  });

  test("an invalid name is a usage error before anything is written", () => {
    for (const name of ["index.md", "README.md", "a/b.md", "map.txt", "*.md", ".hidden.md", "a\nb.md", "!x.md", "a b.md"]) {
      const result = setup(rootFlags("--workspace-index-file", name));
      assert.equal(result.status, 2, `${name}: ${result.stdout}`);
      assert.match(result.stderr, /--workspace-index-file/);
    }
    assert.equal(existsSync(join(target, ".agentic-toolkit")), false);
  });
});

describe("root layout worktree and task", () => {
  const SLUG = "demo-task";
  const tool = (name, ...args) => spawnSync(process.execPath, [join(target, ".agentic-toolkit/bin", name), ...args], { cwd: target, encoding: "utf8", env });
  const wt = (...args) => tool("worktree.ts", ...args);

  function installAndCommit(extra = []) {
    const result = setup(rootFlags(...extra));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    git(target, ["config", "user.name", "Test User"], env);
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
  }

  function createTask(slug = SLUG) {
    mkdirSync(join(target, "tasks", slug), { recursive: true });
    const result = tool("task.ts", "status", slug, "--init");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    writeFileSync(join(target, "tasks", slug, "05-plan-demo.md"), "# Plan\n\n## Phase 1: Code\n\nRepositories: code-a\n\n- [ ] work\n");
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "task"], env);
  }

  test("worktree.ts creates <root>/worktrees/<repo>/<slug> and binds the task", () => {
    installAndCommit();
    createTask();
    const result = wt(SLUG, "--repo", "code-a");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const path = join(target, "worktrees", "code-a", SLUG);
    assert.ok(existsSync(join(path, ".git")));
    assert.equal(git(path, ["branch", "--show-current"], env), SLUG);
    const status = JSON.parse(readFileSync(join(target, "tasks", SLUG, "status.json"), "utf8"));
    assert.deepEqual(status.binding.repositories, ["code-a"]);
    assert.equal(status.binding.branch, SLUG);
    assert.equal(git(target, ["status", "--porcelain", "--", "worktrees", "repos"], env), "");
  });

  test("task.ts check passes and start names paths relative to the root", () => {
    installAndCommit();
    createTask();
    assert.equal(wt(SLUG, "--repo", "code-a").status, 0);
    const check = tool("task.ts", "check", SLUG);
    assert.equal(check.status, 0, check.stderr + check.stdout);
    assert.match(check.stdout, /code-a/);
    const start = tool("task.ts", "start", SLUG, "--print");
    assert.equal(start.status, 0, start.stderr + start.stdout);
    assert.match(start.stderr, /\+ attached: worktrees\/code-a\/demo-task\//);
    assert.ok(!start.stderr.includes(target), "the report shows no absolute path below the root");
  });

  test("--no-sync without an ignore rule for worktrees/ stops and creates nothing", () => {
    installAndCommit();
    createTask();
    const rules = readFileSync(join(target, ".gitignore"), "utf8").split("\n").filter((line) => line !== "/worktrees/");
    writeFileSync(join(target, ".gitignore"), rules.join("\n"));
    const result = wt(SLUG, "--repo", "code-a", "--no-sync");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /worktree directory is not Git-ignored in/);
    assert.equal(existsSync(join(target, "worktrees", "code-a", SLUG)), false);
    assert.equal(git(join(target, "repos", "code-a"), ["branch", "--list", SLUG], env), "");
  });

  test("workspace.ts lock writes refs.lock with paths relative to the root", () => {
    installAndCommit(["--workspace-repo", `ref-x=${remotes.code.bare}:reference`]);
    createTask();
    const result = script("lock", `tasks/${SLUG}`);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const lock = JSON.parse(readFileSync(join(target, "tasks", SLUG, "refs.lock"), "utf8"));
    assert.deepEqual(lock.paths, { "ref-x": "refs/ref-x" });
  });
});
