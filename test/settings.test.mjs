// Settings registry (documentation-repo-team-setup-config, Phase 3): every file in
// .agentic-toolkit/ with its owner, scope and validator; ok / missing / invalid
// states, the ignore check of personal settings, and the toolkit version drift.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { TOOLKIT_VERSION } from "../lib/managed-state.mjs";
import {
  SETTINGS,
  TEST_MANAGEMENT_PATH,
  compareVersions,
  describeSettingsFindings,
  inspectSettings,
  settingsFindings,
  validateTestManagement,
  versionDrift,
} from "../lib/settings.mjs";
import { git, gitEnv } from "./fixtures/workspace-repos.mjs";

const TEMPLATE = fileURLToPath(new URL(
  "../core/skills/create-test-plan/references/test_management_config_template.json", import.meta.url,
));

/** A confirmed config built from the create-test-plan template. */
function confirmedTestManagement() {
  const config = JSON.parse(readFileSync(TEMPLATE, "utf8"));
  return {
    ...config,
    system: "zephyr-scale",
    deployment: "cloud",
    jira_project: "ABC",
    issue_types: { test_case: null, bug: "Bug" },
    link_types: { tests: "Tests", bug_of_execution: null },
    step_statuses: { passed: "Pass", failed: "Fail", blocked: "Blocked" },
    confirmed_by: "Julian",
    confirmed_on: "2026-11-19",
  };
}

const PROJECT = { schema_version: 1, hosts: ["claude-code"], skills: ["setup-worktree"], branch_prefix: "" };
const WORKSPACE = (role) => ({ repositories: [{ name: "team-docs", url: "https://example.invalid/team-docs.git", branch: "main", role }] });

