// Rerun menu on an existing installation (PRD R12, R13; AC-13, AC-14) and the
// progress header of the setup flow (R18). Remotes are local bare repositories
// reached through file:// URLs; no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseCliArgs, run } from "../bin/agentic-toolkit.ts";
import { RerunError, convertible, flagsDecide, menuChoices, removeRepositories } from "../lib/rerun.ts";
import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
const AUTHORIZED = ["--non-interactive", "--authorize"];
const BASELINE = JSON.parse(readFileSync(new URL("./fixtures/baseline-manifest.json", import.meta.url), "utf8"));
const MENU = /installation found; choose an action \[update\] \(choices: add, remove, role, sync, update, settings, convert, exit;/m;

let scratch;
let env;
let target;
let refX;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-rerun-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  target = join(scratch, "team");
  refX = makeRemote(scratch, "lib-x", env);
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const url = (remote) => pathToFileURL(remote.bare).href;
const primary = () => join(target, "repos", "app");
const listed = () => JSON.parse(readFileSync(join(primary(), ".agentic-toolkit/workspace.json"), "utf8")).repositories.map((entry) => entry.name);

function cli(path, args, input = "") {
  return spawnSync(process.execPath, [BIN, path, ...args], { input, encoding: "utf8", env });
}

/** A committed workspace: Primary Repository app (git init) and reference lib-x. */
function install() {
  const result = cli(target, [
    "--host", "claude-code", "--mode", "workspace", "--primary-name", "app", "--primary-role", "own",
    "--workspace-repo", `lib-x=${url(refX)}`, "--initial-commit", ...AUTHORIZED,
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
}

describe("menu detection (AC-13)", () => {
  test("a rerun from the Workspace Root shows the menu; exit changes nothing", () => {
    install();
    const before = readFileSync(join(primary(), ".agentic-toolkit/managed.json"));
    const result = cli(target, [], "exit\n");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, MENU);
    assert.match(result.stdout, /Nothing changed\./);
    assert.ok(readFileSync(join(primary(), ".agentic-toolkit/managed.json")).equals(before));
  });

  test("a rerun from a subfolder of the Primary Repository shows the menu", () => {
    install();
    mkdirSync(join(primary(), "src", "deep"), { recursive: true });
    const result = cli(join(primary(), "src", "deep"), [], "x\n");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, MENU);
    assert.match(result.stdout, /Nothing changed\./);
  });

  test("two Primary Repository candidates lead to a selection question", () => {
    install();
    const other = join(target, "repos", "other");
    git(scratch, ["init", "-q", "-b", "main", other], env);
    mkdirSync(join(other, ".agentic-toolkit"));
    writeFileSync(join(other, ".agentic-toolkit/workspace.json"), readFileSync(join(primary(), ".agentic-toolkit/workspace.json")));
    const result = cli(target, [], `${primary()}\nexit\n`);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /team workspace folder with 2 repositories to choose from/);
    assert.ok(result.stdout.includes(`Primary Repository (choices: ${primary()}, ${other};`));
    assert.match(result.stdout, MENU);
    const refused = cli(target, AUTHORIZED);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /several Primary Repositories in .*: pass one of them as target/);
  });

  test("flags keep the 1.0.0 update path without the menu", () => {
    install();
    const result = cli(target, ["--operation", "setup"], "");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.doesNotMatch(result.stdout, MENU);
    assert.match(result.stdout, /Nothing to change: \d+ managed files are current\./);
  });
});

