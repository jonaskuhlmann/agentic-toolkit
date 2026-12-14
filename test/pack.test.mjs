// Package content must equal the allow-list in package.json "files" (PRD R5).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const PACKAGE = JSON.parse(readFileSync(join(TOOLKIT, "package.json"), "utf8"));

function listTree(directory) {
  const result = [];
  for (const entry of readdirSync(join(TOOLKIT, directory), { withFileTypes: true })) {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) result.push(...listTree(relative));
    else result.push(relative);
  }
  return result;
}

// npm always packs README files of directories it includes, so each host's
// profile README (cited format evidence and limits) ships next to profile.json.
function expectedFiles() {
  const profiles = readdirSync(join(TOOLKIT, "profiles"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => [`profiles/${entry.name}/profile.json`, `profiles/${entry.name}/README.md`]);
  return [...listTree("bin"), ...listTree("lib"), ...listTree("core"), ...profiles, "README.md", "LICENSE", "NOTICE", "package.json"].sort();
}

test("package.json declares identity, engines and no dependencies", () => {
  assert.equal(PACKAGE.name, "agentic-toolkit");
  assert.equal(PACKAGE.private, true);
  assert.equal(PACKAGE.license, "Apache-2.0");
  assert.match(PACKAGE.repository?.url ?? "", /github\.com\/[^/]+\/agentic-toolkit\.git$/);
  assert.equal(PACKAGE.engines?.node, ">=22");
  assert.match(PACKAGE.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(PACKAGE.bin, { "agentic-toolkit": "bin/agentic-toolkit.mjs" });
  assert.deepEqual(PACKAGE.files, ["bin/", "lib/", "core/", "profiles/*/profile.json", "README.md", "NOTICE"]);
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies", "bundleDependencies", "bundledDependencies"]) {
    assert.equal(PACKAGE[field], undefined, field);
  }
});

test("npm pack --dry-run lists exactly the allow-listed paths", () => {
  const stdout = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts", "--offline"], {
    cwd: TOOLKIT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, npm_config_update_notifier: "false" },
  });
  const [report] = JSON.parse(stdout);
  const packed = report.files.map((file) => file.path).sort();
  assert.deepEqual(packed, expectedFiles());
  for (const path of packed) {
    assert.doesNotMatch(path, /^(test|tests|scripts|docs)\/|(^|\/)__pycache__\/|\.py$|^profiles\/[^/]+\/files\//, path);
  }
});
