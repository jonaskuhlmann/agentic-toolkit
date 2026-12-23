// The scan for calls of the removed Node scripts: what it names and what it leaves alone.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { loadProfile } from "../lib/profiles.ts";
import { describeOldCalls, findOldCalls } from "../lib/setup/old-calls.ts";

let root;
const profile = loadProfile("claude-code");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agentic-toolkit-old-calls-"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

const scan = (record = new Map()) => findOldCalls(root, profile, record);

describe("old calls", () => {
  test("a target without any of the folders yields nothing", () => {
    assert.deepEqual(scan(), []);
    assert.equal(describeOldCalls([]), "");
  });

  test("calls are found in CLAUDE.md, AGENTS.md, skills (also in subfolders) and roles", () => {
    put("CLAUDE.md", "a\nnode .agentic-toolkit/bin/task.mjs status\n");
    put("AGENTS.md", "node  .agentic-toolkit/bin/worktree.mjs list\n");
    put(".claude/skills/own/references/deep/notes.md", "run `node .agentic-toolkit/bin/workspace.mjs sync`\n");
    put(".claude/agents/reviewer.md", "\n\nnode .agentic-toolkit/bin/task.mjs check\n");
    assert.deepEqual(scan(), [
      { file: "CLAUDE.md", line: 2, script: "task", nodeCall: true },
      { file: "AGENTS.md", line: 1, script: "worktree", nodeCall: true },
      { file: ".claude/skills/own/references/deep/notes.md", line: 1, script: "workspace", nodeCall: true },
      { file: ".claude/agents/reviewer.md", line: 3, script: "task", nodeCall: true },
    ]);
  });

  test("the notice text names file, line and the new call", () => {
    put("CLAUDE.md", "x\nx\nx\nx\nx\nx\nx\nx\nx\nx\nx\nx\nx\nnode .agentic-toolkit/bin/workspace.mjs\n");
    assert.equal(
      describeOldCalls(scan()),
      "CLAUDE.md:14 still calls node .agentic-toolkit/bin/workspace.mjs; use bun .agentic-toolkit/bin/workspace.ts\n",
    );
  });

  test("several calls are each reported once; the same call twice in a line is one", () => {
    put("CLAUDE.md", "node .agentic-toolkit/bin/task.mjs a && node .agentic-toolkit/bin/workspace.mjs b; node .agentic-toolkit/bin/task.mjs c\nnode .agentic-toolkit/bin/task.mjs\n");
    assert.deepEqual(scan().map(({ line, script }) => `${line}:${script}`), ["1:task", "1:workspace", "2:task"]);
  });

  test("the path without a plain node call is named, too, with its own wording", () => {
    put("CLAUDE.md", [
      "The script .agentic-toolkit/bin/task.mjs prints the state.",
      "node ./.agentic-toolkit/bin/task.mjs",
      'node "$ROOT/.agentic-toolkit/bin/worktree.mjs"',
      "See .agentic-toolkit/bin/task.mjs: node .agentic-toolkit/bin/task.mjs",
    ].join("\n"));
    assert.equal(describeOldCalls(scan()), [
      "CLAUDE.md:1 still names .agentic-toolkit/bin/task.mjs; use bun .agentic-toolkit/bin/task.ts",
      "CLAUDE.md:2 still names .agentic-toolkit/bin/task.mjs; use bun .agentic-toolkit/bin/task.ts",
      "CLAUDE.md:3 still names .agentic-toolkit/bin/worktree.mjs; use bun .agentic-toolkit/bin/worktree.ts",
      "CLAUDE.md:4 still calls node .agentic-toolkit/bin/task.mjs; use bun .agentic-toolkit/bin/task.ts",
      "",
    ].join("\n"));
  });

  test("new calls and other files produce nothing", () => {
    put("CLAUDE.md", [
      "bun .agentic-toolkit/bin/task.ts",
      "node .agentic-toolkit/bin/task.mjsx and node .agentic-toolkit/bin/other.mjs",
      "node scripts/task.mjs",
    ].join("\n"));
    assert.deepEqual(scan(), []);
  });

  test("files listed in managed.json are left out", () => {
    put(".claude/skills/shipped/SKILL.md", "node .agentic-toolkit/bin/task.mjs\n");
    put(".claude/skills/own/SKILL.md", "node .agentic-toolkit/bin/task.mjs\n");
    const record = new Map([[".claude/skills/shipped/SKILL.md", { profile_id: "claude-code", output_sha256: "0".repeat(64) }]]);
    assert.deepEqual(scan(record).map((call) => call.file), [".claude/skills/own/SKILL.md"]);
  });

  test("symlinks, binary files and unreadable entries do not break the scan", () => {
    put("outside/real.md", "node .agentic-toolkit/bin/task.mjs\n");
    mkdirSync(join(root, ".claude/skills"), { recursive: true });
    symlinkSync(join(root, "outside"), join(root, ".claude/skills/linked-dir"), "dir");
    symlinkSync(join(root, "outside/real.md"), join(root, ".claude/skills/linked.md"));
    symlinkSync(join(root, "missing"), join(root, ".claude/skills/dangling"));
    symlinkSync(join(root, "outside/real.md"), join(root, "AGENTS.md"));
    writeFileSync(join(root, ".claude/skills/blob.bin"), Buffer.from([0, 1, 2, ...Buffer.from("node .agentic-toolkit/bin/task.mjs")]));
    mkdirSync(join(root, "CLAUDE.md"));
    assert.deepEqual(scan(), []);
  });
});