describe("menu actions (AC-14)", () => {
  test("add shows the workspace.json diff and clones the repository after approval", () => {
    install();
    const refY = makeRemote(scratch, "lib-y", env);
    // action, URL, accept proposal, blank URL ends; workspace.json diff, record diff, apply
    const input = ["add", url(refY), "", "", "y", "y", "y", ""].join("\n");
    const result = cli(target, [], input);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const diff = result.stdout.indexOf("--- a/.agentic-toolkit/workspace.json");
    const apply = result.stdout.indexOf("Write these toolkit files now?");
    const cloned = result.stdout.indexOf("cloned: lib-y (reference)");
    assert.ok(diff >= 0 && apply > diff && cloned > apply, result.stdout);
    assert.match(result.stdout, /^\+ {6}"name": "lib-y",$/m);
    assert.deepEqual(listed(), ["app", "lib-x", "lib-y"]);
    assert.equal(git(join(target, "refs", "lib-y"), ["rev-parse", "HEAD"], env), git(refY.seed, ["rev-parse", "HEAD"], env));
    assert.match(readFileSync(join(target, "INDEX.md"), "utf8"), /\| lib-y \| reference \|/);
  });

  test("declining the add approval leaves workspace.json and the disk unchanged", () => {
    install();
    const refY = makeRemote(scratch, "lib-y", env);
    const result = cli(target, [], ["add", url(refY), "", "", "n", "n", ""].join("\n"));
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.deepEqual(listed(), ["app", "lib-x"]);
    assert.equal(existsSync(join(target, "refs", "lib-y")), false);
  });

  test("remove shows the diff, drops only the entry and keeps the clone", () => {
    install();
    const result = cli(target, [], ["remove", "lib-x", "y", "y", "y", ""].join("\n"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.ok(result.stdout.includes(`Removing lib-x (reference) from .agentic-toolkit/workspace.json; its clone stays on disk: ${join(target, "refs", "lib-x")}`));
    assert.match(result.stdout, /^- {6}"name": "lib-x",$/m);
    assert.deepEqual(listed(), ["app"]);
    assert.ok(existsSync(join(target, "refs", "lib-x", "README.md")), "clone stays");
    assert.doesNotMatch(readFileSync(join(target, "INDEX.md"), "utf8"), /\| lib-x \|/);
  });

  test("--remove-workspace-repo is the flag equivalent; the Primary Repository and unknown names are refused", () => {
    install();
    const flags = ["--remove-workspace-repo", "lib-x", "--non-interactive"];
    const preview = cli(target, flags);
    assert.equal(preview.status, 2, preview.stderr + preview.stdout);
    const approvals = [];
    for (const match of preview.stdout.matchAll(/^approval required: (\S+)\n[\s\S]*?^ {2}before_sha256=(\w+)\n {2}after_sha256=(\w+)$/gm)) {
      approvals.push("--approve-change", `${match[1]}=${match[2]}:${match[3]}`);
    }
    const applied = cli(target, [...flags, "--authorize", ...approvals]);
    assert.equal(applied.status, 0, applied.stderr + applied.stdout);
    assert.deepEqual(listed(), ["app"]);
    assert.ok(existsSync(join(target, "refs", "lib-x", "README.md")));
    const self = cli(target, ["--remove-workspace-repo", "app", ...AUTHORIZED]);
    assert.equal(self.status, 2);
    assert.match(self.stderr, /the Primary Repository cannot be removed/);
    const unknown = cli(target, ["--remove-workspace-repo", "nope", ...AUTHORIZED]);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /--remove-workspace-repo nope: not listed in \.agentic-toolkit\/workspace\.json/);
    const usage = cli(target, ["--remove-workspace-repo", "lib-x", "--workspace-repo", `lib-x=${url(refX)}`]);
    assert.equal(usage.status, 2);
    assert.match(usage.stderr, /not allowed with --workspace-repo for the same name: lib-x/);
  });

  test("change role moves a clean reference clone to repos/ after its own confirmation (D5, D6)", () => {
    install();
    // action, repository, confirm the move; workspace.json diff, record diff, apply
    const result = cli(target, [], ["role", "lib-x", "y", "y", "y", "y", ""].join("\n"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /own: source code you work on: the AI changes it, but only in separate working copies/);
    assert.ok(result.stdout.includes(`move ${join(target, "refs", "lib-x")}`), result.stdout);
    assert.match(result.stdout, /Change lib-x to own and move its local copy\?/);
    assert.match(result.stdout, /^- {6}"role": "reference"$|^\+ {6}"role": "own"$/m);
    assert.equal(existsSync(join(target, "refs", "lib-x")), false);
    assert.ok(existsSync(join(target, "repos", "lib-x", "README.md")), "clone moved");
    const entry = JSON.parse(readFileSync(join(primary(), ".agentic-toolkit/workspace.json"), "utf8")).repositories.find((item) => item.name === "lib-x");
    assert.equal(entry.role, "own");
    assert.match(readFileSync(join(target, "INDEX.md"), "utf8"), /\| lib-x \| own \|/);
  });

  test("change role stops on a dirty clone or a linked worktree and changes nothing", () => {
    install();
    writeFileSync(join(target, "refs", "lib-x", "scratch.txt"), "x\n");
    const dirty = cli(target, [], "role\nlib-x\n");
    assert.equal(dirty.status, 2, dirty.stderr + dirty.stdout);
    assert.match(dirty.stdout, /Role not changed: lib-x: .* has uncommitted changes/);
    rmSync(join(target, "refs", "lib-x", "scratch.txt"));
    git(join(target, "refs", "lib-x"), ["worktree", "add", "-q", "-b", "task", join(target, "worktrees", "lib-x-task")], env);
    const linked = cli(target, [], "role\nlib-x\n");
    assert.equal(linked.status, 2, linked.stderr + linked.stdout);
    assert.match(linked.stdout, /Role not changed: lib-x: .* has 1 linked worktree/);
    assert.ok(existsSync(join(target, "refs", "lib-x", "README.md")));
    assert.equal(JSON.parse(readFileSync(join(primary(), ".agentic-toolkit/workspace.json"), "utf8")).repositories.find((item) => item.name === "lib-x").role, "reference");
  });

  test("--workspace-repo NAME=URL:own is the flag equivalent; the move needs --authorize", () => {
    install();
    const flags = ["--workspace-repo", `lib-x=${url(refX)}:own`, "--non-interactive"];
    const stopped = cli(target, flags);
    assert.equal(stopped.status, 2);
    assert.match(stopped.stderr, /moving the clone of lib-x \(reference -> own\) needs approval; pass --authorize/);
    const preview = cli(target, [...flags, "--authorize"]);
    assert.equal(preview.status, 2, "the workspace.json diff still needs its approval");
    const approvals = [];
    for (const match of preview.stdout.matchAll(/^approval required: (\S+)\n[\s\S]*?^ {2}before_sha256=(\w+)\n {2}after_sha256=(\w+)$/gm)) {
      approvals.push("--approve-change", `${match[1]}=${match[2]}:${match[3]}`);
    }
    const applied = cli(target, [...flags, "--authorize", ...approvals]);
    assert.equal(applied.status, 0, applied.stderr + applied.stdout);
    assert.ok(existsSync(join(target, "repos", "lib-x", "README.md")));
    assert.equal(existsSync(join(target, "refs", "lib-x")), false);
  });

  test("sync clones a missing repository again", () => {
    install();
    rmSync(join(target, "refs", "lib-x"), { recursive: true, force: true });
    const result = cli(target, [], "sync\n");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /cloned: lib-x \(reference\)/);
    assert.ok(existsSync(join(target, "refs", "lib-x", "README.md")));
  });

  test("change settings stores edited bootstrap steps through the diff approvals", () => {
    install();
    // action, host (Enter keeps claude-code), change bootstrap (nothing detected: the
    // steps are asked directly), copy, no command; worktree.json diff, record diff, apply
    const input = ["settings", "", "y", ".env", "", "y", "y", "y", ""].join("\n");
    const result = cli(target, [], input);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /host \[claude-code\]/);
    assert.match(result.stdout, /No worktree bootstrap steps detected; enter them below\./);
    assert.doesNotMatch(result.stdout, /Prepare new working copies with these steps/);
    assert.deepEqual(JSON.parse(readFileSync(join(primary(), ".agentic-toolkit/worktree.json"), "utf8")), { copy: [".env"], commands: [] });
    assert.equal(JSON.parse(readFileSync(join(primary(), ".agentic-toolkit/local.json"), "utf8")).host, "claude-code");
  });
});

