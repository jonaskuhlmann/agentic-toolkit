// Release check: npm run release:pack builds the tarball and its .sha256 locally
// and publishes nothing (Phase 7). Outputs go to a temp directory only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const PACKAGE = JSON.parse(readFileSync(join(TOOLKIT, "package.json"), "utf8"));
const TARBALL = `agentic-toolkit-${PACKAGE.version}.tgz`;

test("package.json scripts run the tests and the local release pack only", () => {
  assert.deepEqual(PACKAGE.scripts, { test: "node --test", "release:pack": "node scripts/release-pack.mjs" });
  for (const hook of ["prepack", "postpack", "prepare", "prepublishOnly", "publish", "postpublish"]) {
    assert.equal(PACKAGE.scripts[hook], undefined, hook);
  }
});

test("release:pack writes the tarball and a matching sha256sum line to the destination", () => {
  const destination = mkdtempSync(join(tmpdir(), "agentic-toolkit-release-"));
  try {
    const before = readdirSync(TOOLKIT).sort();
    const stdout = execFileSync("npm", ["run", "--silent", "release:pack", "--", "--pack-destination", destination], {
      cwd: TOOLKIT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, npm_config_update_notifier: "false", npm_config_offline: "true" },
    });
    assert.deepEqual(readdirSync(destination).sort(), [TARBALL, `${TARBALL}.sha256`]);
    const digest = createHash("sha256").update(readFileSync(join(destination, TARBALL))).digest("hex");
    assert.equal(readFileSync(join(destination, `${TARBALL}.sha256`), "utf8"), `${digest}  ${TARBALL}\n`);
    assert.match(stdout, new RegExp(`sha256: +${digest}`));
    assert.match(stdout, /Nothing was published or sent/);
    assert.deepEqual(readdirSync(TOOLKIT).sort(), before, "nothing is written into the toolkit directory");
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});
