// Compatibility with 1.0.0 installations (PRD R20; AC-21). The 1.0.0 installer is
// extracted from the Git branch main into a temporary directory (git archive); no
// binary fixture is committed. Targets set up by it are updated by this code without
// migration, keeping workspace.json and local.json, and every 1.0.0 flag is accepted.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseCliArgs } from "../bin/agentic-toolkit.mjs";
import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));
const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url));
const BASELINE_REF = "main";

/** Extract toolkit/ of the baseline ref; a skip reason when it is not a 1.0.0 toolkit. */
function extractBaseline(directory) {
  const verify = spawnSync("git", ["-C", REPOSITORY, "rev-parse", "--verify", "--quiet", `${BASELINE_REF}^{commit}`], { encoding: "utf8" });
  if (verify.status !== 0) return { skip: `Git ref ${BASELINE_REF} is not available; 1.0.0 compatibility not checked` };
  const archive = join(directory, "baseline.tar");
  const packed = spawnSync("git", ["-C", REPOSITORY, "archive", "--format=tar", "-o", archive, BASELINE_REF, "toolkit"], { encoding: "utf8" });
  if (packed.status !== 0) return { skip: `git archive ${BASELINE_REF} failed: ${packed.stderr.trim()}` };
  const unpacked = spawnSync("tar", ["-xf", archive, "-C", directory], { encoding: "utf8" });
  if (unpacked.status !== 0) return { skip: `tar failed: ${unpacked.stderr.trim()}` };
  const version = JSON.parse(readFileSync(join(directory, "toolkit", "package.json"), "utf8")).version;
  if (version !== "1.0.0") return { skip: `${BASELINE_REF} holds toolkit ${version}, not 1.0.0` };
  return { bin: join(directory, "toolkit", "bin", "agentic-toolkit.mjs"), source: readFileSync(join(directory, "toolkit", "bin", "agentic-toolkit.mjs"), "utf8") };
}

const baselineDir = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-baseline-")));
const baseline = extractBaseline(baselineDir);

describe("1.0.0 compatibility (AC-21)", { skip: baseline.skip ?? false }, () => {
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

  /**
   * Update a 1.0.0 target with this code using the same 1.0.0 arguments: one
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

  test("a 1.0.0 workspace keeps workspace.json and local.json; a rerun shows the menu", () => {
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
    assert.match(menu.stdout, /installation found; choose an action \[update\] \(choices: add, remove, sync, update, settings, exit;/);
  });

  test("every 1.0.0 flag is accepted", () => {
    const block = /const OPTIONS = \{([\s\S]*?)\n\};/.exec(baseline.source);
    assert.ok(block, "1.0.0 OPTIONS block found");
    const options = [...block[1].matchAll(/^\s+"?([a-z-]+)"?: \{ type: "(string|boolean)"/gm)].map(([, name, type]) => ({ name, type }));
    assert.ok(options.length >= 15, `parsed ${options.length} options`);
    const samples = { operation: "setup", "worktree-location": "workspace", "workspace-repo": "a=/tmp/a", "workspace-root": "/tmp/ws" };
    for (const { name, type } of options) {
      const argv = ["target", `--${name}`, ...(type === "string" ? [samples[name] ?? "x"] : [])];
      assert.doesNotThrow(() => parseCliArgs(argv), `--${name}`);
    }
  });
});
