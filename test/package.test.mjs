// Package identity. Installs come straight from the Git repository; nothing is packed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const PACKAGE = JSON.parse(readFileSync(join(TOOLKIT, "package.json"), "utf8"));

test("package.json declares identity, engines and no dependencies", () => {
  assert.equal(PACKAGE.name, "agentic-toolkit");
  assert.equal(PACKAGE.private, true);
  assert.equal(PACKAGE.license, "Apache-2.0");
  assert.match(PACKAGE.repository?.url ?? "", /github\.com\/[^/]+\/agentic-toolkit\.git$/);
  assert.deepEqual(PACKAGE.engines, { bun: ">=1.3.3" });
  assert.deepEqual(PACKAGE.scripts, { test: "bun test --timeout 60000" });
  assert.match(PACKAGE.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(PACKAGE.bin, { "agentic-toolkit": "bin/agentic-toolkit.mjs" });
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies", "bundleDependencies", "bundledDependencies"]) {
    assert.equal(PACKAGE[field], undefined, field);
  }
});