let scratch;
let root;
let env;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-settings-")));
  env = gitEnv(scratch);
  root = join(scratch, "repo");
  git(scratch, ["init", "-q", "-b", "main", root], env);
  mkdirSync(join(root, ".agentic-toolkit"));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const write = (path, value) => writeFileSync(join(root, ...path.split("/")), typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
const row = (path) => inspectSettings(root).find((item) => item.path === path);
const record = (files, version = TOOLKIT_VERSION) => write(".agentic-toolkit/managed.json", {
  schema_version: 1,
  toolkit_version: version,
  files: Object.fromEntries(files.map((path) => [path, { profile_id: "agentic-toolkit", output_sha256: "0".repeat(64) }])),
});

describe("registry", () => {
  test("knows every settings file with its owner and scope", () => {
    assert.deepEqual(SETTINGS.map(({ path, owner, scope }) => [path, owner, scope]), [
      [".agentic-toolkit/workspace.json", "installer", "shared"],
      [".agentic-toolkit/project.json", "installer", "shared"],
      [".agentic-toolkit/worktree.json", "installer", "shared"],
      [".agentic-toolkit/worktree-repos/*.json", "installer", "shared"],
      [".agentic-toolkit/test-management.json", "skill", "shared"],
      [".agentic-toolkit/workspace.lock.json", "script", "shared"],
      [".agentic-toolkit/local.json", "installer", "personal"],
    ]);
    assert.deepEqual(SETTINGS.filter((item) => item.optional).map((item) => item.path), [TEST_MANAGEMENT_PATH, ".agentic-toolkit/workspace.lock.json"]);
    assert.equal(SETTINGS.find((item) => item.path === TEST_MANAGEMENT_PATH).writer, "create-test-plan");
  });
});

describe("inspectSettings", () => {
  test("ok: valid shared files and an ignored personal file", () => {
    write(".agentic-toolkit/workspace.json", WORKSPACE("documentation"));
    write(".agentic-toolkit/project.json", PROJECT);
    write(".agentic-toolkit/worktree.json", { copy: [".env"], commands: ["npm ci"] });
    write(TEST_MANAGEMENT_PATH, confirmedTestManagement());
    write(".agentic-toolkit/workspace.lock.json", { schema_version: 1, locked_at: "2026-12-14T12:00:00+01:00", repositories: { "service-b": { branch: "main", commit: "c".repeat(40) } } });
    write(".gitignore", ".agentic-toolkit/local.json\n");
    write(".agentic-toolkit/local.json", { worktree_location: "workspace" });
    const rows = inspectSettings(root);
    assert.deepEqual(rows.map((item) => item.state), ["ok", "ok", "ok", "ok", "ok", "ok"]);
    assert.deepEqual(settingsFindings(rows), []);
    assert.equal(describeSettingsFindings(root), "");
  });

  test("missing: a finding only when required", () => {
    assert.deepEqual(inspectSettings(root).map((item) => item.state), ["missing", "missing", "missing", "missing", "missing", "missing"]);
    assert.deepEqual(settingsFindings(inspectSettings(root)), [], "a single repository without workspace files is normal");

    write(".agentic-toolkit/workspace.json", WORKSPACE("own"));
    assert.equal(row(".agentic-toolkit/project.json").required, false, "1.1.0 workspaces have no project.json");
    write(".agentic-toolkit/workspace.json", WORKSPACE("documentation"));
    assert.equal(row(".agentic-toolkit/project.json").required, true, "a documentation workspace needs its team settings");

    record([".agentic-toolkit/worktree.json"]);
    const findings = settingsFindings(inspectSettings(root)).map((item) => item.path);
    assert.deepEqual(findings, [".agentic-toolkit/project.json", ".agentic-toolkit/worktree.json"]);
    assert.equal(row(TEST_MANAGEMENT_PATH).required, false, "skill-owned and optional");
    assert.equal(row(".agentic-toolkit/workspace.lock.json").required, false, "script-owned and optional");
    assert.match(describeSettingsFindings(root), /^ {2}missing {1}\.agentic-toolkit\/worktree\.json \(written by the installer, shared, required\)$/m);
  });

  test("invalid: malformed JSON, failed validation, duplicate keys and symlinks", () => {
    write(".agentic-toolkit/workspace.json", "{ broken\n");
    write(".agentic-toolkit/project.json", { ...PROJECT, hosts: ["unknown-host"] });
    write(".agentic-toolkit/worktree.json", '{"copy": [], "copy": [], "commands": []}\n');
    symlinkSync(join(scratch, "elsewhere.json"), join(root, ...TEST_MANAGEMENT_PATH.split("/")));
    const rows = inspectSettings(root);
    assert.deepEqual(rows.slice(0, 4).map((item) => item.state), ["invalid", "invalid", "invalid", "invalid"]);
    assert.match(rows[1].detail, /hosts must list exactly one host/);
    assert.match(rows[2].detail, /duplicate/);
    assert.equal(rows[3].detail, "must be a regular file");
    assert.equal(settingsFindings(rows).length, 4);
  });

  test("invalid test-management.json names the broken key", () => {
    const cases = [
      [{ ...confirmedTestManagement(), deployment: "server" }, /deployment must be cloud or data-center/],
      [{ ...confirmedTestManagement(), confirmed_on: "19.11.2026" }, /confirmed_on must be a date YYYY-MM-DD/],
      [{ ...confirmedTestManagement(), schema_version: 2 }, /schema_version must be 1/],
      [{ ...confirmedTestManagement(), token: "secret" }, /requires exactly the fields/],
      [{ ...confirmedTestManagement(), step_statuses: { passed: "Pass", failed: "Fail" } }, /step_statuses requires exactly the fields passed, failed, blocked/],
      [{ ...confirmedTestManagement(), link_types: { tests: 3, bug_of_execution: null } }, /link_types\.tests must be a name or null/],
    ];
    for (const [config, pattern] of cases) {
      write(TEST_MANAGEMENT_PATH, config);
      const item = row(TEST_MANAGEMENT_PATH);
      assert.equal(item.state, "invalid", String(pattern));
      assert.match(item.detail, pattern);
    }
    const { schema_version: _, ...withoutVersion } = confirmedTestManagement();
    assert.throws(() => validateTestManagement(withoutVersion), /requires exactly the fields schema_version, system/);
  });

  test("personal settings: invalid when not ignored or tracked, never parsed", () => {
    write(".agentic-toolkit/local.json", "not json at all");
    assert.equal(row(".agentic-toolkit/local.json").state, "invalid");
    assert.match(row(".agentic-toolkit/local.json").detail, /not ignored by Git/);
    write(".gitignore", ".agentic-toolkit/local.json\n");
    assert.equal(row(".agentic-toolkit/local.json").state, "ok", "only the ignore rule is checked");
    git(root, ["add", "-f", ".agentic-toolkit/local.json"], env);
    assert.match(row(".agentic-toolkit/local.json").detail, /tracked by Git/);
    assert.equal(settingsFindings(inspectSettings(root)).length, 1);
  });

  test("per-repository bootstrap files: one row each, validated like worktree.json (Phase 5)", () => {
    assert.equal(inspectSettings(root).some((item) => item.path.includes("worktree-repos")), false, "no folder: no rows");
    mkdirSync(join(root, ".agentic-toolkit", "worktree-repos"));
    write(".agentic-toolkit/worktree-repos/product-a.json", { copy: [".env"], commands: ["npm ci"] });
    write(".agentic-toolkit/worktree-repos/service-b.json", { copy: [], commands: [], extra: true });
    write(".agentic-toolkit/worktree-repos/notes.txt", "ignored\n");
    const rows = inspectSettings(root).filter((item) => item.path.includes("worktree-repos"));
    assert.deepEqual(rows.map((item) => [item.path, item.state, item.owner, item.scope]), [
      [".agentic-toolkit/worktree-repos/product-a.json", "ok", "installer", "shared"],
      [".agentic-toolkit/worktree-repos/service-b.json", "invalid", "installer", "shared"],
    ]);
    assert.match(rows[1].detail, /exactly the fields copy and commands/);

    record([".agentic-toolkit/worktree-repos/gone.json"]);
    const gone = row(".agentic-toolkit/worktree-repos/gone.json");
    assert.equal(gone.state, "missing");
    assert.equal(gone.required, true, "a recorded file must exist");
    assert.deepEqual(settingsFindings(inspectSettings(root)).map((item) => item.path), [
      ".agentic-toolkit/worktree-repos/gone.json", ".agentic-toolkit/worktree-repos/service-b.json",
    ]);
  });
});

describe("version drift", () => {
  test("compareVersions orders major.minor.patch numerically", () => {
    assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
    assert.equal(compareVersions("1.1.0", "1.1.0"), 0);
    assert.equal(compareVersions("0.9.0", "1.0.0"), -1);
    assert.equal(compareVersions("dev", "1.0.0"), null);
  });

  test("reported only when managed.json was written by a newer toolkit", () => {
    assert.equal(versionDrift(root), null, "no managed.json");
    record([], TOOLKIT_VERSION);
    assert.equal(versionDrift(root), null);
    record([], "0.1.0");
    assert.equal(versionDrift(root), null, "an older record is updated by this toolkit");
    record([], "99.0.0");
    assert.deepEqual(versionDrift(root), { recorded: "99.0.0", current: TOOLKIT_VERSION });
    assert.match(describeSettingsFindings(root), new RegExp(
      `^Toolkit version: \\.agentic-toolkit/managed\\.json was written by agentic-toolkit 99\\.0\\.0; this toolkit is ${TOOLKIT_VERSION.replaceAll(".", "\\.")}\\. `,
      "m",
    ));
    write(".agentic-toolkit/managed.json", "{ broken");
    assert.equal(versionDrift(root), null, "an unreadable record makes no version claim");
  });
});
