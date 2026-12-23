// Documentation Repo as Primary Repository (documentation-repo-team-setup-config,
// Phases 1, 2, 3 and 5): the founder marks the Primary Repository as documentation, commits
// and pushes; a second member joins through its URL and takes the team settings from
// the committed project.json. Code repositories listed next to it receive no toolkit
// files. Remotes are local bare repositories via file:// URLs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { listedPrimaryName } from "../lib/join.ts";
import { loadRecord, saveRecord, sha256 } from "../lib/state/record.ts";
import { git, gitEnv, makeRemote, pushCommit } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));
const AUTHORIZED = ["--non-interactive", "--authorize"];
const TOOLKIT_DIRS = [".agentic-toolkit", ".claude"];

let scratch;
let env;
let remotes;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-docrepo-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  remotes = {
    docs: makeRemote(scratch, "team-docs", env),
    product: makeRemote(scratch, "product-a", env),
    service: makeRemote(scratch, "service-b", env),
    refX: makeRemote(scratch, "producer-x", env),
  };
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const url = (remote) => pathToFileURL(remote.bare).href;

function setup(target, args, input = "") {
  return spawnSync(process.execPath, [BIN, target, "--host", "claude-code", ...args], { input, encoding: "utf8", env });
}

/** Setup without the --host the founder's helper passes. */
function setupWithout(target, args, input = "") {
  return spawnSync(process.execPath, [BIN, target, ...args], { input, encoding: "utf8", env });
}

const TEAM_SETTINGS = { schema_version: 1, hosts: ["claude-code"], skills: ["setup-worktree"], branch_prefix: "" };

/** Every file below path, relative, with its sha256 (byte comparison of two trees). */
function treeHashes(path, prefix = "") {
  const hashes = {};
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(hashes, treeHashes(join(path, entry.name), relative));
    else hashes[relative] = createHash("sha256").update(readFileSync(join(path, entry.name))).digest("hex");
  }
  return hashes;
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** The founder's first setup: the Documentation Repo with two code repositories and a reference. */
function founderSetup(extra = []) {
  const founder = join(scratch, "founder");
  const result = setup(founder, [
    "--primary-repo", url(remotes.docs), "--primary-role", "documentation",
    "--workspace-repo", `product-a=${url(remotes.product)}:own`,
    "--workspace-repo", `service-b=${url(remotes.service)}:own`,
    "--workspace-repo", `producer-x=${url(remotes.refX)}:reference`,
    ...extra,
    ...AUTHORIZED,
  ]);
  return { founder, result };
}

/** Commit everything the founder's setup wrote and push it to the shared remote. */
function publish(checkout) {
  git(checkout, ["add", "-A"], env);
  git(checkout, ["commit", "-q", "-m", "install agentic-toolkit"], env);
  git(checkout, ["push", "-q", "origin", "main"], env);
}

/** Assert that a code repository clone carries no toolkit files at all. */
function assertNoToolkitFiles(path) {
  assert.ok(existsSync(join(path, "README.md")), `${path} is cloned`);
  for (const name of TOOLKIT_DIRS) assert.equal(existsSync(join(path, name)), false, `${path}/${name}`);
  assert.deepEqual(readdirSync(path).sort(), [".git", "README.md"], `${path} holds only its own files`);
}

