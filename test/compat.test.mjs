// Compatibility with 1.5.0, the last release that runs on Node. Its installer is
// extracted from the tag v1.5.0 (git archive); no binary fixture is committed.
// Targets set up by it are updated by this code without migration, keeping
// workspace.json and local.json, and every 1.5.0 flag is accepted.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseCliArgs } from "../bin/agentic-toolkit.ts";
import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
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

  /** A 1.5.0 single-repository target for claude-code; returns its arguments. */
  function setUpOld() {
    const root = join(scratch, "project");
    git(scratch, ["init", "-q", "-b", "main", root], env);
    const args = [root, "--operation", "setup", "--host", "claude-code", "--non-interactive", "--authorize"];
    const old = runBin(baseline.bin, args);
    assert.equal(old.status, 0, old.stderr + old.stdout);
    return { root, args };
  }

  test("a script of 1.5.0 deleted before the update no longer stops it and leaves the record", () => {
    const { root, args } = setUpOld();
    const record = join(root, ".agentic-toolkit/managed.json");
    assert.ok(Object.hasOwn(JSON.parse(readFileSync(record, "utf8")).files, ".agentic-toolkit/bin/task.mjs"));
    unlinkSync(join(root, ".agentic-toolkit/bin/task.mjs"));
    const preview = runBin(BIN, args.filter((value) => value !== "--authorize"));
    assert.doesNotMatch(preview.stdout + preview.stderr, /managed file is missing/);
    updateWith(args);
    const files = JSON.parse(readFileSync(record, "utf8")).files;
    assert.equal(Object.hasOwn(files, ".agentic-toolkit/bin/task.mjs"), false);
    assert.ok(Object.hasOwn(files, ".agentic-toolkit/bin/task.ts"));
  });

  test("own files that still call the old scripts are named with file, line and new call, and stay unchanged", () => {
    const { root, args } = setUpOld();
    const claude = [
      "# Team", "",
      "Start with node .agentic-toolkit/bin/workspace.mjs sync and then node .agentic-toolkit/bin/task.mjs status x.",
      "Or call node ./.agentic-toolkit/bin/worktree.mjs.",
      "Run node .agentic-toolkit/bin/workspace.mjs sync again; node .agentic-toolkit/bin/workspace.mjs sync twice in one line.",
    ].join("\n");
    const skill = ".claude/skills/own-skill/steps/run.md";
    mkdirSync(join(root, ".claude/skills/own-skill/steps"), { recursive: true });
    writeFileSync(join(root, "CLAUDE.md"), claude);
    writeFileSync(join(root, skill), "```\nnode .agentic-toolkit/bin/worktree.mjs list\n```\n");
    const before = [bytes(join(root, "CLAUDE.md")), bytes(join(root, skill))];
    const preview = runBin(BIN, args.filter((value) => value !== "--authorize"));
    const expected = [
      "CLAUDE.md:3 still calls node .agentic-toolkit/bin/workspace.mjs; use bun .agentic-toolkit/bin/workspace.ts",
      "CLAUDE.md:3 still calls node .agentic-toolkit/bin/task.mjs; use bun .agentic-toolkit/bin/task.ts",
      "CLAUDE.md:4 still names .agentic-toolkit/bin/worktree.mjs; use bun .agentic-toolkit/bin/worktree.ts",
      "CLAUDE.md:5 still calls node .agentic-toolkit/bin/workspace.mjs; use bun .agentic-toolkit/bin/workspace.ts",
      `${skill}:2 still calls node .agentic-toolkit/bin/worktree.mjs; use bun .agentic-toolkit/bin/worktree.ts`,
    ];
    assert.equal(preview.stdout.split("\n").filter((line) => / still (calls|names) /.test(line)).join("\n"), expected.join("\n"), preview.stdout);
    assert.ok(preview.stdout.startsWith(`${expected.join("\n")}\n`), "the notice opens the output");
    const applied = updateWith(args);
    assert.match(applied.stdout, /CLAUDE\.md:3 still calls/);
    assert.ok(bytes(join(root, "CLAUDE.md")).equals(before[0]) && bytes(join(root, skill)).equals(before[1]), "files unchanged");
  });

  test("the notice shows again when there is nothing to change, with exit 0", () => {
    const { root, args } = setUpOld();
    writeFileSync(join(root, "AGENTS.md"), "Use `node .agentic-toolkit/bin/task.mjs status`.\n");
    updateWith(args);
    const again = runBin(BIN, args.filter((value) => value !== "--authorize"));
    assert.equal(again.status, 0, again.stderr + again.stdout);
    assert.match(again.stdout, /^AGENTS\.md:1 still calls node \.agentic-toolkit\/bin\/task\.mjs; use bun \.agentic-toolkit\/bin\/task\.ts\n/);
    assert.match(again.stdout, /Nothing to change: \d+ managed files are current\./);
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
