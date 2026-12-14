// Joining an existing workspace through the Primary Repository URL (PRD R9; AC-12).
// Remotes are local bare repositories reached through file:// URLs; no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { JoinError, describeJoin, joinedWorkspace, listedPrimaryName } from "../lib/join.mjs";
import { git, gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));
const AUTHORIZED = ["--non-interactive", "--authorize"];

let scratch;
let env;
let remotes;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-join-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  remotes = {
    product: makeRemote(scratch, "product-a", env),
    refX: makeRemote(scratch, "producer-x", env),
    own: makeRemote(scratch, "service-b", env),
  };
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const url = (remote) => pathToFileURL(remote.bare).href;

function setup(target, args, input = "") {
  return spawnSync(process.execPath, [BIN, target, "--host", "claude-code", ...args], { input, encoding: "utf8", env });
}

/** A teammate's workspace: the Primary Repository with committed toolkit files, pushed. */
function publishWorkspace() {
  const founder = join(scratch, "founder");
  const result = setup(founder, [
    "--primary-repo", url(remotes.product), "--primary-role", "own",
    "--workspace-repo", `producer-x=${url(remotes.refX)}`,
    "--workspace-repo", `service-b=${url(remotes.own)}:own`,
    ...AUTHORIZED,
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const checkout = join(founder, "repos", "product-a");
  git(checkout, ["add", "-A"], env);
  git(checkout, ["commit", "-q", "-m", "install agentic-toolkit"], env);
  git(checkout, ["push", "-q", "origin", "main"], env);
  return checkout;
}

test("joining clones every listed repository and writes only personal settings and INDEX.md (AC-12)", () => {
  publishWorkspace();
  const target = join(scratch, "joiner");
  const result = setup(target, ["--primary-repo", url(remotes.product), ...AUTHORIZED]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const primary = join(target, "repos", "product-a");
  assert.match(result.stdout, /Joining the workspace listed in \.agentic-toolkit\/workspace\.json \(3 repositories; list kept unchanged\):/);
  assert.match(result.stdout, /clone after setup: producer-x \(reference, main\)/);
  assert.match(result.stdout, /Workspace repositories: keeping \.agentic-toolkit\/workspace\.json/);
  assert.doesNotMatch(result.stdout, /^create: /m, "no toolkit file is written");
  assert.match(result.stdout, /^cloned: producer-x \(reference\)/m);
  assert.match(result.stdout, /^cloned: service-b \(own\)/m);
  assert.equal(git(join(target, "refs", "producer-x"), ["rev-parse", "HEAD"], env), git(remotes.refX.seed, ["rev-parse", "HEAD"], env));
  assert.ok(existsSync(join(target, "repos", "service-b", "README.md")));
  assert.equal(existsSync(join(target, "repos", "service-b", ".agentic-toolkit")), false, "further repositories get no toolkit files");
  assert.equal(git(primary, ["status", "--porcelain"], env), "", "tracked files unchanged; local.json is ignored");
  assert.deepEqual(JSON.parse(readFileSync(join(primary, ".agentic-toolkit/local.json"), "utf8")), {
    host: "claude-code", worktree_location: "workspace", worktree_base: null, workspace_root: target,
  });
  assert.deepEqual(readdirSync(target).sort(), ["INDEX.md", "refs", "repos", "worktrees"]);
  assert.match(readFileSync(join(target, "INDEX.md"), "utf8"), /\| service-b \| own \|/);
  assert.doesNotMatch(result.stdout, /Review the new toolkit files|First commit|First save/);
});

test("interactive join asks only personal settings, not further repositories", () => {
  publishWorkspace();
  const target = join(scratch, "joiner");
  // mode, URL, name (Enter), branch (Enter), stage 1; no role question, no repository loop; apply
  const input = `workspace\n${url(remotes.product)}\n\n\ny\ny\n`;
  const result = setup(target, [], input);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /Documentation Repo\?/, "an interactive join asks no role question; the role comes from workspace.json");
  assert.doesNotMatch(result.stdout, /add a workspace repository/);
  assert.doesNotMatch(result.stdout, /Store these bootstrap steps/, "the committed bootstrap configuration is kept");
  assert.ok(existsSync(join(target, "refs", "producer-x", "README.md")));
});

test("a clone whose workspace.json lists no own repository by that name stops before stage 2", () => {
  publishWorkspace();
  const target = join(scratch, "joiner");
  const result = setup(target, ["--primary-repo", url(remotes.product), "--primary-name", "renamed", ...AUTHORIZED]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /lists no own repository named renamed/);
  assert.match(result.stderr, /no toolkit files were written/);
  assert.equal(existsSync(join(target, "repos", "renamed", ".agentic-toolkit", "local.json")), false);
});

test("joinedWorkspace is null without a workspace list and describes the planned clones", () => {
  const checkout = publishWorkspace();
  assert.equal(joinedWorkspace(join(scratch, "seeds", "producer-x"), scratch), null);
  const joined = joinedWorkspace(checkout, join(scratch, "founder"));
  assert.equal(joined.self.name, "product-a");
  assert.match(describeJoin(joined), /present: producer-x/);
  const renamed = join(scratch, "ws", "repos", "other");
  git(scratch, ["clone", "-q", remotes.product.bare, renamed], env);
  assert.throws(() => joinedWorkspace(renamed, join(scratch, "ws")), JoinError);
});

/**
 * A workspace whose committed workspace.json lists its own repository as "app",
 * while the remote is named prim.git (the clone's derived name is "prim").
 */
function publishRenamedWorkspace() {
  const prim = makeRemote(scratch, "prim", env);
  const founder = join(scratch, "founder");
  const result = setup(founder, [
    "--primary-repo", url(prim), "--primary-name", "app", "--primary-role", "own", "--workspace-repo", `producer-x=${url(remotes.refX)}`, ...AUTHORIZED,
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const checkout = join(founder, "repos", "app");
  git(checkout, ["add", "-A"], env);
  git(checkout, ["commit", "-q", "-m", "install agentic-toolkit"], env);
  git(checkout, ["push", "-q", "origin", "main"], env);
  return prim;
}

test("a derived name unlike the single listed own repository renames the fresh clone to the listed name", () => {
  const prim = publishRenamedWorkspace();
  const target = join(scratch, "joiner");
  const result = setup(target, ["--primary-repo", url(prim), ...AUTHORIZED]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.ok(result.stdout.includes(
    `Renamed the fresh clone ${join(target, "repos", "prim")} to ${join(target, "repos", "app")}: ` +
    ".agentic-toolkit/workspace.json lists the own repository as app",
  ));
  assert.equal(existsSync(join(target, "repos", "prim")), false);
  assert.ok(existsSync(join(target, "repos", "app", ".agentic-toolkit", "local.json")));
  assert.equal(git(join(target, "repos", "app"), ["status", "--porcelain"], env), "");
  assert.ok(existsSync(join(target, "refs", "producer-x", "README.md")));
  assert.match(readFileSync(join(target, "INDEX.md"), "utf8"), /\| app \| own \|/);
});

test("the listed name is not adopted when its folder is taken; the fresh clone stays", () => {
  const prim = publishRenamedWorkspace();
  const target = join(scratch, "joiner");
  mkdirSync(join(target, "repos", "app"), { recursive: true });
  writeFileSync(join(target, "repos", "app", "notes.txt"), "keep\n");
  const result = setup(target, ["--primary-repo", url(prim), ...AUTHORIZED]);
  assert.equal(result.status, 2, result.stderr + result.stdout);
  assert.match(result.stderr, /lists the own repository as app, but .*repos\/app already exists/);
  assert.match(result.stderr, /no toolkit files were written/);
  assert.ok(existsSync(join(target, "repos", "prim", "README.md")));
  assert.equal(readFileSync(join(target, "repos", "app", "notes.txt"), "utf8"), "keep\n");
});

test("listedPrimaryName adopts only a single own entry", () => {
  const checkout = publishWorkspace();
  const workspace = join(scratch, "ws");
  const other = join(workspace, "repos", "other");
  git(scratch, ["clone", "-q", remotes.product.bare, other], env);
  assert.equal(listedPrimaryName(other, workspace), null, "two own entries are ambiguous");
  assert.equal(listedPrimaryName(checkout, join(scratch, "founder")), null, "the name already matches");
  assert.equal(listedPrimaryName(join(scratch, "seeds", "producer-x"), scratch), null, "no list");
});
