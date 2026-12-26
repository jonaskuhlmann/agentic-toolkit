// CLI setup and generate behavior (ported from the removed Python test_cli.py).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { CliError, parseCliArgs, run } from "../bin/agentic-toolkit.ts";
import { sha256 } from "../lib/state/record.ts";
import { applyWrite } from "../lib/state/writes.ts";
import { collectOutputs, loadProfile } from "../lib/profiles.ts";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const HOSTS = ["claude-code", "copilot-vscode", "codex-cli"];

let scratch;
let root;
let worktreeBase;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-cli-")));
  root = join(scratch, "project");
  worktreeBase = join(scratch, "worktrees");
  execFileSync("git", ["init", "-q", "-b", "main", root]);
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function invoke(args, input = "", bin = BIN) {
  return spawnSync(process.execPath, [bin, ...args], { input, encoding: "utf8" });
}

function gitStatus(...args) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true, recursive: true }).map((entry) => join(entry.parentPath, entry.name));
}

// Interactive default answers after host: mode (blank = proposed single) and worktree
// location (blank = repo); the repository has no detectable bootstrap steps, so no
// bootstrap question follows. Then "Show the details?" for the new files (answer no),
// the diff approvals and the apply confirmation.
const WORKTREE_DEFAULTS = "\n\nn\n";

test("a freshly set up target shows no notice about old calls, on setup or on the second run", () => {
  const args = [root, "--operation", "setup", "--host", "claude-code", "--non-interactive", "--authorize"];
  const first = invoke(args);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.doesNotMatch(first.stdout, /still (calls|names)/);
  const again = invoke(args.filter((value) => value !== "--authorize"));
  assert.equal(again.status, 0, again.stderr + again.stdout);
  assert.match(again.stdout, /Nothing to change/);
  assert.doesNotMatch(again.stdout, /still (calls|names)/);
});

test("target-only first use prompts, saves and applies", () => {
  const result = invoke([root], `copilot-vscode\n${WORKTREE_DEFAULTS}y\n`);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /host \[copilot-vscode\] \(choices: claude-code, codex-cli, copilot-vscode; Enter accepts the default\): /);
  assert.match(result.stdout, /How do you want to set up\? \[single\] \(choices: workspace, single; Enter accepts the default\): /);
  assert.match(result.stdout, /Where should task working copies go\? \[repo\] \(choices: repo, home, custom; Enter accepts the default\): /);
  assert.match(result.stdout, /Worktree bootstrap: no worktree bootstrap steps detected; none stored/);
  assert.doesNotMatch(result.stdout, /Prepare new working copies with these steps\?/);
  assert.match(result.stdout, /^New files: \d+ skills, \d+ roles, \d+ settings files, \d+ scripts?(, \d+ other files?)?$/m, "summary by area");
  assert.match(result.stdout, /Show the details\? \[y\/N\] /);
  assert.doesNotMatch(result.stdout, /^create: /m, "the new files are listed only on request");
  for (const path of [".github/skills/setup-worktree/SKILL.md", ".agentic-toolkit/bin/worktree.ts", ".agentic-toolkit/worktree.json", ".github/worktrees/.gitignore"]) {
    assert.ok(existsSync(join(root, path)), path);
  }
  assert.ok(existsSync(join(root, ".github/skills/create-task/SKILL.md")));
  assert.ok(existsSync(join(root, ".github/agents/implementer-agent.agent.md")));
  const preferences = JSON.parse(readFileSync(join(root, ".agentic-toolkit/local.json"), "utf8"));
  assert.deepEqual(preferences, { host: "copilot-vscode", worktree_location: "repo", worktree_base: null });
  assert.equal(gitStatus("check-ignore", "-q", "--", ".agentic-toolkit/local.json").status, 0);
  const recordText = readFileSync(join(root, ".agentic-toolkit/managed.json"), "utf8");
  const record = JSON.parse(recordText);
  assert.equal(record.toolkit_version, JSON.parse(readFileSync(join(TOOLKIT, "package.json"), "utf8")).version);
  assert.doesNotMatch(recordText, /worktree_base|"host":/);
});

