// The runner behind `bun run test`: a red file, a crash and a file that ends early make the
// whole run fail, with the name of the file and its output.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const RUNNER = fileURLToPath(new URL("run-files.mjs", import.meta.url));
const FILES = {
  "green.test.mjs": 'import { test } from "node:test"; test("fine", () => {}); test("fine too", () => {});',
  "red.test.mjs": 'import { test } from "node:test"; test("wrong sum", () => { throw new Error("1 is not 2"); });',
  "crash.test.mjs": 'import { test } from "node:test"; test("gone", () => { console.log("last words"); process.kill(process.pid, "SIGKILL"); });',
  "early.test.mjs": 'import { test } from "node:test"; test("leaves", () => { process.exit(0); }); test("never runs", () => {});',
};

let folder;
before(() => {
  folder = mkdtempSync(join(tmpdir(), "agentic-toolkit-runner-"));
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(folder, name), text);
});
after(() => rmSync(folder, { recursive: true, force: true }));

const run = (files, env = {}) => spawnSync(process.execPath, [RUNNER, ...files], { cwd: folder, encoding: "utf8", env: { ...process.env, ...env } });

test("green files pass and their tests are counted", () => {
  const done = run(["green.test.mjs"]);
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.match(done.stdout, /^✓ green\.test\.mjs {2}2 pass/m);
  assert.match(done.stdout, /^Ran 2 tests across 1 files/m);
});

test("a red file, a crash, an early end and a missing file fail the run and are named with their output", () => {
  const done = run([...Object.keys(FILES), "missing.test.mjs"]);
  assert.equal(done.status, 1, done.stdout + done.stderr);
  assert.match(done.stdout, /^✗ red\.test\.mjs \(exit 1\)$/m);
  assert.match(done.stdout, /1 is not 2/);
  assert.match(done.stdout, /^✗ crash\.test\.mjs \(signal SIGKILL\)$/m);
  assert.match(done.stdout, /last words/);
  assert.match(done.stdout, /^✗ early\.test\.mjs \(ended without running its tests to the end\)$/m);
  assert.match(done.stdout, /^✗ missing\.test\.mjs \(exit 1\)$/m);
  assert.match(done.stdout, /^✓ green\.test\.mjs/m, "the other files still run");
  const failed = done.stdout.slice(done.stdout.indexOf("Failed files:"));
  assert.deepEqual([...failed.matchAll(/^ {2}(\w+)\.test/gm)].map(([, name]) => name).sort(), ["crash", "early", "missing", "red"]);
});

test("a wrong TEST_JOBS is refused", () => {
  assert.equal(run(["green.test.mjs"], { TEST_JOBS: "0" }).status, 2);
});
