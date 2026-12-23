// Compatibility with 1.5.0, the last release that runs on Node. Its installer is
// extracted from the tag v1.5.0 (git archive); no binary fixture is committed.
// Targets set up by it are updated by this code without migration, keeping
// workspace.json and local.json, and every 1.5.0 flag is accepted.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseCliArgs } from "../bin/agentic-toolkit.mjs";
import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));
const REPOSITORY = fileURLToPath(new URL("..", import.meta.url));
const BASELINE_REF = "v1.5.0";

/** Unpack the baseline tag. A missing tag is an error, not a skip: Bun ignores skip on describe. */
function extractBaseline(directory) {
  const archive = join(directory, "baseline.tar");
  const packed = spawnSync("git", ["-C", REPOSITORY, "archive", "--format=tar", "--prefix=toolkit/", "-o", archive, BASELINE_REF], { encoding: "utf8" });
  assert.equal(packed.status, 0, `${packed.stderr}Fetch the tags first: git fetch --tags`);
  const unpacked = spawnSync("tar", ["-xf", archive, "-C", directory], { encoding: "utf8" });
  assert.equal(unpacked.status, 0, unpacked.stderr);
  const bin = join(directory, "toolkit", "bin", "agentic-toolkit.mjs");
  return { bin, source: readFileSync(bin, "utf8") };
}

const baselineDir = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-baseline-")));
const baseline = extractBaseline(baselineDir);

