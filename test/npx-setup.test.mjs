// End-to-end delivery check (PRD AC-05): npm pack, then npx --offline setup from
// the tarball in a fresh Git repository. Uses an isolated npm cache; no network.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const PACKAGE = JSON.parse(readFileSync(join(TOOLKIT, "package.json"), "utf8"));
const TARBALL = `agentic-toolkit-${PACKAGE.version}.tgz`;

let scratch;
let env;

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-npx-")));
  env = { ...process.env, npm_config_cache: join(scratch, "npm-cache"), npm_config_update_notifier: "false" };
  execFileSync("npm", ["pack", "--pack-destination", scratch, "--offline", "--ignore-scripts", "--silent"], {
    cwd: TOOLKIT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
});

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function npxSetup(target, ...extra) {
  return spawnSync(
    "npx",
    ["--yes", "--offline", `./${TARBALL}`, target, "--operation", "setup", "--host", "claude-code",
      "--non-interactive", ...extra],
    { cwd: scratch, env, encoding: "utf8" },
  );
}

test("npx --offline setup from the tarball writes managed state with toolkit_version", () => {
  assert.ok(existsSync(join(scratch, TARBALL)), "npm pack produced the tarball");
  const target = join(scratch, "target");
  execFileSync("git", ["init", "-q", target]);

  const preview = npxSetup(target);
  assert.equal(preview.status, 2, preview.stderr);
  assert.match(preview.stdout, /^create: \.claude\/skills\/setup\/SKILL\.md$/m);
  assert.equal(existsSync(join(target, ".agentic-toolkit")), false, "preview without --authorize writes nothing");

  const result = npxSetup(target, "--authorize");
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Setup complete for /);
  const record = JSON.parse(readFileSync(join(target, ".agentic-toolkit/managed.json"), "utf8"));
  assert.equal(record.schema_version, 1);
  assert.equal(record.toolkit_version, PACKAGE.version);
  assert.ok(".claude/skills/create-task/SKILL.md" in record.files);
  assert.ok(existsSync(join(target, ".claude/agents/implementer-agent.md")));
  const ignored = spawnSync("git", ["-C", target, "check-ignore", "-q", "--", ".agentic-toolkit/local.json"]);
  assert.equal(ignored.status, 0, "local settings are Git-ignored");
  for (const path of [".agentic-toolkit/worktree.json", ".agentic-toolkit/bin/worktree.mjs", ".claude/worktrees/.gitignore", ".claude/skills/setup-worktree/SKILL.md"]) {
    assert.ok(existsSync(join(target, path)), `default setup installs the worktree workflow: ${path}`);
  }
  const worktrees = spawnSync("git", ["-C", target, "worktree", "list", "--porcelain"], { encoding: "utf8" }).stdout;
  assert.equal(worktrees.split("\n").filter((line) => line.startsWith("worktree ")).length, 1, "setup creates no worktree");
});

test("npx --offline from a missing path creates a workspace with flags only (AC-01, AC-22)", () => {
  const workspace = join(scratch, "missing", "workspace");
  assert.equal(existsSync(workspace), false);
  const args = [workspace, "--mode", "workspace", "--primary-name", "product-a", "--primary-role", "own"];

  const preview = npxSetup(...args);
  assert.equal(preview.status, 2, preview.stderr + preview.stdout);
  assert.match(preview.stdout, /Creating folders and repositories requires approval/);
  assert.equal(existsSync(join(scratch, "missing")), false, "creating the structure without --authorize creates nothing");

  const result = npxSetup(...args, "--authorize", "--initial-commit");
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /\x1b\[/, "plain output without a TTY has no ANSI codes");
  assert.match(result.stdout, new RegExp(`create a new Git repository in ${join(workspace, "repos", "product-a")} \\(branch main\\)`));
  for (const folder of ["repos", "refs", "worktrees"]) assert.ok(existsSync(join(workspace, folder)), folder);
  assert.equal(existsSync(join(workspace, ".git")), false, "no repository at the Workspace Root");
  assert.ok(existsSync(join(workspace, "INDEX.md")), "the workspace sync wrote INDEX.md");

  const primary = join(workspace, "repos", "product-a");
  const record = JSON.parse(readFileSync(join(primary, ".agentic-toolkit/managed.json"), "utf8"));
  assert.equal(record.toolkit_version, PACKAGE.version);
  const config = JSON.parse(readFileSync(join(primary, ".agentic-toolkit/workspace.json"), "utf8"));
  assert.deepEqual(config.repositories.map((entry) => [entry.name, entry.role]), [["product-a", "own"]]);
  const local = JSON.parse(readFileSync(join(primary, ".agentic-toolkit/local.json"), "utf8"));
  assert.equal(local.worktree_location, "workspace");
  assert.equal(local.workspace_root, workspace);

  const log = spawnSync("git", ["-C", primary, "log", "--format=%s"], { encoding: "utf8" });
  assert.equal(log.stdout, "Add agentic-toolkit setup for claude-code\n", "exactly one first commit");
  assert.match(result.stdout, /^What to do next:$/m);
  assert.match(result.stdout, /\/create-task/);
});
