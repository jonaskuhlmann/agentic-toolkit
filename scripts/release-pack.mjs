#!/usr/bin/env node
// Release check: build the npm pack tarball and its SHA-256 checksum file.
// Builds local files only; it never publishes, uploads or sends anything.
// Customer release stays a separate, explicitly approved gate.
//
// usage: node scripts/release-pack.mjs [--pack-destination DIR]
//        npm run release:pack [-- --pack-destination DIR]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));

function main(argv) {
  const { values } = parseArgs({ args: argv, options: { "pack-destination": { type: "string" } }, strict: true });
  const destination = resolve(values["pack-destination"] ?? TOOLKIT);
  mkdirSync(destination, { recursive: true });
  const stdout = execFileSync(
    "npm",
    ["pack", "--json", "--ignore-scripts", "--offline", "--pack-destination", destination],
    {
      cwd: TOOLKIT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      shell: process.platform === "win32",
      // No registry access: no update check, offline pack.
      env: { ...process.env, npm_config_update_notifier: "false" },
    },
  );
  const [report] = JSON.parse(stdout);
  const tarball = join(destination, basename(report.filename));
  const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");
  const checksum = `${tarball}.sha256`;
  // Same line format as sha256sum, so `sha256sum -c <file>.sha256` verifies it.
  writeFileSync(checksum, `${digest}  ${basename(tarball)}\n`, "utf8");
  process.stdout.write(
    `Packed ${report.name}@${report.version}: ${report.entryCount} files\n` +
      `tarball:  ${tarball}\nchecksum: ${checksum}\nsha256:   ${digest}\n` +
      "Nothing was published or sent; release to customers needs separate approval.\n",
  );
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`release-pack: ${error.message}\n`);
  process.exitCode = 1;
}
