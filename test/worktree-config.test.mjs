// Worktree location and bootstrap configuration during setup (PRD R7, R8, R10; AC-07, AC-09).
// Every test uses a temp Git repository outside the toolkit and an overridden HOME.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { HOST_DIRS } from "../core/bin/worktree.ts";
import { InvalidRecord } from "../lib/state/errors.ts";
import { loadLocalPreferences } from "../lib/state/preferences.ts";
import { sha256 } from "../lib/state/record.ts";
import { loadProfile } from "../lib/profiles.ts";
import {
  detectBootstrap,
  readBootstrap,
  resolveLocation,
  serializeBootstrap,
  validateBootstrap,
} from "../lib/worktree-config.ts";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
const HOSTS = ["claude-code", "copilot-vscode", "codex-cli"];
const WORKTREE_FILES = [".agentic-toolkit/worktree.json", ".agentic-toolkit/bin/worktree.ts"];

let scratch;
let root;
let home;
let env;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-wtconfig-")));
  root = join(scratch, "project");
  home = join(scratch, "home");
  mkdirSync(home);
  env = { ...process.env, HOME: home, USERPROFILE: home };
  execFileSync("git", ["init", "-q", "-b", "main", root]);
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function setup(args, input = "") {
  return spawnSync(process.execPath, [BIN, root, "--operation", "setup", ...args], { input, encoding: "utf8", env });
}

function readJson(relative) {
  return JSON.parse(readFileSync(join(root, relative), "utf8"));
}

function git(...args) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

describe("detectBootstrap", () => {
  test("proposes one command per lockfile type and untracked .env files", () => {
    for (const name of ["bun.lock", "bun.lockb", "package-lock.json", "uv.lock", ".env", ".env.local", ".env.example", ".envrc", "README.md"]) {
      writeFileSync(join(root, name), "x\n");
    }
    execFileSync("git", ["-C", root, "add", ".env.example"]);
    assert.deepEqual(detectBootstrap(root), { copy: [".env", ".env.local"], commands: ["bun install", "npm ci", "uv sync"] });
  });

  test("detects every supported lockfile", () => {
    for (const name of ["pnpm-lock.yaml", "yarn.lock"]) writeFileSync(join(root, name), "x\n");
    assert.deepEqual(detectBootstrap(root), { copy: [], commands: ["pnpm install", "yarn install"] });
  });

  test("an empty repository yields an empty proposal", () => {
    assert.deepEqual(detectBootstrap(root), { copy: [], commands: [] });
  });
});

describe("bootstrap validation", () => {
  test("accepts relative files and single-line commands", () => {
    assert.deepEqual(validateBootstrap({ copy: [".env", "config/local.json"], commands: [" bun install "] }), {
      copy: [".env", "config/local.json"],
      commands: ["bun install"],
    });
    assert.equal(serializeBootstrap({ copy: [".env"], commands: ["bun install"] }).toString(), '{\n  "copy": [\n    ".env"\n  ],\n  "commands": [\n    "bun install"\n  ]\n}\n');
  });

  for (const [label, value] of [
    ["traversal", { copy: ["../secret"], commands: [] }],
    ["absolute path", { copy: ["/etc/passwd"], commands: [] }],
    ["Git directory", { copy: [".git/config"], commands: [] }],
    ["backslash", { copy: ["a\\b"], commands: [] }],
    ["duplicate copy", { copy: [".env", ".env"], commands: [] }],
    ["multi-line command", { copy: [], commands: ["a\nb"] }],
    ["empty command", { copy: [], commands: ["  "] }],
    ["unknown field", { copy: [], commands: [], hooks: [] }],
    ["missing field", { copy: [] }],
  ]) {
    test(`rejects ${label}`, () => {
      assert.throws(() => validateBootstrap(value), InvalidRecord);
    });
  }

  test("readBootstrap is null when absent and fails closed on duplicate keys", () => {
    assert.equal(readBootstrap(root), null);
    mkdirSync(join(root, ".agentic-toolkit"));
    writeFileSync(join(root, ".agentic-toolkit/worktree.json"), '{"copy":[],"copy":[],"commands":[]}');
    assert.throws(() => readBootstrap(root), InvalidRecord);
  });
});

