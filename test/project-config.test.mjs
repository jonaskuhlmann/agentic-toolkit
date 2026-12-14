// Team settings in .agentic-toolkit/project.json (documentation-repo-team-setup-config,
// Phase 2): the validator, the fail-closed reader and the installed worktree script's
// host lookup.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { InvalidRecord } from "../lib/managed-state.mjs";
import {
  PROJECT_CONFIG_PATH,
  projectFor,
  projectOutputs,
  readProject,
  serializeProject,
  validateProject,
} from "../lib/project-config.mjs";
import { git, gitEnv } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));
const VALID = Object.freeze({ schema_version: 1, hosts: ["claude-code"], skills: ["setup-worktree"], branch_prefix: "" });

let scratch;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-project-")));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function writeProject(root, text) {
  mkdirSync(join(root, ".agentic-toolkit"), { recursive: true });
  writeFileSync(join(root, ...PROJECT_CONFIG_PATH.split("/")), text);
}

test("validateProject accepts the documented shape and normalizes the skill order", () => {
  assert.deepEqual(validateProject(VALID), VALID);
  assert.deepEqual(validateProject({ ...VALID, branch_prefix: "feature/" }).branch_prefix, "feature/");
  assert.deepEqual(validateProject({ ...VALID, skills: [] }).skills, []);
  assert.equal(
    serializeProject(VALID).toString("utf8"),
    '{\n  "schema_version": 1,\n  "hosts": [\n    "claude-code"\n  ],\n  "skills": [\n    "setup-worktree"\n  ],\n  "branch_prefix": ""\n}\n',
  );
  assert.deepEqual([...projectOutputs(VALID).keys()], [PROJECT_CONFIG_PATH]);
});

test("validateProject requires exactly the documented keys", () => {
  const { branch_prefix: _, ...missing } = VALID;
  assert.throws(() => validateProject(missing), { name: "InvalidRecord", message: /exactly the fields branch_prefix, hosts, schema_version, skills/ });
  assert.throws(() => validateProject({ ...VALID, branch_policy: "main" }), /exactly the fields/);
  assert.throws(() => validateProject([]), /must be an object/);
  assert.throws(() => validateProject(null), /must be an object/);
  assert.throws(() => validateProject({ ...VALID, schema_version: 2 }), /schema_version must be 1/);
});

test("validateProject allows exactly one known host", () => {
  for (const hosts of [[], ["claude-code", "codex-cli"], ["unknown-host"], "claude-code", [1]]) {
    assert.throws(() => validateProject({ ...VALID, hosts }), { name: "InvalidRecord", message: /hosts must list exactly one host/ }, JSON.stringify(hosts));
  }
  for (const host of ["claude-code", "codex-cli", "copilot-vscode"]) assert.deepEqual(validateProject({ ...VALID, hosts: [host] }).hosts, [host]);
});

test("validateProject rejects unknown, duplicate and malformed optional skills and invalid prefixes", () => {
  assert.throws(() => validateProject({ ...VALID, skills: ["create-task"] }), /unknown optional skills for claude-code: create-task/);
  assert.throws(() => validateProject({ ...VALID, skills: ["setup-worktree", "setup-worktree"] }), /skills must be unique/);
  assert.throws(() => validateProject({ ...VALID, skills: "setup-worktree" }), /skills must be a list/);
  assert.throws(() => validateProject({ ...VALID, skills: [""] }), /skills must be a list/);
  for (const prefix of ["feature branch/", "-x", "a..b", "bad~", null, 3]) {
    assert.throws(() => validateProject({ ...VALID, branch_prefix: prefix }), /branch_prefix must be empty or form a valid branch name/, String(prefix));
  }
});

test("projectFor keeps the previous branch prefix", () => {
  assert.equal(projectFor("codex-cli", ["setup-worktree"]).branch_prefix, "");
  assert.deepEqual(projectFor("codex-cli", ["setup-worktree", "setup-worktree"], { ...VALID, branch_prefix: "task/" }), {
    schema_version: 1, hosts: ["codex-cli"], skills: ["setup-worktree"], branch_prefix: "task/",
  });
});

test("readProject returns null when absent and fails closed on malformed or invalid files", () => {
  const root = join(scratch, "repo");
  mkdirSync(root);
  assert.equal(readProject(root), null);
  writeProject(root, `${JSON.stringify(VALID)}\n`);
  assert.deepEqual(readProject(root), VALID);
  writeProject(root, "{ not json");
  assert.throws(() => readProject(root), (error) => error instanceof InvalidRecord && /^cannot read \.agentic-toolkit\/project\.json: /.test(error.message));
  writeProject(root, '{"schema_version": 1, "schema_version": 1, "hosts": ["claude-code"], "skills": [], "branch_prefix": ""}');
  assert.throws(() => readProject(root), (error) => error instanceof InvalidRecord && /project\.json/.test(error.message));
  writeProject(root, `${JSON.stringify({ ...VALID, hosts: ["nope"] })}\n`);
  assert.throws(() => readProject(root), { name: "InvalidRecord", message: /^\.agentic-toolkit\/project\.json: team settings hosts must list exactly one host/ });
  rmSync(join(root, ".agentic-toolkit"), { recursive: true });
  mkdirSync(join(root, ".agentic-toolkit"));
  writeFileSync(join(scratch, "elsewhere.json"), `${JSON.stringify(VALID)}\n`);
  symlinkSync(join(scratch, "elsewhere.json"), join(root, ...PROJECT_CONFIG_PATH.split("/")));
  assert.throws(() => readProject(root), /must be a regular file/);
});

test("the installed worktree script takes the in-repository host directory from project.json", () => {
  const home = join(scratch, "home");
  mkdirSync(home);
  const env = gitEnv(home);
  const root = join(scratch, "project");
  git(scratch, ["init", "-q", "-b", "main", root], env);
  writeFileSync(join(root, "tracked.txt"), "committed\n");
  git(root, ["add", "-A"], env);
  git(root, ["commit", "-q", "-m", "initial"], env);
  const install = spawnSync(process.execPath, [BIN, root, "--operation", "setup", "--host", "claude-code", "--worktree-location", "repo",
    "--non-interactive", "--authorize"], { encoding: "utf8", env });
  assert.equal(install.status, 0, install.stderr + install.stdout);
  const run = () => spawnSync(process.execPath, [join(root, ".agentic-toolkit/bin/worktree.mjs"), "preview", "--dry-run"], { cwd: root, encoding: "utf8", env });
  const fallback = run();
  assert.equal(fallback.status, 0, fallback.stderr + fallback.stdout);
  assert.match(fallback.stdout, /^worktree: .*\/\.claude\/worktrees\/preview$/m, "1.1.0: host from local.json");
  writeProject(root, `${JSON.stringify({ ...VALID, hosts: ["codex-cli"] })}\n`);
  // setup installs this self-ignoring file for the team host
  mkdirSync(join(root, ".codex", "worktrees"), { recursive: true });
  writeFileSync(join(root, ".codex", "worktrees", ".gitignore"), "*\n");
  const team = run();
  assert.equal(team.status, 0, team.stderr + team.stdout);
  assert.match(team.stdout, /^worktree: .*\/\.codex\/worktrees\/preview$/m, "project.json wins over local.json");
  writeProject(root, `${JSON.stringify({ ...VALID, hosts: [] })}\n`);
  const invalid = run();
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /project\.json must list exactly one host in hosts/);
});