describe("host switch via change settings", () => {
  let single;
  beforeEach(() => {
    single = join(scratch, "single");
    git(scratch, ["init", "-q", "-b", "main", single], env);
    const result = cli(single, ["--host", "claude-code", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
  });

  test("applies all managed changes after one summary confirmation and removes emptied folders", () => {
    mkdirSync(join(single, ".claude/skills/mine"), { recursive: true });
    writeFileSync(join(single, ".claude/skills/mine/notes.md"), "user file\n");
    // action, host, keep bootstrap steps, apply
    const result = cli(single, [], ["settings", "codex-cli", "n", "y", ""].join("\n"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^Host switch: \d+ to create, \d+ to update, \d+ to delete, \d+ unchanged/m);
    assert.match(result.stdout, /^ {2}delete: \.claude\/agents\/implementer-agent\.md$/m);
    assert.match(result.stdout, /^ {2}create: \.codex\/agents\/implementer-agent\.toml$/m);
    assert.doesNotMatch(result.stdout, /Approve this exact diff|Approve deletion/, "no per-file approvals");
    assert.equal(result.stdout.match(/Write these toolkit files now\?/g)?.length, 1);
    assert.match(result.stdout, /removed \d+ folders left empty by the deletions \(under \.claude\/\)/);
    assert.equal(JSON.parse(readFileSync(join(single, ".agentic-toolkit/local.json"), "utf8")).host, "codex-cli");
    assert.ok(existsSync(join(single, ".codex/agents/implementer-agent.toml")));
    assert.equal(existsSync(join(single, ".claude/agents")), false, "emptied folder removed");
    assert.equal(existsSync(join(single, ".claude/skills/create-task")), false, "emptied folder removed");
    assert.equal(readFileSync(join(single, ".claude/skills/mine/notes.md"), "utf8"), "user file\n", "user file and its folders stay");
    const record = JSON.parse(readFileSync(join(single, ".agentic-toolkit/managed.json"), "utf8"));
    assert.ok(Object.keys(record.files).every((path) => !path.startsWith(".claude/")));
  });

  test("declining the one confirmation changes nothing", () => {
    const before = readFileSync(join(single, ".agentic-toolkit/managed.json"), "utf8");
    const result = cli(single, [], ["settings", "codex-cli", "n", "n", ""].join("\n"));
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.equal(readFileSync(join(single, ".agentic-toolkit/managed.json"), "utf8"), before);
    assert.ok(existsSync(join(single, ".claude/agents/implementer-agent.md")));
    assert.equal(existsSync(join(single, ".codex")), false);
  });

  test("a locally modified managed file stops the switch before writes", () => {
    const modified = join(single, ".claude/agents/implementer-agent.md");
    writeFileSync(modified, "my local edits\n");
    const result = cli(single, [], ["settings", "codex-cli", "n", "y", ""].join("\n"));
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stderr, /modified obsolete file requires manual resolution: \.claude\/agents\/implementer-agent\.md/);
    assert.equal(readFileSync(modified, "utf8"), "my local edits\n");
    assert.equal(existsSync(join(single, ".codex")), false);
    assert.equal(JSON.parse(readFileSync(join(single, ".agentic-toolkit/local.json"), "utf8")).host, "claude-code");
  });

  test("the same host keeps the per-file approvals", () => {
    const result = cli(single, [], ["settings", "", "n", ""].join("\n"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.doesNotMatch(result.stdout, /Host switch:/);
    assert.match(result.stdout, /Nothing to change/);
  });
});

describe("model tiers on an existing installation", () => {
  const ROLE_MODELS = {
    "codebase-analyzer": "sonnet",
    "codebase-locator": "haiku",
    "codebase-pattern-finder": "haiku",
    "implementation-reviewer": "sonnet",
    "implementer-agent": null,
    "tester-agent": "sonnet",
    "web-search-researcher": "haiku",
  };
  const rolePath = (name) => `.claude/agents/${name}.md`;
  const sha256 = (content) => createHash("sha256").update(content).digest("hex");
  let single;

  /**
   * A claude-code installation as an earlier toolkit wrote it: role files without
   * model and tools lines, each matching the baseline manifest and recorded as managed.
   */
  beforeEach(() => {
    single = join(scratch, "single");
    git(scratch, ["init", "-q", "-b", "main", single], env);
    const result = cli(single, ["--host", "claude-code", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const recordPath = join(single, ".agentic-toolkit/managed.json");
    const record = JSON.parse(readFileSync(recordPath, "utf8"));
    for (const name of Object.keys(ROLE_MODELS)) {
      const path = rolePath(name);
      const untiered = readFileSync(join(single, path), "utf8").replace(/^model: "[^"\n]+"\n/m, "").replace(/^tools: "[^"\n]+"\n/m, "");
      writeFileSync(join(single, path), untiered);
      // implementer-agent carries the Documentation Repo rule block since Phase 4 and no longer
      // matches the baseline; tester-agent was added after it.
      if (name !== "implementer-agent" && name !== "tester-agent") assert.equal(sha256(untiered), BASELINE["claude-code"].optional[path], `${path} matches the baseline`);
      record.files[path].output_sha256 = sha256(untiered);
    }
    writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  });

  /** Non-interactive setup preview; returns the run and its --approve-change flags. */
  function preview(args) {
    const result = cli(single, args);
    const approvals = [];
    for (const match of result.stdout.matchAll(/^approval required: (\S+)\n[\s\S]*?^ {2}before_sha256=(\w+)\n {2}after_sha256=(\w+)$/gm)) {
      approvals.push("--approve-change", `${match[1]}=${match[2]}:${match[3]}`);
    }
    return { result, approvals };
  }

  test("a rerun updates every unmodified role to carry its mapped model", () => {
    const args = ["--operation", "setup", "--host", "claude-code", "--non-interactive"];
    const { result, approvals } = preview(args);
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.doesNotMatch(result.stderr, /conflict/i);
    const approved = approvals.filter((value, index) => index % 2 === 1).map((value) => value.split("=")[0]).sort();
    // The role files plus the management record that stores their new hashes.
    const expected = [".agentic-toolkit/managed.json", ...Object.keys(ROLE_MODELS).map(rolePath)].sort();
    assert.deepEqual(approved, expected, "only the role files and the record change");
    const applied = cli(single, [...args, "--authorize", ...approvals]);
    assert.equal(applied.status, 0, applied.stderr + applied.stdout);
    for (const [name, model] of Object.entries(ROLE_MODELS)) {
      const content = readFileSync(join(single, rolePath(name)), "utf8");
      const line = model === null ? "" : `model: "${model}"\\n`;
      assert.match(content, new RegExp(`^---\\nname: "${name}"\\ndescription: "[^\\n]+"\\ntools: "[^\\n]+"\\n${line}---\\n`), name);
    }
    const again = cli(single, args);
    assert.equal(again.status, 0, again.stderr + again.stdout);
    assert.match(again.stdout, /Nothing to change: \d+ managed files are current\./);
  });

  test("a locally edited role still stops the rerun with a conflict", () => {
    const edited = join(single, rolePath("codebase-locator"));
    writeFileSync(edited, `${readFileSync(edited, "utf8")}\nMy local note.\n`);
    const before = readFileSync(edited);
    const result = cli(single, ["--operation", "setup", "--host", "claude-code", ...AUTHORIZED]);
    assert.equal(result.status, 2, result.stderr + result.stdout);
    assert.match(result.stderr, /local changes conflict with the proposed update: \.claude\/agents\/codebase-locator\.md/);
    assert.ok(readFileSync(edited).equals(before), "local edit kept");
    assert.doesNotMatch(readFileSync(join(single, rolePath("implementer-agent")), "utf8"), /^tools:/m, "no partial update");
  });
});

describe("rerun helpers", () => {
  test("menu choices offer repository actions only for a workspace", () => {
    assert.deepEqual(menuChoices({ workspace: true }).map((choice) => choice.value), ["add", "remove", "role", "sync", "update", "settings", "exit"]);
    assert.ok(menuChoices({ workspace: true }).some((choice) => choice.value === "role" && choice.label === "change role"));
    assert.deepEqual(menuChoices({ workspace: false }).map((choice) => choice.value), ["update", "settings", "exit"]);
  });

  test("menu choices show convert only for installations that are not a Documentation Repo", () => {
    const docs = { repositories: [{ name: "d", role: "documentation" }] };
    const own = { repositories: [{ name: "a", role: "own" }] };
    assert.equal(convertible(null), true);
    assert.equal(convertible(own), true);
    assert.equal(convertible(docs), false);
    assert.deepEqual(menuChoices({ workspace: false, convertible: true }).map((choice) => choice.value), ["update", "settings", "convert", "exit"]);
    assert.ok(menuChoices({ workspace: true, convertible: true }).some((choice) => choice.value === "convert"));
    assert.ok(!menuChoices({ workspace: true, convertible: false }).some((choice) => choice.value === "convert"));
  });

  test("flags decide without the menu", () => {
    assert.equal(flagsDecide(parseCliArgs(["x"])), false);
    for (const extra of [["--non-interactive"], ["--operation", "setup"], ["--host", "codex-cli"], ["--remove-workspace-repo", "a"], ["--authorize"]]) {
      assert.equal(flagsDecide(parseCliArgs(["x", ...extra])), true, extra.join(" "));
    }
  });

  test("removeRepositories keeps order and refuses the Primary Repository", () => {
    const repositories = [
      { name: "app", url: "/r/app", branch: "main", role: "own" },
      { name: "a", url: "/r/a", branch: "main", role: "reference" },
      { name: "b", url: "/r/b", branch: "main", role: "own" },
    ];
    const context = { root: "/ws/repos/app", workspaceRoot: "/ws" };
    const result = removeRepositories(repositories, ["b"], context);
    assert.deepEqual(result.repositories.map((entry) => entry.name), ["app", "a"]);
    assert.deepEqual(result.removed.map(({ path }) => path), ["/ws/repos/b"]);
    assert.throws(() => removeRepositories(repositories, ["app"], context), RerunError);
    assert.throws(() => removeRepositories(repositories, ["zzz"], context), RerunError);
  });
});

describe("progress header (R18)", () => {
  test("the setup flow enters each applicable step once, in order", async () => {
    const steps = [];
    const ui = {
      out: () => {},
      box: () => {},
      diff: (text) => text,
      spinner: () => ({ stop() {} }),
      step: (index, total, label) => steps.push(`${index}/${total} ${label}`),
      close: () => {},
    };
    const args = parseCliArgs([target, "--host", "claude-code", "--mode", "workspace", "--primary-name", "app", ...AUTHORIZED]);
    assert.equal(await run(args, { ui }), 0);
    assert.deepEqual(steps, ["1/5 Documentation Repo", "2/5 Structure", "3/5 Settings", "4/5 Toolkit files", "5/5 Finish"]);
  });

  test("plain output without a TTY carries no step header", () => {
    const result = cli(target, ["--host", "claude-code", "--mode", "workspace", "--primary-name", "app", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.doesNotMatch(result.stdout, /Step \d+\/\d+/);
  });
});