describe("location paths", () => {
  test("repo, home and custom resolve per PRD R7", () => {
    assert.equal(resolveLocation({ root: "/w/repo", worktreesDir: ".claude", location: "repo" }), "/w/repo/.claude/worktrees");
    assert.equal(
      resolveLocation({ root: "/w/repo", worktreesDir: ".github", location: "home", home: "/h" }),
      "/h/.agentic-toolkit/workspaces/repo",
    );
    assert.equal(resolveLocation({ root: "/w/repo", worktreesDir: ".codex", location: "custom", base: "/b" }), "/b/repo");
    assert.throws(() => resolveLocation({ root: "/w/repo", worktreesDir: ".codex", location: "custom" }), InvalidRecord);
  });

  test("profiles and the installed script agree on host worktree directories", () => {
    for (const host of HOSTS) assert.equal(HOST_DIRS[host], loadProfile(host).worktreesDir, host);
    assert.deepEqual(Object.keys(HOST_DIRS).sort(), [...HOSTS].sort());
  });

  test("local preferences accept the location schema and fail closed otherwise", () => {
    mkdirSync(join(root, ".agentic-toolkit"));
    const path = join(root, ".agentic-toolkit/local.json");
    writeFileSync(path, '{"host":"claude-code","worktree_location":"home","worktree_base":null}');
    assert.deepEqual(loadLocalPreferences(root), { host: "claude-code", worktree_location: "home", worktree_base: null });
    for (const bad of [
      '{"worktree_location":"elsewhere"}',
      '{"worktree_location":"custom","worktree_base":null}',
      '{"worktree_base":""}',
      '{"disabled":true}',
    ]) {
      writeFileSync(path, bad);
      assert.throws(() => loadLocalPreferences(root), InvalidRecord, bad);
    }
  });
});