test("repeat setup reuses saved host", () => {
  const first = invoke([root], `copilot-vscode\n${WORKTREE_DEFAULTS}y\n`);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  // the rerun menu (R12) defaults to the update; saved host, location and existing
  // bootstrap configuration are reused without further questions
  const second = invoke([root], "\n");
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.match(second.stdout, /^installation found; choose an action \[update\] \(choices: update, settings, convert, exit;/m);
  assert.doesNotMatch(second.stdout, /host \[/);
  assert.doesNotMatch(second.stdout, /Where should task working copies go\? \[/);
  assert.match(second.stdout, /Nothing to change: \d+ managed files are current\.\n$/);
  assert.doesNotMatch(second.stdout, /Write these toolkit files now|Prepare new working copies|sha256=|unchanged:/);
});

test("configuration only does not create worktrees, switch branches or run setup", () => {
  writeFileSync(join(root, ".env"), "FIXTURE_SECRET=not-for-shared-state\n");
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "scripts/create_worktree.sh"), "#!/bin/sh\nexit 99\n");
  const before = gitStatus("worktree", "list", "--porcelain").stdout;
  const result = invoke([
    root, "--operation", "setup", "--host", "copilot-vscode", "--include-optional", "setup-worktree",
    "--worktree-location", "custom", "--worktree-base", worktreeBase, "--non-interactive", "--authorize",
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(gitStatus("worktree", "list", "--porcelain").stdout, before);
  assert.equal(existsSync(worktreeBase), false);
  const local = JSON.parse(readFileSync(join(root, ".agentic-toolkit/local.json"), "utf8"));
  assert.deepEqual(local, { host: "copilot-vscode", worktree_location: "custom", worktree_base: worktreeBase });
  const shared = readFileSync(join(root, ".agentic-toolkit/managed.json"), "utf8");
  assert.ok(!shared.includes(worktreeBase));
  assert.ok(!shared.includes("not-for-shared-state"));
  assert.ok(existsSync(join(root, ".github/skills/configure-workspaces/SKILL.md")));
});

test("cancelled first use writes nothing", () => {
  const result = invoke([root], `copilot-vscode\n${WORKTREE_DEFAULTS}n\n`);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /Cancelled; no target files written\./);
  assert.equal(existsSync(join(root, ".gitignore")), false);
  assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
  assert.equal(existsSync(join(root, ".github")), false);
});

test("non-interactive missing host reports the required value", () => {
  const result = invoke([root, "--non-interactive", "--operation", "setup"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /missing required value: host/);
  assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
});

test("missing target prompts for it", () => {
  const result = invoke(
    ["--operation", "setup", "--host", "copilot-vscode"],
    `${root}\n${WORKTREE_DEFAULTS}y\n`,
  );
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /target directory/);
  assert.ok(existsSync(join(root, ".github/skills/setup/SKILL.md")));
});

test("rejected unowned file diff leaves existing bytes unchanged", () => {
  const path = join(root, ".github/skills/create-task/SKILL.md");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "local skill content\n");
  const result = invoke([root], `copilot-vscode\n${WORKTREE_DEFAULTS}n\n`);
  assert.equal(result.status, 2);
  assert.equal(result.stdout.match(/^--- a\/\.github\/skills\/create-task\/SKILL\.md$/gm)?.length, 1, "one diff per file");
  assert.match(result.stdout, /(^|\[y\/N\] )approval required: \.github\/skills\/create-task\/SKILL\.md \(diff shown for review below\)$/m);
  assert.match(result.stdout, /^ {2}after_sha256=[0-9a-f]{64}\nApprove this exact diff for \.github\/skills\/create-task\/SKILL\.md\? \[y\/N\] /m);
  assert.match(result.stdout, /^ {2}before_sha256=[0-9a-f]{64}$/m);
  assert.match(result.stdout, /Operation stopped before writes/);
  assert.equal(readFileSync(path, "utf8"), "local skill content\n");
  assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
});

test("existing .gitignore diff requires approval before personal settings", () => {
  const ignorePath = join(root, ".gitignore");
  writeFileSync(ignorePath, "build/\n");
  const rejected = invoke([root], `copilot-vscode\n${WORKTREE_DEFAULTS}n`);
  assert.equal(rejected.status, 2);
  assert.equal(readFileSync(ignorePath, "utf8"), "build/\n");
  assert.equal(existsSync(join(root, ".agentic-toolkit/local.json")), false);

  const approved = invoke([root], `copilot-vscode\n${WORKTREE_DEFAULTS}y\ny\n`);
  assert.equal(approved.status, 0, approved.stderr + approved.stdout);
  assert.equal(readFileSync(ignorePath, "utf8"), "build/\n.agentic-toolkit/local.json\n.agentic-toolkit/sessions.jsonl\n");
  assert.ok(existsSync(join(root, ".agentic-toolkit/local.json")));
});

test("interactive approval preserves the optional skill selection", () => {
  const collision = join(root, ".github/skills/create-task/SKILL.md");
  mkdirSync(dirname(collision), { recursive: true });
  writeFileSync(collision, "user-owned skill\n");
  // mode (blank = single), location (blank = repo), diff approval, apply (nothing to detect: no bootstrap question)
  const result = invoke([root, "--include-optional", "setup-worktree"], "copilot-vscode\n\n\nn\ny\ny\n");
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.ok(existsSync(join(root, ".github/skills/setup-worktree/SKILL.md")));
  assert.ok(existsSync(join(root, ".agentic-toolkit/bin/worktree.ts")));
});

test("custom worktree base inside the target is rejected before writes", () => {
  const result = invoke([
    root, "--operation", "setup", "--host", "copilot-vscode", "--include-optional", "setup-worktree",
    "--worktree-location", "custom", "--worktree-base", join(root, "nested-worktrees"), "--non-interactive",
  ]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /outside the target/);
  assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
});

test("separate generation writes only ordinary files outside the target", () => {
  for (const host of HOSTS) {
    const output = join(scratch, "generated", host);
    const result = invoke([root, "--operation", "generate", "--host", host, "--output-dir", output, "--non-interactive", "--authorize"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
    for (const [relative, content] of collectOutputs(loadProfile(host))) {
      assert.ok(readFileSync(join(output, relative)).equals(content), relative);
    }
    assert.equal(existsSync(join(output, "bin")), false);
    assert.ok(walk(output).every((path) => !lstatSync(path).isSymbolicLink()));
  }
  const optionalOutput = join(scratch, "generated", "optional");
  const result = invoke([
    root, "--operation", "generate", "--host", "codex-cli", "--include-optional", "setup-worktree",
    "--output-dir", optionalOutput, "--non-interactive", "--authorize",
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.ok(existsSync(join(optionalOutput, ".agents/skills/setup-worktree/SKILL.md")));
});

test("generate reuses the host saved by setup", () => {
  const setup = invoke([root, "--operation", "setup", "--host", "codex-cli", "--non-interactive", "--authorize"]);
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);
  const output = join(scratch, "generated-saved-host");
  const result = invoke([root, "--operation", "generate", "--output-dir", output, "--non-interactive", "--authorize"]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.ok(existsSync(join(output, ".codex/agents/implementer-agent.toml")));
});

test("management record failure reports and records partial writes", async () => {
  const args = parseCliArgs([
    root, "--operation", "setup", "--host", "copilot-vscode", "--no-worktree", "--authorize",
  ]);
  let output = "";
  const noPrompt = async () => assert.fail("no prompt expected");
  const noPromptUi = { select: noPrompt, multiSelect: noPrompt, input: noPrompt, confirm: noPrompt, editList: noPrompt, diff: (text) => text };
  const failRecord = (target, plan) => {
    if (plan.destination === ".agentic-toolkit/managed.json") {
      throw Object.assign(new Error("injected management-record failure"), { code: "EIO" });
    }
    return applyWrite(target, plan);
  };
  await assert.rejects(
    run(args, { ui: noPromptUi, out: (text) => { output += text; }, applyWrite: failRecord }),
    CliError,
  );
  assert.match(output, /partial operation/);
  assert.ok(existsSync(join(root, ".github/skills/create-task/SKILL.md")));
  const state = JSON.parse(readFileSync(join(root, ".agentic-toolkit/managed.json"), "utf8"));
  assert.ok(".github/skills/create-task/SKILL.md" in state.files);
});

test("--no-worktree setup installs no worktree files and asks no worktree questions", () => {
  const result = invoke([root, "--no-worktree"], "copilot-vscode\nn\ny\n");
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /Where should task working copies go|bootstrap/);
  for (const path of [".github/skills/setup-worktree", ".agentic-toolkit/bin/worktree.ts", ".agentic-toolkit/worktree.json", ".github/worktrees"]) {
    assert.equal(existsSync(join(root, path)), false, path);
  }
  // The task status script is part of every setup (structure outline Phase 4).
  assert.deepEqual(readdirSync(join(root, ".agentic-toolkit/bin")).sort(), ["factory", "shared", "task", "task.ts"]);
  assert.deepEqual(JSON.parse(readFileSync(join(root, ".agentic-toolkit/local.json"), "utf8")), { host: "copilot-vscode" });
});

test("Enter accepts the shown host default", () => {
  const result = invoke([root], `\n${WORKTREE_DEFAULTS}y\n`);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(JSON.parse(readFileSync(join(root, ".agentic-toolkit/local.json"), "utf8")).host, "copilot-vscode");
});

test("a blank answer cancels only prompts without a default", () => {
  const result = invoke([], "\n");
  assert.equal(result.status, 2);
  assert.match(result.stdout, /target directory \(blank cancels\): /);
  assert.match(result.stderr, /cancelled; missing target directory; no target files written/);
  assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
});

test("interactive setup asks no operation question (AC-17)", () => {
  const result = invoke([root], `copilot-vscode\n${WORKTREE_DEFAULTS}n\n`);
  assert.equal(result.status, 2, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /operation \(setup or generate\)|^operation/m);
  assert.match(result.stdout, /^host \[copilot-vscode\]/);
  assert.match(result.stdout, /Cancelled; no target files written\./);
});

test("non-interactive unchanged rerun stops without a prompt or hash lines", () => {
  const args = [root, "--operation", "setup", "--host", "claude-code", "--non-interactive"];
  const first = invoke([...args, "--authorize"]);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  const second = invoke(args);
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.match(second.stdout, /Nothing to change: \d+ managed files are current\.\n$/);
  assert.doesNotMatch(second.stdout, /sha256=|unchanged:|Cancelled/);
});

test("conflict stop names the file and the resolution", () => {
  const args = [root, "--operation", "setup", "--host", "copilot-vscode", "--non-interactive", "--authorize"];
  assert.equal(invoke(args).status, 0);
  const relative = ".github/skills/create-task/SKILL.md";
  const path = join(root, relative);
  writeFileSync(path, `${readFileSync(path, "utf8")}local edit\n`);
  const edited = readFileSync(path);
  const result = invoke(args);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /local changes conflict with the proposed update: \.github\/skills\/create-task\/SKILL\.md/);
  assert.ok(result.stderr.includes(`git diff -- ${relative}`));
  assert.match(result.stderr, /--approve-change cannot override a conflict/);
  assert.ok(result.stderr.includes(`git restore -- ${relative}`));
  assert.match(result.stderr, /Setup stopped before writes; nothing changed/);
  assert.ok(readFileSync(path).equals(edited));
});

test("non-interactive bootstrap flags store the given steps", () => {
  const result = invoke([
    root, "--operation", "setup", "--host", "codex-cli", "--non-interactive", "--authorize",
    "--worktree-copy", ".env", "--worktree-copy", "config/.env.local", "--worktree-command", "npm ci", "--worktree-command", "npm run build",
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /from --worktree-copy \/ --worktree-command/);
  assert.deepEqual(JSON.parse(readFileSync(join(root, ".agentic-toolkit/worktree.json"), "utf8")), {
    copy: [".env", "config/.env.local"],
    commands: ["npm ci", "npm run build"],
  });
  const invalid = invoke([root, "--operation", "setup", "--host", "codex-cli", "--non-interactive", "--worktree-copy", "../outside"]);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /relative POSIX file paths/);
  const conflicting = invoke([root, "--no-worktree", "--worktree-command", "npm ci"]);
  assert.equal(conflicting.status, 2);
  assert.match(conflicting.stderr, /^usage: agentic-toolkit/);
  assert.match(conflicting.stderr, /--no-worktree: not allowed with --worktree-copy or --worktree-command/);
});

// Toolkit update: a second toolkit copy outside the repository with one changed skill
// file and one removed skill file, installed over a target set up from this toolkit.
const UPDATED_SKILL = ".github/skills/create-task/SKILL.md";
const REMOVED_FILE = ".github/skills/describe-pr/references/show-me.md";
const RECORD = ".agentic-toolkit/managed.json";

function updatedToolkit() {
  const copy = join(scratch, "toolkit-v2");
  for (const part of ["bin", "lib", "core", "package.json"]) cpSync(join(TOOLKIT, part), join(copy, part), { recursive: true });
  for (const host of HOSTS) cpSync(join(TOOLKIT, "profiles", host, "profile.json"), join(copy, "profiles", host, "profile.json"));
  appendFileSync(join(copy, "core/skills/create-task/SKILL.md"), "\nUpdated wording from toolkit v2.\n");
  unlinkSync(join(copy, "core/skills/describe-pr/references/show-me.md"));
  return join(copy, "bin/agentic-toolkit.ts");
}

function installThenUpdate() {
  const first = invoke([root, "--operation", "setup", "--host", "copilot-vscode", "--non-interactive", "--authorize"]);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  return { bin: updatedToolkit(), skill: readFileSync(join(root, UPDATED_SKILL)), record: readFileSync(join(root, RECORD)) };
}

test("interactive toolkit update of a changed skill completes in one approval round", () => {
  const { bin } = installThenUpdate();
  // skill diff, deletion, record diff, apply
  const result = invoke([root, "--operation", "setup"], "y\ny\ny\ny\n", bin);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const order = [
    `Approve this exact diff for ${UPDATED_SKILL}?`,
    `proposed deletion: ${REMOVED_FILE}`,
    `Approve this exact diff for ${RECORD}?`,
    "Write these toolkit files now?",
  ].map((text) => result.stdout.indexOf(text));
  assert.ok(order.every((index, position) => index >= 0 && (position === 0 || index > order[position - 1])), "files first, record last");
  assert.match(readFileSync(join(root, UPDATED_SKILL), "utf8"), /Updated wording from toolkit v2\.\n$/);
  assert.equal(existsSync(join(root, REMOVED_FILE)), false);
  const files = JSON.parse(readFileSync(join(root, RECORD), "utf8")).files;
  assert.equal(files[UPDATED_SKILL].output_sha256, sha256(readFileSync(join(root, UPDATED_SKILL))));
  assert.equal(REMOVED_FILE in files, false);
  const rerun = invoke([root, "--operation", "setup"], "", bin);
  assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
  assert.match(rerun.stdout, /Nothing to change: \d+ managed files are current\./);
});

test("interactive subset approval stops before writes and names what is missing", () => {
  const { bin, skill, record } = installThenUpdate();
  const unchanged = () => {
    assert.ok(readFileSync(join(root, UPDATED_SKILL)).equals(skill));
    assert.ok(existsSync(join(root, REMOVED_FILE)));
    assert.ok(readFileSync(join(root, RECORD)).equals(record));
  };
  const filesOnly = invoke([root, "--operation", "setup"], "y\ny\nn\n", bin);
  assert.equal(filesOnly.status, 2);
  assert.match(filesOnly.stdout, /approval or resolution required: managed-file diff requires approval: \.agentic-toolkit\/managed\.json\n/);
  assert.match(filesOnly.stdout, /Operation stopped before writes/);
  assert.doesNotMatch(filesOnly.stdout, /Write these toolkit files now/);
  unchanged();
  const recordOnly = invoke([root, "--operation", "setup"], "n\nn\ny\n", bin);
  assert.equal(recordOnly.status, 2);
  assert.ok(recordOnly.stdout.includes(
    `${RECORD} approval covers all listed changes; still missing approval for: ${UPDATED_SKILL}, ${REMOVED_FILE}`,
  ));
  assert.ok(recordOnly.stdout.includes(`managed-file diff requires approval: ${UPDATED_SKILL}`));
  unchanged();
});

test("non-interactive toolkit update completes with one set of approvals from one preview", () => {
  const { bin } = installThenUpdate();
  const args = [root, "--operation", "setup", "--non-interactive"];
  const preview = invoke(args, "", bin);
  assert.equal(preview.status, 2);
  const approvals = [];
  for (const match of preview.stdout.matchAll(/^approval required: (\S+)\n[\s\S]*?^ {2}before_sha256=(\w+)\n {2}after_sha256=(\w+)$/gm)) {
    approvals.push("--approve-change", `${match[1]}=${match[2]}:${match[3]}`);
  }
  for (const match of preview.stdout.matchAll(/^proposed deletion: (\S+) \(sha256=(\w+)\)$/gm)) {
    approvals.push("--approve-delete", `${match[1]}=${match[2]}`);
  }
  assert.deepEqual(approvals.filter((_, index) => index % 2).map((value) => value.split("=")[0]), [UPDATED_SKILL, RECORD, REMOVED_FILE]);
  const applied = invoke([...args, "--authorize", ...approvals], "", bin);
  assert.equal(applied.status, 0, applied.stderr + applied.stdout);
  assert.equal(existsSync(join(root, REMOVED_FILE)), false);
  assert.match(invoke(args, "", bin).stdout, /Nothing to change/);
});
