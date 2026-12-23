// Review preview: unified diff hunks ordered like Python difflib and git diff.
import assert from "node:assert/strict";
import { test } from "node:test";

import { previewWrite, summarizeNewFiles, unifiedDiff } from "../lib/preview.mjs";

// Expected diffs were produced with Python 3 difflib.unified_diff(a.splitlines(True),
// b.splitlines(True), fromfile="a/f", tofile="b/f") on 12 November 2026.
const DIFFLIB_FIXTURES = {
  replace: {
    before: "a\nb\nc\nd\ne\n",
    after: "a\nb\nC\nd\ne\n",
    diff: "--- a/f\n+++ b/f\n@@ -1,5 +1,5 @@\n a\n b\n-c\n+C\n d\n e\n",
  },
  mixed: {
    before: "one\ntwo\nthree\nfour\nfive\nsix\n",
    after: "one\nTWO\nTHREE\nextra\nfour\nsix\nseven\n",
    diff: "--- a/f\n+++ b/f\n@@ -1,6 +1,7 @@\n one\n-two\n-three\n+TWO\n+THREE\n+extra\n four\n-five\n six\n+seven\n",
  },
  insert: {
    before: "a\nb\nc\n",
    after: "a\nb\nnew\nc\n",
    diff: "--- a/f\n+++ b/f\n@@ -1,3 +1,4 @@\n a\n b\n+new\n c\n",
  },
  delete: {
    before: "a\nb\nc\nd\n",
    after: "a\nd\n",
    diff: "--- a/f\n+++ b/f\n@@ -1,4 +1,2 @@\n a\n-b\n-c\n d\n",
  },
  "two hunks": {
    before: Array.from({ length: 20 }, (_, index) => `l${index + 1}\n`).join(""),
    after: Array.from({ length: 20 }, (_, index) => ([2, 18].includes(index + 1) ? `L${index + 1}\n` : `l${index + 1}\n`)).join(""),
    diff: "--- a/f\n+++ b/f\n@@ -1,5 +1,5 @@\n l1\n-l2\n+L2\n l3\n l4\n l5\n@@ -15,6 +15,6 @@\n l15\n l16\n l17\n-l18\n+L18\n l19\n l20\n",
  },
  "replace at start": {
    before: "old1\nold2\nkeep\n",
    after: "new1\nkeep\n",
    diff: "--- a/f\n+++ b/f\n@@ -1,3 +1,2 @@\n-old1\n-old2\n+new1\n keep\n",
  },
  "from empty": {
    before: "",
    after: "x\n",
    diff: "--- a/f\n+++ b/f\n@@ -0,0 +1 @@\n+x\n",
  },
  "to empty": {
    before: "a\n",
    after: "",
    diff: "--- a/f\n+++ b/f\n@@ -1 +0,0 @@\n-a\n",
  },
};

for (const [name, fixture] of Object.entries(DIFFLIB_FIXTURES)) {
  test(`unified diff matches difflib: ${name}`, () => {
    assert.equal(unifiedDiff(fixture.before, fixture.after, "a/f", "b/f"), fixture.diff);
  });
}

test("identical content produces no diff", () => {
  assert.equal(unifiedDiff("a\nb\n", "a\nb\n", "a/f", "b/f"), "");
});

test("removed lines precede added lines in every change block", () => {
  const before = Array.from({ length: 30 }, (_, index) => `line ${index}\n`).join("");
  const after = before.replace("line 3\n", "changed 3\nadded\n").replace("line 20\n", "changed 20\n");
  const lines = unifiedDiff(before, after, "a/f", "b/f").split("\n");
  for (let index = 1; index < lines.length; index += 1) {
    assert.ok(!(lines[index - 1].startsWith("+") && !lines[index - 1].startsWith("+++") && lines[index].startsWith("-")),
      `added line before removed line at ${index}`);
  }
});

function capture(...args) {
  let text = "";
  previewWrite((chunk) => { text += chunk; }, ...args);
  return text;
}

test("preview prints hashes only for files that change", () => {
  const same = Buffer.from("same\n");
  assert.equal(capture("f", same, Buffer.from(same), "unchanged"), "unchanged: f\n");
  assert.equal(capture("f", same, null, "create"), "create: f\n");
  const changed = capture("f", Buffer.from("new\n"), Buffer.from("old\n"), "update");
  assert.match(changed, /^update: f\n--- a\/f\n\+\+\+ b\/f\n@@ -1 \+1 @@\n-old\n\+new\n/);
  assert.match(changed, /^ {2}before_sha256=[0-9a-f]{64}$/m);
  assert.match(changed, /^ {2}after_sha256=[0-9a-f]{64}$/m);
});

test("summarizeNewFiles counts new files by area in plain words", () => {
  const writes = [
    ...["a", "b", "c"].flatMap((name) => [`.claude/skills/${name}/SKILL.md`, `.claude/skills/${name}/references/x.md`]),
    ".claude/agents/one.md", ".claude/agents/two.md",
    ".claude/settings.json", ".agentic-toolkit/managed.json",
    ".agentic-toolkit/bin/task.ts",
    "team/README.md",
  ].map((destination) => ({ destination }));
  assert.equal(summarizeNewFiles(writes), "3 skills, 2 roles, 2 settings files, 1 script, 1 other file");
  assert.equal(summarizeNewFiles([]), "");
});

test("summarizeNewFiles counts a script once, with its modules and shared/", () => {
  const writes = ["task.ts", "task/bind.ts", "shared/git.ts"].map((file) => ({ destination: `.agentic-toolkit/bin/${file}` }));
  assert.equal(summarizeNewFiles(writes), "1 script");
});