describe("setup with the worktree workflow (default)", () => {
  test("default setup installs the worktree skill, script, config and ignore file", () => {
    const result = setup(["--host", "claude-code", "--non-interactive", "--authorize"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    for (const path of [...WORKTREE_FILES, ".claude/worktrees/.gitignore", ".claude/skills/setup-worktree/SKILL.md"]) {
      assert.ok(existsSync(join(root, path)), path);
    }
    assert.deepEqual(readJson(".agentic-toolkit/local.json"), { host: "claude-code", worktree_location: "repo", worktree_base: null });
    assert.match(result.stdout, /Worktree bootstrap: no worktree bootstrap steps detected; none stored/);
    assert.equal(git("worktree", "list", "--porcelain").stdout.split("\n").filter((line) => line.startsWith("worktree ")).length, 1);
  });

  test("--no-worktree setup installs none of the worktree files", () => {
    const result = setup(["--host", "claude-code", "--no-worktree", "--non-interactive", "--authorize"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    for (const path of [...WORKTREE_FILES, ".claude/worktrees", ".claude/skills/setup-worktree"]) {
      assert.equal(existsSync(join(root, path)), false, path);
    }
    assert.deepEqual(readJson(".agentic-toolkit/local.json"), { host: "claude-code" });
    assert.doesNotMatch(result.stdout, /bootstrap/);
  });

  test("--no-worktree stops when a deselected worktree file was deleted by hand", () => {
    assert.equal(setup(["--host", "claude-code", "--non-interactive", "--authorize"]).status, 0);
    rmSync(join(root, ".agentic-toolkit/bin/worktree.ts"));
    const result = setup(["--host", "claude-code", "--no-worktree", "--non-interactive", "--authorize"]);
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stdout, /^approval or resolution required: managed file is missing; refusing to recreate without resolution: \.agentic-toolkit\/bin\/worktree\.ts$/m);
  });

  test("worktree flags with --no-worktree are rejected before writes", () => {
    for (const flags of [["--worktree-location", "home"], ["--worktree-base", join(scratch, "wt")], ["--include-optional", "setup-worktree"]]) {
      const result = setup(["--host", "claude-code", "--no-worktree", ...flags, "--non-interactive", "--authorize"]);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /argument --no-worktree: not allowed/);
      assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
    }
  });

  test("an unknown location is a usage error", () => {
    const result = setup(["--include-optional", "setup-worktree", "--worktree-location", "nearby"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /invalid choice: 'nearby'/);
  });

  test("repo location installs managed script and config plus a self-ignoring, unrecorded .gitignore", () => {
    for (const host of HOSTS) {
      rmSync(root, { recursive: true, force: true });
      execFileSync("git", ["init", "-q", "-b", "main", root]);
      const dir = loadProfile(host).worktreesDir;
      const result = setup(["--host", host, "--include-optional", "setup-worktree", "--non-interactive", "--authorize"]);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(readFileSync(join(root, dir, "worktrees/.gitignore"), "utf8"), "*\n");
      assert.equal(git("check-ignore", "-q", "--", `${dir}/worktrees/some-task`).status, 0, host);
      assert.equal(git("check-ignore", "-q", "--", `${dir}/worktrees/.gitignore`).status, 0, "self-ignoring");
      assert.deepEqual(readJson(".agentic-toolkit/local.json"), { host, worktree_location: "repo", worktree_base: null });
      const record = readJson(".agentic-toolkit/managed.json");
      for (const path of WORKTREE_FILES) assert.ok(path in record.files, path);
      assert.equal(`${dir}/worktrees/.gitignore` in record.files, false, "personal ignore file stays out of the shared record");
      assert.ok(readFileSync(join(root, ".agentic-toolkit/bin/worktree.ts")).equals(
        readFileSync(fileURLToPath(new URL("../core/bin/worktree.ts", import.meta.url))),
      ));
      assert.match(result.stdout, /Worktree location: repo \(/);
    }
  });

  test("home location stores the choice and installs no in-repository ignore file", () => {
    const result = setup(["--host", "codex-cli", "--include-optional", "setup-worktree", "--worktree-location", "home", "--non-interactive", "--authorize"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(readJson(".agentic-toolkit/local.json"), { host: "codex-cli", worktree_location: "home", worktree_base: null });
    assert.equal(existsSync(join(root, ".codex/worktrees")), false);
    assert.ok(result.stdout.includes(`Worktree location: home (${join(home, ".agentic-toolkit/workspaces/project")}/<slug>)`));
    assert.equal(existsSync(join(home, ".agentic-toolkit")), false, "setup creates no worktree directory");
  });

  test("--worktree-base alone selects the custom location", () => {
    const base = join(scratch, "custom");
    const result = setup(["--host", "claude-code", "--include-optional", "setup-worktree", "--worktree-base", base, "--non-interactive", "--authorize"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(readJson(".agentic-toolkit/local.json"), { host: "claude-code", worktree_location: "custom", worktree_base: base });
    assert.equal(existsSync(base), false);
  });

  test("--worktree-base with a non-custom location is rejected", () => {
    const result = setup([
      "--host", "claude-code", "--include-optional", "setup-worktree", "--worktree-location", "repo",
      "--worktree-base", join(scratch, "custom"), "--non-interactive",
    ]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /applies only to --worktree-location custom/);
  });

  test("an existing different worktree .gitignore requires a hash-bound approval", () => {
    mkdirSync(join(root, ".claude/worktrees"), { recursive: true });
    writeFileSync(join(root, ".claude/worktrees/.gitignore"), "keep\n");
    const args = ["--host", "claude-code", "--include-optional", "setup-worktree", "--non-interactive", "--authorize"];
    const refused = setup(args);
    assert.equal(refused.status, 2);
    assert.match(refused.stdout, /existing unowned file requires approval: \.claude\/worktrees\/\.gitignore/);
    assert.equal(readFileSync(join(root, ".claude/worktrees/.gitignore"), "utf8"), "keep\n");
    assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
    const approval = `.claude/worktrees/.gitignore=${sha256(Buffer.from("keep\n"))}:${sha256(Buffer.from("*\n"))}`;
    const approved = setup([...args, "--approve-change", approval]);
    assert.equal(approved.status, 0, approved.stderr + approved.stdout);
    assert.equal(readFileSync(join(root, ".claude/worktrees/.gitignore"), "utf8"), "*\n");
  });

  test("rerun with unchanged settings writes nothing new and needs no approval", () => {
    const args = ["--host", "claude-code", "--include-optional", "setup-worktree", "--non-interactive", "--authorize"];
    assert.equal(setup(args).status, 0);
    const second = setup(args);
    assert.equal(second.status, 0, second.stderr + second.stdout);
    assert.match(second.stdout, /^Nothing to change: \d+ managed files are current\.$/m);
    assert.equal(readFileSync(join(root, ".claude/worktrees/.gitignore"), "utf8"), "*\n");
    assert.doesNotMatch(second.stdout, /^(create|update):/m);
  });
});

describe("bootstrap confirmation", () => {
  const OPTIONAL = ["--host", "claude-code", "--include-optional", "setup-worktree"];
  const MARKER_COMMAND = "bun -e \"require('fs').writeFileSync('command-ran.txt', 'x')\"";

  beforeEach(() => {
    writeFileSync(join(root, "bun.lock"), "lock\n");
    writeFileSync(join(root, ".env"), "SECRET=1\n");
  });

  test("interactive acceptance stores the detected proposal and runs nothing", () => {
    // mode (blank = single), location (blank = repo), accept proposal, no details, apply
    const result = setup(OPTIONAL, "\n\ny\nn\ny\n");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /Worktree bootstrap proposal \(detected in the repository\):\n {2}copy: \.env\n {2}commands: bun install\n/);
    assert.deepEqual(readJson(".agentic-toolkit/worktree.json"), { copy: [".env"], commands: ["bun install"] });
    assert.equal(existsSync(join(root, "node_modules")), false);
    assert.equal(git("worktree", "list", "--porcelain").stdout.split("\n\n").filter(Boolean).length, 1);
    assert.doesNotMatch(readFileSync(join(root, ".agentic-toolkit/managed.json"), "utf8"), /SECRET/);
  });

  test("declining stores no bootstrap steps", () => {
    const result = setup(OPTIONAL, "\n\nn\nn\ny\n");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(readJson(".agentic-toolkit/worktree.json"), { copy: [], commands: [] });
  });

  test("edited steps are stored exactly and never executed by setup", () => {
    const result = setup(OPTIONAL, `\n\ne\n.env, config/local.json\n${MARKER_COMMAND}\n\nn\ny\n`);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(readJson(".agentic-toolkit/worktree.json"), { copy: [".env", "config/local.json"], commands: [MARKER_COMMAND] });
    assert.equal(existsSync(join(root, "command-ran.txt")), false);
  });

  test("invalid edited steps stop before writes", () => {
    const result = setup(OPTIONAL, "\n\ne\n../outside\n\n");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /relative POSIX file paths/);
    assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
  });

  test("cancelling the operation stores nothing", () => {
    const result = setup(OPTIONAL, "\n\ny\nn\nn\n");
    assert.equal(result.status, 2);
    assert.match(result.stdout, /Cancelled; no target files written\./);
    assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
  });

  test("non-interactive setup does not store unconfirmed detected steps", () => {
    const result = setup([...OPTIONAL, "--non-interactive", "--authorize"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /not stored without confirmation/);
    assert.deepEqual(readJson(".agentic-toolkit/worktree.json"), { copy: [], commands: [] });
  });

  test("an existing configuration is kept without a question", () => {
    assert.equal(setup(OPTIONAL, "\n\ny\nn\ny\n").status, 0);
    writeFileSync(join(root, "pnpm-lock.yaml"), "lock\n");
    const keep = /Worktree bootstrap: keeping \.agentic-toolkit\/worktree\.json \(copy: \.env; commands: bun install\)/;
    const nonInteractive = setup([...OPTIONAL, "--non-interactive", "--authorize"]);
    assert.equal(nonInteractive.status, 0, nonInteractive.stderr + nonInteractive.stdout);
    assert.match(nonInteractive.stdout, keep);
    // interactive: saved location and existing configuration are reused; no question at all
    const interactive = setup(OPTIONAL, "");
    assert.equal(interactive.status, 0, interactive.stderr + interactive.stdout);
    assert.match(interactive.stdout, keep);
    assert.doesNotMatch(interactive.stdout, /Prepare new working copies with these steps|\? \[y/);
    assert.match(interactive.stdout, /Nothing to change: \d+ managed files are current\./);
    assert.deepEqual(readJson(".agentic-toolkit/worktree.json"), { copy: [".env"], commands: ["bun install"] });
  });

  test("each bootstrap flag replaces only its own list", () => {
    const first = setup([...OPTIONAL, "--non-interactive", "--authorize", "--worktree-command", "npm ci"]);
    assert.equal(first.status, 0, first.stderr + first.stdout);
    assert.deepEqual(readJson(".agentic-toolkit/worktree.json"), { copy: [], commands: ["npm ci"] }, "detected .env is not stored unconfirmed");
    // The changed managed worktree.json and the record need hash-bound approvals
    // (unchanged approval rules); both are read from one preview and approved together.
    const flags = [...OPTIONAL, "--worktree-copy", ".env", "--non-interactive", "--authorize"];
    const approvalFor = (output, path) => {
      const escaped = path.replace(/[./]/g, "\\$&");
      const match = new RegExp(`approval required: ${escaped}\\n[\\s\\S]*?before_sha256=(\\w+)\\n {2}after_sha256=(\\w+)`).exec(output);
      assert.ok(match, `diff hashes shown for ${path}`);
      return ["--approve-change", `${path}=${match[1]}:${match[2]}`];
    };
    const preview = setup(flags);
    assert.equal(preview.status, 2);
    const second = setup([
      ...flags,
      ...approvalFor(preview.stdout, ".agentic-toolkit/worktree.json"),
      ...approvalFor(preview.stdout, ".agentic-toolkit/managed.json"),
    ]);
    assert.equal(second.status, 0, second.stderr + second.stdout);
    assert.deepEqual(readJson(".agentic-toolkit/worktree.json"), { copy: [".env"], commands: ["npm ci"] });
  });

  test("an interactive --worktree-command change completes in one approval round", () => {
    assert.equal(setup([...OPTIONAL, "--non-interactive", "--authorize"]).status, 0);
    // worktree.json diff, record diff, apply
    const result = setup([...OPTIONAL, "--worktree-command", "npm ci"], "y\ny\ny\n");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const configQuestion = result.stdout.indexOf("Approve this exact diff for .agentic-toolkit/worktree.json?");
    const recordQuestion = result.stdout.indexOf("Approve this exact diff for .agentic-toolkit/managed.json?");
    assert.ok(configQuestion >= 0 && recordQuestion > configQuestion, "worktree.json first, record last");
    assert.deepEqual(readJson(".agentic-toolkit/worktree.json"), { copy: [], commands: ["npm ci"] });
    const record = readJson(".agentic-toolkit/managed.json");
    assert.equal(record.files[".agentic-toolkit/worktree.json"].output_sha256, sha256(readFileSync(join(root, ".agentic-toolkit/worktree.json"))));
    const rerun = setup(OPTIONAL, "");
    assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
    assert.match(rerun.stdout, /Nothing to change/);
  });
});
