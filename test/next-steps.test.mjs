import { test } from "node:test";
import assert from "node:assert/strict";
import { renderNextSteps } from "../lib/next-steps.mjs";

test("a source repository cloned and switched to own in one run gets one worktree step", () => {
  const text = renderNextSteps({
    root: "/w/repos/team-docs",
    host: "claude-code",
    workspaceRoot: "/w",
    worktree: true,
    primaryName: "team-docs",
    primaryRole: "documentation",
    newSources: ["lib-ref", "product-a", "lib-ref"],
  });
  const steps = (name) => text.split("\n").filter((line) => line.includes(`--repo ${name} `));
  assert.equal(steps("lib-ref").length, 1, text);
  assert.equal(steps("product-a").length, 1, text);
});

test("root layout or a custom index_file adds a hint to adjust the orientation file", () => {
  const base = { host: "claude-code", worktree: true, primaryName: "team-docs", primaryRole: "documentation" };
  const rootLayout = renderNextSteps({ ...base, root: "/w", workspaceRoot: "/w" });
  assert.match(rootLayout, /orientation file .*separate layout.*root layout/);
  const custom = renderNextSteps({ ...base, root: "/w/repos/team-docs", workspaceRoot: "/w", indexFile: "MAP.md" });
  assert.match(custom, /orientation file .*map name MAP\.md/);
  const plain = renderNextSteps({ ...base, root: "/w/repos/team-docs", workspaceRoot: "/w" });
  assert.doesNotMatch(plain, /orientation file/);
});