describe("1.5.0 compatibility", () => {
  let scratch;
  let env;

  after(() => rmSync(baselineDir, { recursive: true, force: true }));

  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-compat-")));
    mkdirSync(join(scratch, "home"));
    env = gitEnv(join(scratch, "home"));
  });

  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  const runBin = (bin, args, input = "") => spawnSync(process.execPath, [bin, ...args], { input, encoding: "utf8", env });
  const bytes = (path) => (existsSync(path) ? readFileSync(path) : null);

  /** The 1.5.0 .mjs scripts are gone and the new task.ts runs in the target. */
  function assertScriptsSwitched(root) {
    const scripts = readdirSync(join(root, ".agentic-toolkit/bin"), { recursive: true });
    assert.deepEqual(scripts.filter((name) => name.endsWith(".mjs")), []);
    mkdirSync(join(root, "tasks/demo"), { recursive: true });
    git(root, ["config", "user.name", "Compat Dev"], env);
    const task = spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/task.ts"), "status", "demo", "--init"], { cwd: root, encoding: "utf8", env });
    assert.equal(task.status, 0, task.stderr + task.stdout);
  }

  /**
   * Update a 1.5.0 target with this code using the same 1.5.0 arguments: one
   * non-interactive preview, then its approvals; a second run changes nothing.
   */
  function updateWith(args) {
    const flags = args.filter((value) => value !== "--authorize");
    const preview = runBin(BIN, flags);
    assert.ok([0, 2].includes(preview.status), preview.stderr + preview.stdout);
    assert.doesNotMatch(preview.stderr, /conflict|unknown option|Unknown option/i);
    const approvals = [];
    for (const match of preview.stdout.matchAll(/^approval required: (\S+)\n[\s\S]*?^ {2}before_sha256=(\w+)\n {2}after_sha256=(\w+)$/gm)) {
      approvals.push("--approve-change", `${match[1]}=${match[2]}:${match[3]}`);
    }
    for (const match of preview.stdout.matchAll(/^proposed deletion: (\S+) \(sha256=(\w+)\)$/gm)) {
      approvals.push("--approve-delete", `${match[1]}=${match[2]}`);
    }
    const applied = runBin(BIN, [...flags, "--authorize", ...approvals]);
    assert.equal(applied.status, 0, applied.stderr + applied.stdout);
    const again = runBin(BIN, flags);
    assert.equal(again.status, 0, again.stderr + again.stdout);
    assert.match(again.stdout, /Nothing to change: \d+ managed files are current\./);
    assertScriptsSwitched(flags[0]);
    return applied;
  }

  test("a single repository with the repo location updates without migration", () => {
    const root = join(scratch, "project");
    git(scratch, ["init", "-q", "-b", "main", root], env);
    const args = [root, "--operation", "setup", "--host", "copilot-vscode", "--non-interactive", "--authorize"];
    const old = runBin(baseline.bin, args);
    assert.equal(old.status, 0, old.stderr + old.stdout);
    const local = bytes(join(root, ".agentic-toolkit/local.json"));
    updateWith(args);
    assert.ok(bytes(join(root, ".agentic-toolkit/local.json")).equals(local), "local.json unchanged");
    assert.equal(existsSync(join(root, ".agentic-toolkit/workspace.json")), false);
  });

  test("a custom worktree location updates without migration", () => {
    const root = join(scratch, "project");
    git(scratch, ["init", "-q", "-b", "main", root], env);
    const args = [root, "--host", "claude-code", "--worktree-location", "custom", "--worktree-base", join(scratch, "wt"),
      "--worktree-command", "npm ci", "--non-interactive", "--authorize", "--operation", "setup"];
    assert.equal(runBin(baseline.bin, args).status, 0);
    const local = bytes(join(root, ".agentic-toolkit/local.json"));
    const bootstrap = bytes(join(root, ".agentic-toolkit/worktree.json"));
    updateWith(args);
    assert.ok(bytes(join(root, ".agentic-toolkit/local.json")).equals(local));
    assert.ok(bytes(join(root, ".agentic-toolkit/worktree.json")).equals(bootstrap));
  });

  test("a 1.5.0 workspace keeps workspace.json and local.json; a rerun shows the menu", () => {
    const ref = makeRemote(scratch, "lib-x", env);
    const workspace = join(scratch, "ws");
    const root = join(workspace, "repos", "app");
    mkdirSync(join(workspace, "repos"), { recursive: true });
    git(scratch, ["init", "-q", "-b", "main", root], env);
    const args = [root, "--operation", "setup", "--host", "codex-cli", "--worktree-location", "workspace", "--workspace-root", workspace,
      "--workspace-repo", `lib-x=${pathToFileURL(ref.bare).href}`, "--non-interactive", "--authorize"];
    const old = runBin(baseline.bin, args);
    assert.equal(old.status, 0, old.stderr + old.stdout);
    const config = bytes(join(root, ".agentic-toolkit/workspace.json"));
    const local = bytes(join(root, ".agentic-toolkit/local.json"));
    updateWith(args);
    assert.ok(bytes(join(root, ".agentic-toolkit/workspace.json")).equals(config), "workspace.json unchanged");
    assert.ok(bytes(join(root, ".agentic-toolkit/local.json")).equals(local), "local.json unchanged");
    const menu = runBin(BIN, [workspace], "exit\n");
    assert.equal(menu.status, 0, menu.stderr + menu.stdout);
    assert.match(menu.stdout, /installation found; choose an action \[update\] \(choices: add, remove, role, sync, update, settings, exit;/);
  });

  test("every 1.5.0 flag is accepted", () => {
    const block = /const OPTIONS = \{([\s\S]*?)\n\};/.exec(baseline.source);
    assert.ok(block, "1.5.0 OPTIONS block found");
    const options = [...block[1].matchAll(/^\s+"?([a-z-]+)"?: \{ type: "(string|boolean)"/gm)].map(([, name, type]) => ({ name, type }));
    assert.ok(options.length >= 15, `parsed ${options.length} options`);
    const samples = { operation: "setup", "worktree-location": "workspace", "workspace-repo": "a=/tmp/a", "workspace-root": "/tmp/ws",
      mode: "workspace", "primary-role": "own", "workspace-index-file": "MAP.md" };
    for (const { name, type } of options) {
      const argv = ["target", `--${name}`, ...(type === "string" ? [samples[name] ?? "x"] : [])];
      assert.doesNotThrow(() => parseCliArgs(argv), `--${name}`);
    }
  });
});
