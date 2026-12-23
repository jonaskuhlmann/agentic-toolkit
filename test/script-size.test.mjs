// No script has more than 500 lines; test files do not count.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const LIMIT = 500;
/** To be split with the installer; then this list is empty. */
const EXCEPTIONS = ["bin/agentic-toolkit.mjs", "lib/managed-state.mjs"];

const lineCount = (path) => readFileSync(join(TOOLKIT, path), "utf8").replace(/\n$/, "").split("\n").length;

test("no script has more than 500 lines", () => {
  const scripts = ["bin", "lib", "core/bin"].flatMap((folder) =>
    readdirSync(join(TOOLKIT, folder), { recursive: true }).filter((name) => /\.(mjs|ts)$/.test(name)).map((name) => `${folder}/${name}`));
  assert.ok(scripts.includes("core/bin/task.ts"), "scripts found");
  assert.deepEqual(scripts.filter((path) => lineCount(path) > LIMIT).sort(), EXCEPTIONS);
});