test("first setup marks the Documentation Repo; a second member joins it through its URL (AC 1, 2, 4)", () => {
  const { founder, result } = founderSetup();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const docs = join(founder, "repos", "team-docs");
  assert.match(result.stdout, /^ {2}this repository: team-docs \(documentation, main\) at /m);
  assert.match(result.stdout, /^create: team\/README\.md$/m);
  assert.match(result.stdout, /^create: \.claude\/skills\/create-task\/SKILL\.md$/m);
  assert.match(result.stdout, /^Worktree location: workspace \(.*\/worktrees\/<repository>\/<slug>; code repositories only: worktree\.ts <slug> --repo <repository>\)$/m);
  assert.doesNotMatch(result.stdout, /worktrees\/team-docs\//, "the documentation repo never gets a task worktree");
  assert.match(result.stdout, /^cloned: product-a \(own\)/m);
  assert.match(result.stdout, /^cloned: service-b \(own\)/m);
  assert.match(result.stdout, /^cloned: producer-x \(reference\)/m);

  // Layout of the Documentation Repo: managed skills, settings, and the free team area.
  assert.ok(existsSync(join(docs, ".claude", "skills", "create-task", "SKILL.md")));
  for (const file of ["workspace.json", "project.json", "worktree.json", "managed.json", "local.json", "bin/workspace.ts", "bin/worktree.ts"]) {
    assert.ok(existsSync(join(docs, ".agentic-toolkit", file)), file);
  }
  // Team settings (Phase 2): committed and managed; the host is no personal value.
  assert.match(result.stdout, /^create: \.agentic-toolkit\/project\.json$/m);
  assert.deepEqual(readJson(join(docs, ".agentic-toolkit/project.json")), TEAM_SETTINGS);
  assert.ok(".agentic-toolkit/project.json" in readJson(join(docs, ".agentic-toolkit/managed.json")).files);
  assert.deepEqual(readJson(join(docs, ".agentic-toolkit/local.json")), {
    worktree_location: "workspace", worktree_base: null, workspace_root: founder,
  });
  assert.match(readFileSync(join(docs, "team", "README.md"), "utf8"), /^# Team Area\n/);
  assert.equal(existsSync(join(docs, "tasks")), false, "tasks/ is created by the skills, not by the installer");
  assert.equal("team/README.md" in readJson(join(docs, ".agentic-toolkit/managed.json")).files, false);
  // Orientation file: created once for the claude-code host, never recorded.
  assert.match(result.stdout, /^create: CLAUDE\.md$/m);
  assert.ok(result.stdout.indexOf("create: CLAUDE.md") < result.stdout.indexOf("cloned: product-a"), "shown in the preview before sync");
  assert.match(readFileSync(join(docs, "CLAUDE.md"), "utf8"), /^# Team Workspace Orientation\n/);
  assert.equal("CLAUDE.md" in readJson(join(docs, ".agentic-toolkit/managed.json")).files, false);

  // Code repositories next to it get nothing.
  assertNoToolkitFiles(join(founder, "repos", "product-a"));
  assertNoToolkitFiles(join(founder, "repos", "service-b"));
  assertNoToolkitFiles(join(founder, "refs", "producer-x"));

  const listed = readJson(join(docs, ".agentic-toolkit/workspace.json"));
  assert.deepEqual(listed.repositories.map((entry) => [entry.name, entry.role]), [
    ["team-docs", "documentation"], ["product-a", "own"], ["service-b", "own"], ["producer-x", "reference"],
  ]);
  const index = readFileSync(join(founder, "INDEX.md"), "utf8");
  assert.match(index, /\| team-docs \| documentation \|/);
  assert.match(index, /`repos\/team-docs\/tasks\/<slug>\/` on its `main` branch/);
  publish(docs);

  const joiner = join(scratch, "joiner");
  const joined = setup(joiner, ["--primary-repo", url(remotes.docs), ...AUTHORIZED]);
  assert.equal(joined.status, 0, joined.stderr + joined.stdout);
  const joinedDocs = join(joiner, "repos", "team-docs");
  assert.match(joined.stdout, /Joining the workspace listed in \.agentic-toolkit\/workspace\.json \(4 repositories; list kept unchanged\):/);
  assert.match(joined.stdout, /Workspace repositories: keeping \.agentic-toolkit\/workspace\.json \(team-docs: documentation, product-a: own, service-b: own, producer-x: reference\)/);
  assert.doesNotMatch(joined.stdout, /^create: /m, "the joiner writes no toolkit file, not even the team area");
  assert.match(joined.stdout, /^Worktree location: workspace \(.*\/worktrees\/<repository>\/<slug>; code repositories only: worktree\.ts <slug> --repo <repository>\)$/m);
  assert.doesNotMatch(joined.stdout, /worktrees\/team-docs\//, "no task worktree path for the documentation repo at join");
  assert.deepEqual(readJson(join(joinedDocs, ".agentic-toolkit/workspace.json")), listed, "both workspaces list the same entries");
  assert.equal(git(joinedDocs, ["status", "--porcelain"], env), "", "tracked files unchanged; local.json is ignored");
  assert.deepEqual(readJson(join(joinedDocs, ".agentic-toolkit/local.json")), {
    worktree_location: "workspace", worktree_base: null, workspace_root: joiner,
  });
  assert.ok(existsSync(join(joinedDocs, "team", "README.md")), "the team area arrives with the clone");
  assert.ok(existsSync(join(joinedDocs, "CLAUDE.md")), "the orientation file arrives with the clone");
  assertNoToolkitFiles(join(joiner, "repos", "product-a"));
  assertNoToolkitFiles(join(joiner, "repos", "service-b"));
  assertNoToolkitFiles(join(joiner, "refs", "producer-x"));
  assert.match(readFileSync(join(joiner, "INDEX.md"), "utf8"), /\| team-docs \| documentation \|/);
});

test("an existing CLAUDE.md gets an optional append: skipped without approval, appended with it, not proposed again", () => {
  const own = "# Team Docs Rules\n\nWrite in English.\n";
  pushCommit(remotes.docs, "CLAUDE.md", own, env);

  // Non-interactive without approval: the append is shown, skipped with a hint, setup completes.
  const { founder, result } = founderSetup();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const docs = join(founder, "repos", "team-docs");
  assert.match(result.stdout, /^optional, approval required: CLAUDE\.md$/m);
  assert.match(result.stdout, /^\+## Team Workspace Orientation$/m, "the diff is shown");
  assert.match(result.stdout, /^skipped: CLAUDE\.md left unchanged; orientation not added$/m);
  const hint = /^ {2}to apply it, pass --approve-change (CLAUDE\.md=[0-9a-f]{64}:[0-9a-f]{64}) in this setup run; later reruns do not propose it again$/m.exec(result.stdout);
  assert.ok(hint, result.stdout);
  assert.doesNotMatch(result.stdout, /Operation stopped before writes/);
  assert.equal(readFileSync(join(docs, "CLAUDE.md"), "utf8"), own, "left unchanged");
  assert.ok(existsSync(join(docs, "team", "README.md")), "the rest of setup is applied");
  assert.equal("CLAUDE.md" in readJson(join(docs, ".agentic-toolkit/managed.json")).files, false);
  assert.match(result.stdout, /^cloned: product-a \(own\)/m);

  // A rerun does not ask again.
  const rerun = setupWithout(docs, AUTHORIZED);
  assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
  assert.doesNotMatch(rerun.stdout, /CLAUDE\.md/);
  assert.match(rerun.stdout, /Nothing to change/);

  // The hinted approval in the setup run appends the section; the existing bytes stay the prefix.
  const second = join(scratch, "second");
  const approved = setup(second, [
    "--primary-repo", url(remotes.docs), "--primary-role", "documentation",
    "--workspace-repo", `product-a=${url(remotes.product)}:own`,
    "--approve-change", hint[1],
    ...AUTHORIZED,
  ]);
  assert.equal(approved.status, 0, approved.stderr + approved.stdout);
  assert.match(approved.stdout, /^update: CLAUDE\.md$/m);
  assert.doesNotMatch(approved.stdout, /^skipped: /m);
  const secondDocs = join(second, "repos", "team-docs");
  const appended = readFileSync(join(secondDocs, "CLAUDE.md"), "utf8");
  assert.ok(appended.startsWith(`${own}\n## Team Workspace Orientation\n`), appended);
  assert.equal("CLAUDE.md" in readJson(join(secondDocs, ".agentic-toolkit/managed.json")).files, false);
  assertNoToolkitFiles(join(second, "repos", "product-a"));

  const again = setupWithout(secondDocs, AUTHORIZED);
  assert.equal(again.status, 0, again.stderr + again.stdout);
  assert.doesNotMatch(again.stdout, /CLAUDE\.md/);
  assert.equal(readFileSync(join(secondDocs, "CLAUDE.md"), "utf8"), appended);
});

test("interactive setup: declining the optional CLAUDE.md diff skips only that file", () => {
  const own = "# Team Docs Rules\n";
  pushCommit(remotes.docs, "CLAUDE.md", own, env);
  const founder = join(scratch, "founder");
  // name and branch defaults, stage 1 approval, no further repository, no details, decline the CLAUDE.md diff, apply
  const result = setup(founder, ["--primary-repo", url(remotes.docs), "--primary-role", "documentation"], "\n\ny\n\nn\nn\ny\n");
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^optional existing-file review: CLAUDE\.md$/m);
  assert.ok(result.stdout.includes("Approve this exact diff for CLAUDE.md? (No leaves it unchanged; setup continues.)"));
  assert.match(result.stdout, /skipped: CLAUDE\.md left unchanged; orientation not added$/m);
  assert.doesNotMatch(result.stdout, /--approve-change CLAUDE\.md/, "no flag hint in an interactive run");
  const docs = join(founder, "repos", "team-docs");
  assert.equal(readFileSync(join(docs, "CLAUDE.md"), "utf8"), own);
  assert.ok(existsSync(join(docs, "team", "README.md")));

  const rerun = setupWithout(docs, AUTHORIZED);
  assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
  assert.doesNotMatch(rerun.stdout, /CLAUDE\.md/, "a declined append is not asked again");
});

test("a Codex CLI founder gets AGENTS.md as orientation file; no CLAUDE.md, nothing in the code repository", () => {
  const founder = join(scratch, "founder");
  const result = setupWithout(founder, [
    "--host", "codex-cli",
    "--primary-repo", url(remotes.docs), "--primary-role", "documentation",
    "--workspace-repo", `product-a=${url(remotes.product)}:own`,
    ...AUTHORIZED,
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const docs = join(founder, "repos", "team-docs");
  assert.match(result.stdout, /^create: AGENTS\.md$/m);
  assert.doesNotMatch(result.stdout, /CLAUDE\.md/);
  assert.match(readFileSync(join(docs, "AGENTS.md"), "utf8"), /^# Team Workspace Orientation\n/);
  assert.equal(existsSync(join(docs, "CLAUDE.md")), false);
  assert.equal("AGENTS.md" in readJson(join(docs, ".agentic-toolkit/managed.json")).files, false);
  const product = join(founder, "repos", "product-a");
  assert.deepEqual(readdirSync(product).sort(), [".git", "README.md"], "the code repository gets no toolkit files");
});

test("an existing AGENTS.md gets the optional append for Copilot in VS Code: skipped without approval, appended with it", () => {
  const own = "# Agent Rules\n";
  pushCommit(remotes.docs, "AGENTS.md", own, env);
  const args = (extra = []) => [
    "--host", "copilot-vscode",
    "--primary-repo", url(remotes.docs), "--primary-role", "documentation",
    "--workspace-repo", `product-a=${url(remotes.product)}:own`,
    ...extra, ...AUTHORIZED,
  ];
  const first = join(scratch, "first");
  const skipped = setupWithout(first, args());
  assert.equal(skipped.status, 0, skipped.stderr + skipped.stdout);
  assert.match(skipped.stdout, /^optional, approval required: AGENTS\.md$/m);
  assert.match(skipped.stdout, /^skipped: AGENTS\.md left unchanged; orientation not added$/m);
  assert.doesNotMatch(skipped.stdout, /Operation stopped before writes/);
  const hint = /--approve-change (AGENTS\.md=[0-9a-f]{64}:[0-9a-f]{64})/.exec(skipped.stdout);
  assert.ok(hint, skipped.stdout);
  assert.equal(readFileSync(join(first, "repos", "team-docs", "AGENTS.md"), "utf8"), own);

  const second = join(scratch, "second");
  const approved = setupWithout(second, args(["--approve-change", hint[1]]));
  assert.equal(approved.status, 0, approved.stderr + approved.stdout);
  assert.match(approved.stdout, /^update: AGENTS\.md$/m);
  const secondDocs = join(second, "repos", "team-docs");
  assert.ok(readFileSync(join(secondDocs, "AGENTS.md"), "utf8").startsWith(`${own}\n## Team Workspace Orientation\n`));
  assert.equal(existsSync(join(secondDocs, ".github", "copilot-instructions.md")), false);
  assert.equal("AGENTS.md" in readJson(join(secondDocs, ".agentic-toolkit/managed.json")).files, false);
});

test("a derived clone name is replaced by the listed Documentation Repo name, even next to several code repositories", () => {
  const { founder, result } = founderSetup(["--primary-name", "docs"]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const docs = join(founder, "repos", "docs");
  assert.equal(readJson(join(docs, ".agentic-toolkit/workspace.json")).repositories[0].name, "docs");
  publish(docs);
  const other = join(scratch, "ws", "repos", "other");
  git(scratch, ["clone", "-q", remotes.docs.bare, other], env);
  assert.equal(listedPrimaryName(other, join(scratch, "ws")), "docs", "two own entries are not ambiguous next to a documentation entry");

  const joiner = join(scratch, "joiner");
  const joined = setup(joiner, ["--primary-repo", url(remotes.docs), ...AUTHORIZED]);
  assert.equal(joined.status, 0, joined.stderr + joined.stdout);
  assert.ok(joined.stdout.includes(
    `Renamed the fresh clone ${join(joiner, "repos", "team-docs")} to ${join(joiner, "repos", "docs")}: ` +
    ".agentic-toolkit/workspace.json lists the documentation repository as docs",
  ));
  assert.ok(existsSync(join(joiner, "repos", "docs", ".agentic-toolkit", "local.json")));
  assertNoToolkitFiles(join(joiner, "repos", "product-a"));
});

test("interactive first setup asks the Documentation Repo question once; yes previews team/README.md as a new file", () => {
  const target = join(scratch, "founder");
  // Documentation Repo: yes, structure approval, no further repository, show the details, apply, first commit declined
  const result = setup(target, ["--mode", "workspace", "--primary-name", "team-docs"], "y\ny\n\ny\ny\nn\n");
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(result.stdout.match(/Is this repository the Documentation Repo\? \[Y\/n\] /g)?.length, 1);
  assert.ok(result.stdout.indexOf("Documentation Repo? [Y/n]") < result.stdout.indexOf("Create these folders and repositories?"), "the role comes before the structure box");
  assert.equal(result.stdout.match(/Your team workspace/g)?.length, 1, "the introduction appears once");
  assert.match(result.stdout, /^New files: \d+ skills?, .*\d+ other files?$/m);
  assert.match(result.stdout, /^create: team\/README\.md$/m, "Show the details? answered yes lists the new files");
  assert.ok(result.stdout.indexOf("create: team/README.md") < result.stdout.indexOf("Write these toolkit files now?"), "shown in the preview");
  const docs = join(target, "repos", "team-docs");
  assert.equal(readJson(join(docs, ".agentic-toolkit/workspace.json")).repositories[0].role, "documentation");
  assert.ok(existsSync(join(docs, "team", "README.md")));

  const flagged = join(scratch, "flagged");
  // --primary-role answers the question: structure approval, no further repository, no details, apply, first commit declined
  const given = setup(flagged, ["--mode", "workspace", "--primary-name", "app", "--primary-role", "own"], "y\n\nn\ny\nn\n");
  assert.equal(given.status, 0, given.stderr + given.stdout);
  assert.doesNotMatch(given.stdout, /Documentation Repo\?/);
  assert.doesNotMatch(given.stdout, /team\/README\.md/);
});

test("--primary-role is rejected outside workspace mode and with unknown values", () => {
  const target = join(scratch, "single");
  for (const args of [
    ["--primary-role", "reference"],
    ["--primary-role", "documentation", "--mode", "single"],
    ["--primary-role", "documentation", "--no-worktree"],
    ["--primary-role", "documentation", "--worktree-location", "home"],
  ]) {
    const result = setup(target, [...args, ...AUTHORIZED]);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, /argument --primary-role: /, args.join(" "));
    assert.equal(existsSync(target), false, "nothing created");
  }
});

test("without --primary-role first setup lists the Primary Repository as documentation (D1); --primary-role own opts out", () => {
  const founder = join(scratch, "founder");
  const result = setup(founder, ["--primary-repo", url(remotes.docs), "--workspace-repo", `product-a=${url(remotes.product)}:own`, ...AUTHORIZED]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const docs = join(founder, "repos", "team-docs");
  assert.deepEqual(readJson(join(docs, ".agentic-toolkit/workspace.json")).repositories.map((entry) => entry.role), ["documentation", "own"]);
  assert.ok(existsSync(join(docs, "team", "README.md")), "team area with the documentation role");
  assert.doesNotMatch(result.stdout, /Your team workspace/, "no introduction without interaction");

  const optedOut = join(scratch, "opted-out");
  const own = setup(optedOut, ["--primary-repo", url(remotes.docs), "--primary-role", "own", "--workspace-repo", `product-a=${url(remotes.product)}:own`, ...AUTHORIZED]);
  assert.equal(own.status, 0, own.stderr + own.stdout);
  const ownDocs = join(optedOut, "repos", "team-docs");
  assert.deepEqual(readJson(join(ownDocs, ".agentic-toolkit/workspace.json")).repositories.map((entry) => entry.role), ["own", "own"]);
  assert.equal(existsSync(join(ownDocs, "team")), false, "no team area without the documentation role");
});

describe("team settings in project.json (Phase 2)", () => {
  let founderDocs;
  beforeEach(() => {
    const { founder, result } = founderSetup();
    assert.equal(result.status, 0, result.stderr + result.stdout);
    founderDocs = join(founder, "repos", "team-docs");
    publish(founderDocs);
  });

  test("a joiner without --host or --include-optional gets byte-identical managed files and skills (AC 5-7)", () => {
    const joiner = join(scratch, "joiner");
    const joined = setupWithout(joiner, ["--primary-repo", url(remotes.docs), ...AUTHORIZED]);
    assert.equal(joined.status, 0, joined.stderr + joined.stdout);
    const joinedDocs = join(joiner, "repos", "team-docs");
    assert.match(joined.stdout, /^Team settings from \.agentic-toolkit\/project\.json: host claude-code, optional skills: setup-worktree$/m);
    assert.doesNotMatch(joined.stdout, /^host \[/m, "no host question");
    assert.doesNotMatch(joined.stdout, /^(create|update): /m, "no managed file differs");
    assert.equal(git(joinedDocs, ["status", "--porcelain"], env), "", "tracked files unchanged");

    const record = readJson(join(founderDocs, ".agentic-toolkit/managed.json"));
    assert.deepEqual(readJson(join(joinedDocs, ".agentic-toolkit/managed.json")), record);
    for (const [path, entry] of Object.entries(record.files)) {
      const bytes = readFileSync(join(joinedDocs, ...path.split("/")));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.output_sha256, path);
    }
    assert.deepEqual(treeHashes(join(joinedDocs, ".claude")), treeHashes(join(founderDocs, ".claude")), "skill tree byte for byte");
    assert.deepEqual(readJson(join(joinedDocs, ".agentic-toolkit/local.json")), {
      worktree_location: "workspace", worktree_base: null, workspace_root: joiner,
    });
  });

  test("an interactive joiner is asked only personal questions, no host", () => {
    const joiner = join(scratch, "joiner");
    // name, branch, stage 1 approval, apply (the target is the workspace root); no role question
    const joined = setupWithout(joiner, ["--primary-repo", url(remotes.docs)], "\n\ny\ny\n");
    assert.equal(joined.status, 0, joined.stderr + joined.stdout);
    assert.doesNotMatch(joined.stdout, /Documentation Repo\?/, "an interactive join asks no role question");
    assert.equal(readJson(join(joiner, "repos", "team-docs", ".agentic-toolkit/workspace.json")).repositories[0].role, "documentation", "the role comes from the committed workspace.json");
    assert.doesNotMatch(joined.stdout, /host \[/, "no host question");
    assert.deepEqual(
      readJson(join(joiner, "repos", "team-docs", ".agentic-toolkit/managed.json")),
      readJson(join(founderDocs, ".agentic-toolkit/managed.json")),
    );
  });

  test("a joiner passing another --host stops without writing toolkit files", () => {
    const joiner = join(scratch, "joiner");
    const joined = setupWithout(joiner, ["--primary-repo", url(remotes.docs), "--host", "codex-cli", ...AUTHORIZED]);
    assert.equal(joined.status, 2, joined.stderr + joined.stdout);
    assert.match(joined.stderr, /--host codex-cli: \.agentic-toolkit\/project\.json sets the team host claude-code; omit --host to use it/);
    assert.match(joined.stderr, /The folders and repositories created before stay; no toolkit files were written\./);
    const joinedDocs = join(joiner, "repos", "team-docs");
    assert.equal(git(joinedDocs, ["status", "--porcelain", "--ignored"], env), "", "no file written in the clone");
    assert.equal(existsSync(join(joinedDocs, ".agentic-toolkit", "local.json")), false);
    assert.equal(existsSync(join(joinedDocs, ".codex")), false);
    assert.equal(existsSync(join(joiner, "INDEX.md")), false, "no workspace sync");
    assert.equal(existsSync(join(joiner, "repos", "product-a")), false, "no further clone");

    const extra = setupWithout(join(scratch, "other"), ["--primary-repo", url(remotes.docs), "--include-optional", "unknown-skill", ...AUTHORIZED]);
    assert.equal(extra.status, 2, extra.stderr + extra.stdout);
    assert.match(extra.stderr, /--include-optional unknown-skill: \.agentic-toolkit\/project\.json sets the team's optional skills \(setup-worktree\)/);
  });

  test("a rerun with another --host stops; the settings menu shows the project.json diff before writing", () => {
    const flagged = setupWithout(founderDocs, ["--host", "codex-cli", ...AUTHORIZED]);
    assert.equal(flagged.status, 2, flagged.stderr + flagged.stdout);
    assert.match(flagged.stderr, /--host codex-cli: \.agentic-toolkit\/project\.json sets the team host claude-code/);
    assert.equal(git(founderDocs, ["status", "--porcelain"], env), "", "nothing changed");

    const update = setupWithout(founderDocs, AUTHORIZED);
    assert.equal(update.status, 0, update.stderr + update.stdout);
    assert.match(update.stdout, /Nothing to change/, "the team host applies without --host");

    // action, host, keep bootstrap steps, apply
    const result = setupWithout(founderDocs, [], ["settings", "codex-cli", "n", "y", ""].join("\n"));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^Host switch: /m);
    assert.match(result.stdout, /^team settings update: \.agentic-toolkit\/project\.json$/m);
    assert.match(result.stdout, /^- {4}"claude-code"$/m);
    assert.match(result.stdout, /^\+ {4}"codex-cli"$/m);
    assert.ok(result.stdout.indexOf("team settings update") < result.stdout.indexOf("Write these toolkit files now?"), "diff shown before the approval");
    assert.deepEqual(readJson(join(founderDocs, ".agentic-toolkit/project.json")), { ...TEAM_SETTINGS, hosts: ["codex-cli"] });
    assert.equal("host" in readJson(join(founderDocs, ".agentic-toolkit/local.json")), false);
    assert.ok(existsSync(join(founderDocs, ".agents", "skills", "create-task", "SKILL.md")));
  });
});

test("a malformed committed project.json stops the join after stage 1", () => {
  const { founder, result } = founderSetup();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const docs = join(founder, "repos", "team-docs");
  writeFileSync(join(docs, ".agentic-toolkit", "project.json"), "{ broken\n");
  publish(docs);
  const joined = setupWithout(join(scratch, "joiner"), ["--primary-repo", url(remotes.docs), ...AUTHORIZED]);
  assert.equal(joined.status, 2, joined.stderr + joined.stdout);
  assert.match(joined.stderr, /cannot read \.agentic-toolkit\/project\.json: /);
  assert.match(joined.stderr, /no toolkit files were written/);
});

describe("settings registry findings (Phase 3)", () => {
  test("a join names a malformed committed test-management.json as invalid and still completes", () => {
    const { founder, result } = founderSetup();
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const docs = join(founder, "repos", "team-docs");
    assert.doesNotMatch(result.stdout, /Settings need attention/, "a fresh setup has no findings");
    writeFileSync(join(docs, ".agentic-toolkit", "test-management.json"), '{ "system": "zephyr-scale", }\n');
    publish(docs);

    const joiner = join(scratch, "joiner");
    const joined = setupWithout(joiner, ["--primary-repo", url(remotes.docs), ...AUTHORIZED]);
    assert.equal(joined.status, 0, joined.stderr + joined.stdout);
    assert.match(joined.stdout, /^Settings need attention \(1\):$/m);
    assert.match(joined.stdout, /^ {2}invalid \.agentic-toolkit\/test-management\.json \(written by create-test-plan, shared\): /m);
    assert.ok(
      joined.stdout.indexOf("Settings need attention") < joined.stdout.indexOf("cloned: product-a"),
      "reported with the join announcement, before the workspace sync",
    );
    const joinedDocs = join(joiner, "repos", "team-docs");
    assert.ok(existsSync(join(joinedDocs, ".agentic-toolkit", "local.json")), "the join completed");
    assert.ok(existsSync(join(joiner, "repos", "product-a", "README.md")), "the workspace was synced");
    assert.equal(
      readFileSync(join(joinedDocs, ".agentic-toolkit", "test-management.json"), "utf8"),
      '{ "system": "zephyr-scale", }\n',
      "the skill-owned file is reported, never rewritten",
    );
  });

  test("a rerun warns when managed.json was written by a newer toolkit", () => {
    const { founder, result } = founderSetup();
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const docs = join(founder, "repos", "team-docs");
    const recordPath = join(docs, ".agentic-toolkit", "managed.json");
    const current = readJson(recordPath).toolkit_version;
    const clean = setupWithout(docs, AUTHORIZED);
    assert.equal(clean.status, 0, clean.stderr + clean.stdout);
    assert.doesNotMatch(clean.stdout, /Toolkit version:|Settings need attention/);

    writeFileSync(recordPath, `${JSON.stringify({ ...readJson(recordPath), toolkit_version: "99.0.0" }, null, 2)}\n`);
    const newer = readFileSync(recordPath);
    const rerun = setupWithout(docs, AUTHORIZED);
    assert.ok(rerun.stdout.includes(
      `Toolkit version: .agentic-toolkit/managed.json was written by agentic-toolkit 99.0.0; this toolkit is ${current}.`,
    ), rerun.stdout);
    assert.ok(rerun.stdout.indexOf("Toolkit version:") < rerun.stdout.indexOf("Workspace repositories:"), "warned before the plan");
    // The older toolkit would rewrite the record with its own version: that diff still
    // needs an explicit approval, so nothing is downgraded silently.
    assert.equal(rerun.status, 2, rerun.stderr + rerun.stdout);
    assert.match(rerun.stdout, /managed-file diff requires approval: \.agentic-toolkit\/managed\.json/);
    assert.deepEqual(readFileSync(recordPath), newer);
  });
});

describe("per-repository worktree bootstrap (Phase 5)", () => {
  test("steps detected in a code repository's clone are proposed, stored only when confirmed, then kept", () => {
    const { founder, result } = founderSetup();
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /When a task needs changes in product-a, create a separate working copy: bun \.agentic-toolkit\/bin\/worktree\.ts <slug> --repo product-a/);
    assert.match(result.stdout, /When a task needs changes in service-b, create a separate working copy/);
    assert.doesNotMatch(result.stdout, /for producer-x when a task needs it/, "a reference repository gets no worktree step");
    assert.match(result.stdout, /When a task needs changes in service-b, create a separate working copy/);
    const docs = join(founder, "repos", "team-docs");
    publish(docs);
    pushCommit(remotes.product, "package-lock.json", "{}\n", env);
    const sync = spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/workspace.ts"), "sync"], { cwd: docs, encoding: "utf8", env });
    assert.equal(sync.status, 0, sync.stderr + sync.stdout);
    const path = join(docs, ".agentic-toolkit", "worktree-repos", "product-a.json");

    const unconfirmed = setupWithout(docs, AUTHORIZED);
    assert.equal(unconfirmed.status, 0, unconfirmed.stderr + unconfirmed.stdout);
    assert.ok(unconfirmed.stdout.includes(
      `Worktree bootstrap proposal for product-a (detected in ${join(founder, "repos", "product-a")}):\n  copy: (none)\n  commands: npm ci\n`,
    ), unconfirmed.stdout);
    assert.match(unconfirmed.stdout, /Detected steps are not stored without confirmation/);
    assert.doesNotMatch(unconfirmed.stdout, /proposal for service-b/, "nothing detected: no proposal");
    assert.equal(existsSync(path), false, "nothing stored without confirmation");

    // action update, store the steps, approve the managed.json diff, apply
    const confirmed = setupWithout(docs, [], "update\ny\ny\ny\n");
    assert.equal(confirmed.status, 0, confirmed.stderr + confirmed.stdout);
    assert.match(confirmed.stdout, /^create: \.agentic-toolkit\/worktree-repos\/product-a\.json$/m);
    assert.deepEqual(readJson(path), { copy: [], commands: ["npm ci"] });
    assert.ok(".agentic-toolkit/worktree-repos/product-a.json" in readJson(join(docs, ".agentic-toolkit/managed.json")).files);
    assertNoToolkitFiles(join(founder, "repos", "service-b"));

    const kept = setupWithout(docs, AUTHORIZED);
    assert.equal(kept.status, 0, kept.stderr + kept.stdout);
    assert.match(kept.stdout, /^Worktree bootstrap for product-a: keeping \.agentic-toolkit\/worktree-repos\/product-a\.json \(copy: none; commands: npm ci\)$/m);
    assert.match(kept.stdout, /Nothing to change/);

    const status = spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/workspace.ts"), "status"], { cwd: docs, encoding: "utf8", env });
    assert.match(status.stdout, /^ {2}ok {6}\.agentic-toolkit\/worktree-repos\/product-a\.json \(written by the installer, shared\)$/m);
  });
});

describe("code repositories are writable and ready for worktrees (Phase 2)", () => {
  test("--workspace-repo without a role is own in a documentation workspace and reference next to an own Primary Repository (D4)", () => {
    const founder = join(scratch, "founder");
    const docs = setup(founder, ["--primary-repo", url(remotes.docs), "--workspace-repo", `product-a=${url(remotes.product)}`, ...AUTHORIZED]);
    assert.equal(docs.status, 0, docs.stderr + docs.stdout);
    assert.deepEqual(readJson(join(founder, "repos", "team-docs", ".agentic-toolkit/workspace.json")).repositories.map((entry) => entry.role), ["documentation", "own"]);
    const other = join(scratch, "other");
    const own = setup(other, ["--primary-repo", url(remotes.docs), "--primary-role", "own", "--workspace-repo", `product-a=${url(remotes.product)}`, ...AUTHORIZED]);
    assert.equal(own.status, 0, own.stderr + own.stdout);
    assert.deepEqual(readJson(join(other, "repos", "team-docs", ".agentic-toolkit/workspace.json")).repositories.map((entry) => entry.role), ["own", "reference"]);
  });

  test("rerun add gives own, proposes the lockfile bootstrap in the same run and worktree.ts --repo plans a worktree", () => {
    const { founder, result } = founderSetup();
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const docs = join(founder, "repos", "team-docs");
    publish(docs);
    const added = makeRemote(scratch, "svc-c", env);
    pushCommit(added, "package-lock.json", "{}\n", env);
    // action, URL, accept the proposal, blank URL ends; workspace.json diff, record diff, apply;
    // after the sync: store the detected bootstrap steps, record diff, apply the follow-up plan
    const input = ["add", url(added), "", "", "y", "y", "y", "y", "y", "y", ""].join("\n");
    const rerun = setupWithout(docs, [], input);
    assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
    assert.match(rerun.stdout, /proposed: svc-c \(own, main\)/);
    assert.match(rerun.stdout, /own: source code you work on: the AI changes it, but only in separate working copies/);
    assert.match(rerun.stdout, /^cloned: svc-c \(own\)/m);
    const cloned = rerun.stdout.indexOf("cloned: svc-c (own)");
    const proposal = rerun.stdout.indexOf("Worktree bootstrap proposal for svc-c");
    const stored = rerun.stdout.indexOf("create: .agentic-toolkit/worktree-repos/svc-c.json");
    assert.ok(cloned >= 0 && proposal > cloned && stored > proposal, rerun.stdout);
    assert.equal(rerun.stdout.split("create: .agentic-toolkit/worktree-repos/").length, 2, "the follow-up plan holds only this file");
    assert.deepEqual(readJson(join(docs, ".agentic-toolkit/worktree-repos/svc-c.json")), { copy: [], commands: ["npm ci"] });
    assert.match(rerun.stdout, /When a task needs changes in svc-c, create a separate working copy: bun \.agentic-toolkit\/bin\/worktree\.ts <slug> --repo svc-c/);
    assert.ok(".agentic-toolkit/worktree-repos/svc-c.json" in readJson(join(docs, ".agentic-toolkit/managed.json")).files);

    git(docs, ["config", "user.name", "Test"], env);
    mkdirSync(join(docs, "tasks", "demo"), { recursive: true });
    const init = spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/task.ts"), "status", "demo", "--init"], { cwd: docs, encoding: "utf8", env });
    assert.equal(init.status, 0, init.stderr + init.stdout);
    const worktree = spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/worktree.ts"), "demo", "--repo", "svc-c", "--dry-run"], { cwd: docs, encoding: "utf8", env });
    assert.equal(worktree.status, 0, worktree.stderr + worktree.stdout);
    assert.match(worktree.stdout, /svc-c/);
  });

  test("changing a reference to own moves the clone to repos/ and proposes its bootstrap", () => {
    const { founder, result } = founderSetup();
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const docs = join(founder, "repos", "team-docs");
    publish(docs);
    pushCommit(remotes.refX, "package-lock.json", "{}\n", env);
    spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/workspace.ts"), "sync"], { cwd: docs, encoding: "utf8", env });
    // action, repository, confirm the move; workspace.json diff, record diff, apply; store the steps, apply
    const rerun = setupWithout(docs, [], ["role", "producer-x", "y", "y", "y", "y", "y", "y", "y", ""].join("\n"));
    assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
    assert.equal(existsSync(join(founder, "refs", "producer-x")), false);
    assert.ok(existsSync(join(founder, "repos", "producer-x", "README.md")), "clone moved to repos/");
    assert.deepEqual(readJson(join(docs, ".agentic-toolkit/workspace.json")).repositories.map((entry) => [entry.name, entry.role]).pop(), ["producer-x", "own"]);
    assert.match(readFileSync(join(founder, "INDEX.md"), "utf8"), /\| producer-x \| own \|/);
    assert.deepEqual(readJson(join(docs, ".agentic-toolkit/worktree-repos/producer-x.json")), { copy: [], commands: ["npm ci"] });
    assert.match(rerun.stdout, /--repo producer-x/);
  });
});

describe("conversion of an existing installation (D8)", () => {
  /** Preview without --authorize, then apply with the exact-diff approvals the preview names. */
  function convertWith(repo, flags) {
    const preview = setup(repo, [...flags, "--non-interactive"]);
    assert.equal(preview.status, 2, preview.stderr + preview.stdout);
    const approvals = [];
    for (const match of preview.stdout.matchAll(/^approval required: (\S+)\n[\s\S]*?^ {2}before_sha256=(\w+)\n {2}after_sha256=(\w+)$/gm)) {
      approvals.push("--approve-change", `${match[1]}=${match[2]}:${match[3]}`);
    }
    return setup(repo, [...flags, ...AUTHORIZED, ...approvals]);
  }

  /** A committed single-repository installation, made without any workspace. */
  function singleInstallation() {
    const repo = join(scratch, "legacy", "app");
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"], env);
    writeFileSync(join(repo, "README.md"), "legacy\n");
    git(repo, ["add", "-A"], env);
    git(repo, ["commit", "-q", "-m", "init"], env);
    const result = setup(repo, ["--mode", "single", "--worktree-location", "repo", ...AUTHORIZED]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return repo;
  }

  test("--primary-role documentation turns a single-repository installation into a documentation workspace", () => {
    const repo = singleInstallation();
    const skillsBefore = treeHashes(join(repo, ".claude", "skills"));
    assert.equal(existsSync(join(repo, ".agentic-toolkit", "workspace.json")), false);
    const workspace = join(scratch, "converted");
    const result = convertWith(repo, [
      "--primary-role", "documentation", "--workspace-root", workspace,
      "--workspace-repo", `product-a=${url(remotes.product)}`,
    ]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^create: \.agentic-toolkit\/workspace\.json$/m);
    assert.match(result.stdout, /^create: \.agentic-toolkit\/project\.json$/m);
    assert.match(result.stdout, /^create: team\/README\.md$/m);
    const listedRepos = readJson(join(repo, ".agentic-toolkit/workspace.json")).repositories;
    assert.deepEqual(listedRepos.map((entry) => [entry.name, entry.role]), [["app", "documentation"], ["product-a", "own"]]);
    assert.deepEqual(readJson(join(repo, ".agentic-toolkit/project.json")).skills, ["setup-worktree"]);
    assert.deepEqual(readJson(join(repo, ".agentic-toolkit/local.json")).worktree_location, "workspace");
    assert.deepEqual(treeHashes(join(repo, ".claude", "skills")), skillsBefore, "skill files unchanged");
    for (const folder of ["repos", "refs", "worktrees"]) assert.ok(existsSync(join(workspace, folder)), folder);
    assert.ok(existsSync(join(workspace, "repos", "product-a", "README.md")), "code repository cloned");
    assert.ok(existsSync(join(repo, "README.md")), "the repository itself stays where it was");
  });

  test("the rerun menu converts a single-repository installation interactively", () => {
    const repo = singleInstallation();
    const workspace = join(scratch, "converted-menu");
    // action, workspace root, confirm, one code repository (URL, accept name/branch/role proposals), end;
    // then the approvals of the new files and the final apply
    const input = ["convert", workspace, "y", url(remotes.product), "", "", "y", "y", "y", "y", ""].join("\n");
    const result = spawnSync(process.execPath, [BIN, repo], { input, encoding: "utf8", env });
    assert.match(result.stdout, /choices: update, settings, convert, exit;/);
    assert.match(result.stdout, /becomes your team.s Documentation Repo/);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const roles = readJson(join(repo, ".agentic-toolkit/workspace.json")).repositories.map((entry) => [entry.name, entry.role]);
    assert.deepEqual(roles, [["app", "documentation"], ["product-a", "own"]]);
  });

  test("an own Primary Repository of a workspace converts; the other direction stays refused", () => {
    const workspace = join(scratch, "ws");
    const first = setup(workspace, [
      "--mode", "workspace", "--primary-name", "app", "--primary-role", "own",
      "--workspace-repo", `product-a=${url(remotes.product)}:own`, ...AUTHORIZED,
    ]);
    assert.equal(first.status, 0, first.stderr + first.stdout);
    const repo = join(workspace, "repos", "app");
    const converted = convertWith(repo, ["--primary-role", "documentation"]);
    assert.equal(converted.status, 0, converted.stderr + converted.stdout);
    assert.match(converted.stdout, /^create: team\/README\.md$/m);
    const roles = readJson(join(repo, ".agentic-toolkit/workspace.json")).repositories.map((entry) => [entry.name, entry.role]);
    assert.deepEqual(roles, [["app", "documentation"], ["product-a", "own"]]);
    const back = setup(repo, ["--primary-role", "own", ...AUTHORIZED]);
    assert.equal(back.status, 2);
    assert.match(back.stderr, /setup does not change the role of a listed Primary Repository/);
  });
});

test("deleted team settings stop the setup, with the workspace location and with a personal one", () => {
  const { founder, result } = founderSetup();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const docs = join(founder, "repos", "team-docs");
  const repoSteps = ".agentic-toolkit/worktree-repos/product-a.json";
  // The team stored steps for product-a, and the file was deleted afterwards.
  saveRecord(docs, new Map([...loadRecord(docs), [repoSteps, { profile_id: "claude-code", output_sha256: sha256("{}\n") }]]));
  const missing = (run) => [...run.stdout.matchAll(/^approval or resolution required: managed file is missing; refusing to recreate without resolution: (\S+)$/gm)]
    .map((match) => match[1]).sort();

  const shared = setupWithout(docs, AUTHORIZED);
  assert.equal(shared.status, 2, shared.stderr + shared.stdout);
  assert.deepEqual(missing(shared), [repoSteps]);

  const settings = [".agentic-toolkit/project.json", ".agentic-toolkit/workspace.json"];
  for (const path of settings) rmSync(join(docs, path));
  writeFileSync(join(docs, ".agentic-toolkit/local.json"), JSON.stringify({ host: "claude-code", worktree_location: "home", worktree_base: null }));
  const personal = setupWithout(docs, AUTHORIZED);
  assert.equal(personal.status, 2, personal.stderr + personal.stdout);
  assert.deepEqual(missing(personal), [...settings, repoSteps]);
});
