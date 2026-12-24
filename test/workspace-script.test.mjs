// Installed .agentic-toolkit/bin/workspace.ts (PRD addendum A3, R13-R15): clone missing,
// fast-forward only, stop on dirty / other branch / diverged, refs.lock, status.
// Remotes are local bare repositories (plain paths and file:// URLs); no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { git, gitEnv, makeRemote, pushCommit } from "./fixtures/workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.ts", import.meta.url));

let scratch;
let workspace;
let target;
let env;
let remotes;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-wsscript-")));
  mkdirSync(join(scratch, "home"));
  env = gitEnv(join(scratch, "home"));
  remotes = {
    product: makeRemote(scratch, "product-a", env),
    refX: makeRemote(scratch, "producer-x", env),
    refY: makeRemote(scratch, "producer-y", env),
  };
  workspace = join(scratch, "team");
  target = join(workspace, "repos", "product-a");
  mkdirSync(join(workspace, "repos"), { recursive: true });
  git(scratch, ["clone", "-q", remotes.product.bare, target], env);
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function setup(args, input = "") {
  return spawnSync(process.execPath, [BIN, target, "--operation", "setup", "--host", "claude-code", ...(args.includes("--primary-role") || args.includes("home") || input ? [] : ["--primary-role", "own"]), ...args], { input, encoding: "utf8", env });
}

function script(...args) {
  return spawnSync(process.execPath, [join(target, ".agentic-toolkit/bin/workspace.ts"), ...args], { cwd: target, encoding: "utf8", env });
}

const refFlag = (name, remote, suffix = "") => ["--workspace-repo", `${name}=${remote.bare}${suffix}`];

/** Workspace setup with producer-x as plain path and producer-y as file:// URL; commit the result. */
function installWorkspace({ commit = true } = {}) {
  const result = setup([
    "--worktree-location", "workspace",
    ...refFlag("producer-x", remotes.refX),
    "--workspace-repo", `producer-y=${pathToFileURL(remotes.refY.bare).href}#main:reference`,
    "--non-interactive", "--authorize",
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  if (commit) {
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
  }
  return result;
}

const head = (path) => git(path, ["rev-parse", "HEAD"], env);
const refPath = (name) => join(workspace, "refs", name);

/** Run a setup that needs shared-file approvals: preview, then rerun with every approval it asks for. */
function setupApproved(run, flags) {
  const preview = run(flags);
  assert.equal(preview.status, 2, preview.stderr + preview.stdout);
  const approvals = [...preview.stdout.matchAll(/approval required: (\S+)\n[\s\S]*?before_sha256=(\w+)\n {2}after_sha256=(\w+)/g)]
    .flatMap(([, path, before, after]) => ["--approve-change", `${path}=${before}:${after}`]);
  assert.ok(approvals.length, preview.stdout);
  return run([...flags, ...approvals]);
}

describe("workspace index file", () => {
  test("--workspace-index-file WORKSPACE.md: the map is written under that name, INDEX.md stays and is reported", () => {
    installWorkspace();
    assert.ok(existsSync(join(workspace, "INDEX.md")));
    const result = setupApproved(setup, ["--worktree-location", "workspace", "--workspace-index-file", "WORKSPACE.md", "--non-interactive", "--authorize"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(JSON.parse(readFileSync(join(target, ".agentic-toolkit/workspace.json"), "utf8")).index_file, "WORKSPACE.md");
    assert.ok(existsSync(join(workspace, "WORKSPACE.md")));
    assert.ok(existsSync(join(workspace, "INDEX.md")), "the script deletes nothing");
    assert.match(result.stdout, /old workspace map INDEX\.md left in place/);
    assert.match(result.stdout, /workspace map: .*WORKSPACE\.md/);
    // A later sync and a rerun without the flag keep the name.
    const again = script("sync");
    assert.match(again.stdout, /workspace index: .*WORKSPACE\.md/);
    const keep = setup(["--worktree-location", "workspace", "--non-interactive", "--authorize"]);
    assert.equal(keep.status, 0, keep.stderr + keep.stdout);
    assert.equal(JSON.parse(readFileSync(join(target, ".agentic-toolkit/workspace.json"), "utf8")).index_file, "WORKSPACE.md");
  });
});

describe("workspace setup", () => {
  test("creates folders, clones the listed references and writes the configuration and INDEX.md", () => {
    const result = installWorkspace({ commit: false });
    assert.match(result.stdout, /^Worktree location: workspace \(.*\/team\/worktrees\/product-a\/<slug>\)$/m);
    assert.match(result.stdout, /^Workspace folders to create: .*team\/refs, .*team\/worktrees$/m);
    assert.match(result.stdout, /^ {2}this repository: product-a \(own, main\) at .*team\/repos\/product-a$/m);
    assert.match(result.stdout, /^ {2}clone: producer-x \(reference, main\): git clone --branch main -- .*remotes\/producer-x\.git .*team\/refs\/producer-x$/m);
    assert.match(result.stdout, /^ {2}clone: producer-y \(reference, main\): git clone --branch main -- file:\/\/.*remotes\/producer-y\.git /m);
    assert.match(result.stdout, /^create: \.agentic-toolkit\/workspace\.json$/m);
    assert.match(result.stdout, /^create: \.agentic-toolkit\/bin\/workspace\.ts$/m);
    assert.match(result.stdout, /^cloned: producer-x \(reference\)/m);
    assert.match(result.stdout, /^cloned: producer-y \(reference\)/m);
    assert.match(result.stdout, /^not fast-forwarded: product-a \(own\) \(this repository\) has local changes$/m, "setup output is uncommitted");

    assert.deepEqual(readdirSync(workspace).sort(), ["INDEX.md", "refs", "repos", "worktrees"]);
    assert.equal(head(refPath("producer-x")), head(remotes.refX.seed));
    assert.equal(head(refPath("producer-y")), head(remotes.refY.seed));
    assert.deepEqual(JSON.parse(readFileSync(join(target, ".agentic-toolkit/workspace.json"), "utf8")), {
      repositories: [
        { name: "product-a", url: remotes.product.bare, branch: "main", role: "own" },
        { name: "producer-x", url: remotes.refX.bare, branch: "main", role: "reference" },
        { name: "producer-y", url: pathToFileURL(remotes.refY.bare).href, branch: "main", role: "reference" },
      ],
    });
    assert.deepEqual(JSON.parse(readFileSync(join(target, ".agentic-toolkit/local.json"), "utf8")), {
      host: "claude-code", worktree_location: "workspace", worktree_base: null, workspace_root: workspace,
    });
    const record = JSON.parse(readFileSync(join(target, ".agentic-toolkit/managed.json"), "utf8"));
    for (const path of [".agentic-toolkit/workspace.json", ".agentic-toolkit/bin/workspace.ts", ".agentic-toolkit/bin/worktree.ts"]) {
      assert.ok(path in record.files, path);
    }
    assert.ok(readFileSync(join(target, ".agentic-toolkit/bin/workspace.ts")).equals(
      readFileSync(fileURLToPath(new URL("../core/bin/workspace.ts", import.meta.url))),
    ));
    const index = readFileSync(join(workspace, "INDEX.md"), "utf8");
    assert.match(index, new RegExp(`\\| producer-x \\| reference \\| \`${refPath("producer-x")}\` \\| main \\| \`${head(refPath("producer-x"))}\``));
    assert.match(index, /\| product-a \| own \|/);
    assert.equal(git(target, ["branch", "--show-current"], env), "main");
  });

  test("an unchanged rerun changes nothing and runs no sync", () => {
    installWorkspace();
    const rerun = setup([]);
    assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
    assert.match(rerun.stdout, /Workspace repositories: keeping \.agentic-toolkit\/workspace\.json \(product-a: own, producer-x: reference, producer-y: reference\)/);
    assert.match(rerun.stdout, /Nothing to change: \d+ managed files are current\./);
    assert.doesNotMatch(rerun.stdout, /Workspace sync:|cloned:/);
  });

  test("a rerun with an added repository needs the shared-file approvals and clones it", () => {
    installWorkspace();
    const extra = makeRemote(scratch, "producer-z", env);
    const flags = [...refFlag("producer-z", extra, "#main:reference"), "--non-interactive", "--authorize"];
    const preview = setup(flags);
    assert.equal(preview.status, 2);
    assert.match(preview.stdout, /clone: producer-z \(reference, main\)/);
    assert.equal(existsSync(refPath("producer-z")), false, "nothing cloned before approval");
    const approvals = [".agentic-toolkit/workspace.json", ".agentic-toolkit/managed.json"].flatMap((path) => {
      const escaped = path.replace(/[./]/g, "\\$&");
      const match = new RegExp(`approval required: ${escaped}\\n[\\s\\S]*?before_sha256=(\\w+)\\n {2}after_sha256=(\\w+)`).exec(preview.stdout);
      assert.ok(match, path);
      return ["--approve-change", `${path}=${match[1]}:${match[2]}`];
    });
    const applied = setup([...flags, ...approvals]);
    assert.equal(applied.status, 0, applied.stderr + applied.stdout);
    assert.match(applied.stdout, /^cloned: producer-z \(reference\)/m);
    assert.match(applied.stdout, /^current: producer-x \(reference\) main/m);
    assert.equal(head(refPath("producer-z")), head(extra.seed));
    assert.match(readFileSync(join(workspace, "INDEX.md"), "utf8"), /\| producer-z \| reference \|/);
  });

  test("interactive setup asks for the root and further repositories", () => {
    // location, role "n" (asked before the workspace root), workspace root (Enter = parent of
    // repos/), one repository by URL only (proposal accepted with Enter), blank URL, no details, apply y
    // (nothing detected: no bootstrap question)
    const input = `workspace\nn\n\n${remotes.refX.bare}\n\n\nn\ny\n`;
    const result = setup([], input);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.ok(result.stdout.indexOf("Is this repository the Documentation Repo?") < result.stdout.indexOf("workspace root ["), "role before root");
    assert.match(result.stdout, /Your team workspace/);
    assert.ok(result.stdout.includes(`workspace root [${workspace}] (Enter accepts the default): `));
    assert.match(result.stdout, /Workspace repositories so far:\n {2}own: product-a .*remotes\/product-a\.git #main\n/);
    assert.match(result.stdout, /add a workspace repository: URL \(blank to finish\): /);
    assert.match(result.stdout, /default branch of .*remotes\/producer-x\.git: main\n/);
    assert.match(result.stdout, /proposed: producer-x \(reference, main\) .*remotes\/producer-x\.git\n/);
    assert.match(result.stdout, /^cloned: producer-x \(reference\)/m);
    assert.deepEqual(
      JSON.parse(readFileSync(join(target, ".agentic-toolkit/workspace.json"), "utf8")).repositories.map((item) => [item.name, item.role]),
      [["product-a", "own"], ["producer-x", "reference"]],
    );
  });

  test("a target outside repos/ is recorded in INDEX.md and never moved", () => {
    const outside = join(scratch, "checkout", "product-a");
    git(scratch, ["clone", "-q", remotes.product.bare, outside], env);
    const result = spawnSync(process.execPath, [
      BIN, outside, "--operation", "setup", "--host", "claude-code", "--workspace-root", workspace, "--primary-role", "own",
      ...refFlag("producer-x", remotes.refX), "--non-interactive", "--authorize",
    ], { encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /this repository: product-a \(own, main\) at .*checkout\/product-a; not in .*team\/repos, recorded in INDEX\.md, never moved/);
    assert.ok(existsSync(join(outside, ".agentic-toolkit/workspace.json")));
    assert.match(readFileSync(join(workspace, "INDEX.md"), "utf8"), /Own repository `product-a` lies outside `repos\/`/);
    assert.equal(existsSync(join(workspace, "repos", "product-a", ".agentic-toolkit")), false, "the clone in repos/ is untouched");
  });

  test("workspace flags are rejected with --no-worktree or another location", () => {
    for (const flags of [
      ["--no-worktree", "--workspace-root", workspace],
      ["--worktree-location", "home", ...refFlag("producer-x", remotes.refX)],
      ["--worktree-base", join(scratch, "wt"), "--workspace-root", workspace],
    ]) {
      const result = setup([...flags, "--non-interactive", "--authorize"]);
      assert.equal(result.status, 2, flags.join(" "));
      assert.match(result.stderr, /not allowed|apply only to --worktree-location workspace/);
    }
    assert.equal(existsSync(join(target, ".agentic-toolkit")), false);
  });

  test("a workspace root inside the target is rejected before writes", () => {
    const result = setup(["--workspace-root", join(target, "ws"), "--non-interactive", "--authorize"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /workspace root must be outside the target working tree/);
    assert.equal(existsSync(join(target, ".agentic-toolkit")), false);
  });

  test("another personal location keeps the shared workspace files", () => {
    installWorkspace();
    const result = setup(["--worktree-location", "home", "--non-interactive", "--authorize"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.doesNotMatch(result.stdout, /deletion/);
    assert.ok(existsSync(join(target, ".agentic-toolkit/workspace.json")));
    assert.doesNotMatch(result.stdout, /Workspace sync:/);
  });
});

describe("documentation repository", () => {
  /** Workspace setup that lists the target as the Documentation Repo; commit the result. */
  function installDocumentation() {
    const result = setup([
      "--worktree-location", "workspace", "--primary-role", "documentation",
      ...refFlag("producer-x", remotes.refX, ":reference"),
      "--non-interactive", "--authorize",
    ]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    git(target, ["add", "-A"], env);
    git(target, ["commit", "-q", "-m", "install agentic-toolkit"], env);
    return result;
  }

  test("--primary-role documentation lists the target as documentation and creates the team area once", () => {
    const result = installDocumentation();
    assert.match(result.stdout, /^ {2}this repository: product-a \(documentation, main\) at .*team\/repos\/product-a$/m);
    assert.match(result.stdout, /^create: team\/README\.md$/m);
    assert.deepEqual(
      JSON.parse(readFileSync(join(target, ".agentic-toolkit/workspace.json"), "utf8")).repositories.map((item) => [item.name, item.role]),
      [["product-a", "documentation"], ["producer-x", "reference"]],
    );
    assert.match(readFileSync(join(target, "team/README.md"), "utf8"), /^# Team Area\n/);
    const record = JSON.parse(readFileSync(join(target, ".agentic-toolkit/managed.json"), "utf8"));
    assert.equal("team/README.md" in record.files, false, "the team area is never managed");
    const index = readFileSync(join(workspace, "INDEX.md"), "utf8");
    assert.match(index, /\| product-a \| documentation \|/);
    assert.match(index, /- `product-a` is the documentation repository: task artifacts live in\n {2}`repos\/product-a\/tasks\/<slug>\/`/);

    const status = script("status");
    assert.equal(status.status, 0, status.stderr + status.stdout);
    assert.match(status.stdout, /^documentation product-a \(this repository\): .* on main at [0-9a-f]{40}; /m);

    // The team owns the file: edits and even its removal survive later reruns.
    git(target, ["rm", "-q", "team/README.md"], env);
    git(target, ["commit", "-q", "-m", "drop team readme"], env);
    const rerun = setup(["--primary-role", "documentation", "--non-interactive", "--authorize"]);
    assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
    assert.match(rerun.stdout, /Nothing to change: \d+ managed files are current\./);
    assert.equal(existsSync(join(target, "team/README.md")), false);
  });

  test("a listed role is never changed by --primary-role", () => {
    installDocumentation();
    const result = setup(["--primary-role", "own", "--non-interactive", "--authorize"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--primary-role own: \.agentic-toolkit\/workspace\.json lists this repository \(product-a\) as documentation/);
  });

  test("a documentation entry other than this checkout stops setup and the script", () => {
    const docs = makeRemote(scratch, "team-docs", env);
    const result = setup([
      "--worktree-location", "workspace", "--workspace-repo", `team-docs=${docs.bare}:documentation`,
      "--non-interactive", "--authorize",
    ]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /lists team-docs as the documentation repository, but this target is product-a/);
    assert.equal(existsSync(join(target, ".agentic-toolkit")), false, "nothing written");

    installWorkspace();
    const config = JSON.parse(readFileSync(join(target, ".agentic-toolkit/workspace.json"), "utf8"));
    config.repositories.push({ name: "team-docs", url: docs.bare, branch: "main", role: "documentation" });
    writeFileSync(join(target, ".agentic-toolkit/workspace.json"), `${JSON.stringify(config, null, 2)}\n`);
    const status = script("status");
    assert.equal(status.status, 2);
    assert.match(status.stderr, /the documentation repository team-docs is the Primary Repository; run this script from its checkout/);
  });
});

describe("account", () => {
  test("an account added by hand causes no conflict at the next setup and survives it", () => {
    installWorkspace();
    const path = join(target, ".agentic-toolkit/workspace.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.repositories[0].account = "ilc4pone84";
    const bytes = `${JSON.stringify(config, null, 2)}\n`;
    writeFileSync(path, bytes);
    git(target, ["commit", "-q", "-am", "name the account"], env);
    // Like any hand edit of a managed file, the changed record needs one approval; no conflict, no refusal of the field.
    const flags = ["--worktree-location", "workspace", "--non-interactive", "--authorize"];
    const preview = setup(flags);
    assert.doesNotMatch(preview.stdout + preview.stderr, /conflict|account/i);
    assert.match(preview.stdout, /approval required: \.agentic-toolkit\/managed\.json/);
    assert.doesNotMatch(preview.stdout, /approval required: \.agentic-toolkit\/workspace\.json/);
    const rerun = setupApproved(setup, flags);
    assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
    assert.equal(readFileSync(path, "utf8"), bytes);
    const again = setup(flags);
    assert.equal(again.status, 0, again.stderr + again.stdout);
    const status = script("status");
    assert.equal(status.status, 0, status.stderr);
  });
});

describe("sync", () => {
  test("fast-forwards existing clones to the remote branch", () => {
    installWorkspace();
    const before = head(refPath("producer-x"));
    const after = pushCommit(remotes.refX, "new.txt", "new\n", env);
    const result = script("sync");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, new RegExp(`^fast-forwarded: producer-x \\(reference\\) ${before.slice(0, 12)}\\.\\.${after.slice(0, 12)}$`, "m"));
    assert.match(result.stdout, /^current: producer-y \(reference\) main at /m);
    assert.match(result.stdout, /^ahead of origin, unchanged: product-a \(own\) main at /m);
    assert.equal(head(refPath("producer-x")), after);
    assert.match(readFileSync(join(workspace, "INDEX.md"), "utf8"), new RegExp(`\`${after}\``));
  });

  test("clones an entry added to workspace.json", () => {
    installWorkspace();
    const extra = makeRemote(scratch, "producer-z", env);
    const path = join(target, ".agentic-toolkit/workspace.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.repositories.push({ name: "producer-z", url: extra.bare, branch: "main", role: "reference" });
    writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
    const result = script("sync");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^cloned: producer-z \(reference\)/m);
    assert.equal(head(refPath("producer-z")), head(extra.seed));
  });

  for (const [label, prepare, message] of [
    ["local changes", () => writeFileSync(join(refPath("producer-x"), "edit.txt"), "x\n"), /producer-x \(reference\): has local changes; nothing changed/],
    ["another branch", () => git(refPath("producer-x"), ["checkout", "-q", "-b", "side"], env), /producer-x \(reference\): is on branch side, not main/],
    ["divergence", () => {
      writeFileSync(join(refPath("producer-x"), "local.txt"), "local\n");
      git(refPath("producer-x"), ["add", "-A"], env);
      git(refPath("producer-x"), ["commit", "-q", "-m", "local"], env);
    }, /producer-x \(reference\): has diverged from origin\/main/],
  ]) {
    test(`stops on ${label} and leaves that clone unchanged`, () => {
      installWorkspace();
      prepare();
      const before = head(refPath("producer-x"));
      pushCommit(remotes.refX, "new.txt", "new\n", env);
      const after = pushCommit(remotes.refY, "new.txt", "new\n", env);
      const result = script("sync");
      assert.equal(result.status, 1, result.stderr + result.stdout);
      assert.match(result.stdout, new RegExp(`^sync stopped for ${message.source}`, "m"));
      assert.match(result.stdout, /Workspace sync stopped for 1 repository; resolve and rerun\./);
      assert.equal(head(refPath("producer-x")), before, "stopped clone unchanged");
      assert.equal(head(refPath("producer-y")), after, "other clones still synced");
    });
  }

  test("a failing clone is reported and the other repositories are synced", () => {
    installWorkspace();
    const path = join(target, ".agentic-toolkit/workspace.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.repositories.push({ name: "absent", url: join(scratch, "remotes", "absent.git"), branch: "main", role: "reference" });
    writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
    const result = script("sync");
    assert.equal(result.status, 1);
    assert.match(result.stdout, /^sync stopped for absent \(reference\): git clone failed/m);
    assert.equal(existsSync(refPath("absent")), false);
  });

  test("an invalid configuration stops before any change", () => {
    installWorkspace();
    writeFileSync(join(target, ".agentic-toolkit/workspace.json"), '{"repositories":[{"name":"x","url":"relative/x","branch":"main","role":"reference"}]}\n');
    const result = script("sync");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /url must be a remote URL, file:\/\/ URL or absolute local path/);
  });

  test("usage errors print the usage line", () => {
    installWorkspace();
    for (const args of [[], ["push"], ["lock"], ["status", "extra"]]) {
      const result = script(...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, /^usage: workspace\.ts/);
    }
  });
});

describe("sync --lock and --locked", () => {
  const LOCK = ".agentic-toolkit/workspace.lock.json";
  const readLock = () => JSON.parse(readFileSync(join(target, LOCK), "utf8"));
  const writeLock = (repositories) => writeFileSync(join(target, LOCK), `${JSON.stringify({ schema_version: 1, locked_at: "2026-12-14T12:00:00+01:00", repositories }, null, 2)}\n`);
  const upstream = (path) => git(path, ["rev-parse", "--abbrev-ref", "main@{upstream}"], env);

  test("--lock records every other repository and rewrites only on new commits", () => {
    installWorkspace();
    const result = script("sync", "--lock");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^wrote \.agentic-toolkit\/workspace\.lock\.json: 2 repositories locked; commit it to share the lock$/m);
    const lock = readLock();
    assert.deepEqual(Object.keys(lock), ["schema_version", "locked_at", "repositories"]);
    assert.equal(lock.schema_version, 1);
    assert.match(lock.locked_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    assert.deepEqual(lock.repositories, {
      "producer-x": { branch: "main", commit: head(refPath("producer-x")) },
      "producer-y": { branch: "main", commit: head(refPath("producer-y")) },
    });
    const text = readFileSync(join(target, LOCK), "utf8");
    const again = script("sync", "--lock");
    assert.equal(again.status, 0, again.stderr + again.stdout);
    assert.match(again.stdout, /workspace\.lock\.json unchanged: 2 repositories locked at the same commits/);
    assert.equal(readFileSync(join(target, LOCK), "utf8"), text);
    const after = pushCommit(remotes.refX, "new.txt", "new\n", env);
    assert.equal(script("sync", "--lock").status, 0);
    assert.equal(readLock().repositories["producer-x"].commit, after);
  });

  test("--lock refuses a commit that is not on origin and writes nothing", () => {
    installWorkspace();
    writeFileSync(join(refPath("producer-x"), "local.txt"), "local\n");
    git(refPath("producer-x"), ["add", "-A"], env);
    git(refPath("producer-x"), ["commit", "-q", "-m", "unpushed"], env);
    const result = script("sync", "--lock");
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.match(result.stdout, /^not locked: producer-x at [0-9a-f]{12} has commits that are not on origin\/main; push them first$/m);
    assert.match(result.stdout, /workspace\.lock\.json not written: 1 repository cannot be locked/);
    assert.equal(existsSync(join(target, LOCK)), false);
  });

  test("--locked clones a missing repository at the locked commit, tracking its branch", () => {
    installWorkspace();
    assert.equal(script("sync", "--lock").status, 0);
    const locked = readLock().repositories["producer-y"].commit;
    const newer = pushCommit(remotes.refY, "new.txt", "new\n", env);
    rmSync(refPath("producer-y"), { recursive: true, force: true });
    const result = script("sync", "--locked");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, new RegExp(`^cloned at lock: producer-y \\(reference\\) -> .* \\(main at ${locked}\\)$`, "m"));
    assert.match(result.stdout, /^at lock: producer-x \(reference\) main at /m);
    assert.equal(head(refPath("producer-y")), locked);
    assert.equal(git(refPath("producer-y"), ["branch", "--show-current"], env), "main");
    assert.equal(upstream(refPath("producer-y")), "origin/main");
    assert.equal(git(refPath("producer-y"), ["status", "--porcelain"], env), "");
    // A later plain sync fast-forwards it to the tip as before.
    assert.equal(script("sync").status, 0);
    assert.equal(head(refPath("producer-y")), newer);
  });

  test("--locked fast-forwards up to the locked commit, never past it", () => {
    installWorkspace();
    const start = head(refPath("producer-x"));
    const middle = pushCommit(remotes.refX, "one.txt", "1\n", env);
    pushCommit(remotes.refX, "two.txt", "2\n", env);
    writeLock({ "producer-x": { branch: "main", commit: middle }, "producer-y": { branch: "main", commit: head(refPath("producer-y")) } });
    const result = script("sync", "--locked");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, new RegExp(`^fast-forwarded to lock: producer-x \\(reference\\) ${start.slice(0, 12)}\\.\\.${middle.slice(0, 12)}$`, "m"));
    assert.equal(head(refPath("producer-x")), middle);
    assert.match(readFileSync(join(workspace, "INDEX.md"), "utf8"), new RegExp(`\`${middle}\``));
  });

  test("--locked leaves a clone ahead of the lock unchanged and fails", () => {
    installWorkspace();
    const locked = head(refPath("producer-x"));
    assert.equal(script("sync", "--lock").status, 0);
    const newer = pushCommit(remotes.refX, "new.txt", "new\n", env);
    assert.equal(script("sync").status, 0);
    const result = script("sync", "--locked");
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.match(result.stdout, new RegExp(`^sync stopped for producer-x \\(reference\\): is ahead of the locked commit ${locked.slice(0, 12)} \\(at ${newer.slice(0, 12)}\\); the script never moves a branch back; nothing changed in `, "m"));
    assert.equal(head(refPath("producer-x")), newer);
  });

  test("--locked reports a locked commit missing from origin and a branch mismatch", () => {
    installWorkspace();
    const before = head(refPath("producer-x"));
    writeLock({ "producer-x": { branch: "main", commit: "a".repeat(40) }, "producer-y": { branch: "release", commit: head(refPath("producer-y")) } });
    const result = script("sync", "--locked");
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.match(result.stdout, /^sync stopped for producer-x \(reference\): locked commit aaaaaaaaaaaa is not on origin\/main; nothing changed in /m);
    assert.match(result.stdout, /^sync stopped for producer-y \(reference\): locked on release, but workspace\.json lists main; nothing changed in /m);
    assert.equal(head(refPath("producer-x")), before);
    rmSync(refPath("producer-x"), { recursive: true, force: true });
    const missing = script("sync", "--locked");
    assert.match(missing.stdout, /^sync stopped for producer-x \(reference\): locked commit aaaaaaaaaaaa is not on origin\/main; cloned at the branch tip instead$/m);
    assert.equal(git(refPath("producer-x"), ["branch", "--show-current"], env), "main");
    assert.equal(git(refPath("producer-x"), ["status", "--porcelain"], env), "");
  });

  test("--locked syncs a repository missing from the lock and ignores an unlisted lock entry", () => {
    installWorkspace();
    writeLock({ "producer-x": { branch: "main", commit: head(refPath("producer-x")) }, "old-ref": { branch: "main", commit: "b".repeat(40) } });
    const result = script("sync", "--locked");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^current: producer-y \(reference\) main at [0-9a-f]{40} \(not in \.agentic-toolkit\/workspace\.lock\.json\)$/m);
    assert.match(result.stdout, /^ignored: old-ref is in \.agentic-toolkit\/workspace\.lock\.json but not listed in workspace\.json$/m);
    assert.doesNotMatch(result.stdout, /product-a \(own\).*not in/);
  });

  test("--locked stops before any change without a valid lock; options are checked", () => {
    installWorkspace();
    const missing = script("sync", "--locked");
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /no \.agentic-toolkit\/workspace\.lock\.json; run workspace\.ts sync --lock first/);
    writeFileSync(join(target, LOCK), JSON.stringify({ schema_version: 1, locked_at: "x", repositories: { "producer-x": { branch: "main", commit: "abc" } } }));
    const invalid = script("sync", "--locked");
    assert.equal(invalid.status, 2);
    assert.match(invalid.stderr, /producer-x needs exactly a branch and a full commit id/);
    for (const args of [["sync", "--bogus"], ["sync", "--lock", "--locked"]]) {
      const result = script(...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, /^usage: workspace\.ts sync \[--lock \| --locked\] \| lock <task-dir> \| status\nworkspace: sync takes at most one option: --lock or --locked\n$/);
    }
  });

  test("status lists the lock as an optional shared settings file", () => {
    installWorkspace();
    assert.match(script("status").stdout, /^ {2}missing \.agentic-toolkit\/workspace\.lock\.json \(written by workspace\.ts sync --lock, shared, optional\)$/m);
    assert.equal(script("sync", "--lock").status, 0);
    assert.match(script("status").stdout, /^ {2}ok {6}\.agentic-toolkit\/workspace\.lock\.json \(written by workspace\.ts sync --lock, shared\)$/m);
  });
});

describe("lock and status", () => {
  test("lock pins every reference commit with its path and never overwrites", () => {
    installWorkspace();
    mkdirSync(join(target, "tasks/demo"), { recursive: true });
    const result = script("lock", "tasks/demo");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^wrote tasks\/demo\/refs\.lock: 2 reference commit\(s\) pinned$/m);
    const text = readFileSync(join(target, "tasks/demo/refs.lock"), "utf8");
    const lock = JSON.parse(text);
    assert.deepEqual(Object.keys(lock), ["synced_at", "repositories", "paths"]);
    assert.match(lock.synced_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    assert.deepEqual(lock.repositories, { "producer-x": head(refPath("producer-x")), "producer-y": head(refPath("producer-y")) });
    assert.deepEqual(lock.paths, { "producer-x": "../../refs/producer-x", "producer-y": "../../refs/producer-y" });
    pushCommit(remotes.refX, "new.txt", "new\n", env);
    assert.equal(script("sync").status, 0);
    const again = script("lock", "tasks/demo");
    assert.equal(again.status, 0);
    assert.match(again.stdout, /refs\.lock exists, unchanged: tasks\/demo\/refs\.lock/);
    assert.equal(readFileSync(join(target, "tasks/demo/refs.lock"), "utf8"), text);
  });

  test("lock stops when a reference clone is missing or the task directory is absent", () => {
    installWorkspace();
    const missingDir = script("lock", "tasks/none");
    assert.equal(missingDir.status, 2);
    assert.match(missingDir.stderr, /task directory does not exist/);
    rmSync(refPath("producer-y"), { recursive: true, force: true });
    mkdirSync(join(target, "tasks/demo"), { recursive: true });
    const missingRef = script("lock", "tasks/demo");
    assert.equal(missingRef.status, 2);
    assert.match(missingRef.stderr, /reference repository producer-y is missing/);
    assert.equal(existsSync(join(target, "tasks/demo/refs.lock")), false);
  });

  test("status prints path, branch, commit and position against origin without fetching", () => {
    installWorkspace();
    pushCommit(remotes.refX, "new.txt", "new\n", env);
    const result = script("status");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.ok(result.stdout.startsWith(`workspace root: ${workspace}\n`));
    assert.match(result.stdout, new RegExp(`^reference producer-x: ${refPath("producer-x")} on main at ${head(refPath("producer-x"))}; ahead 0, behind 0 of origin/main$`, "m"));
    assert.match(result.stdout, /^own {7}product-a \(this repository\): .* on main at [0-9a-f]{40}; ahead 1, behind 0 of origin\/main$/m);
    rmSync(refPath("producer-y"), { recursive: true, force: true });
    assert.match(script("status").stdout, /^reference producer-y: missing at .* \(run workspace\.ts sync\)$/m);
  });

  test("status prints a settings block from the registry (Phase 3)", () => {
    installWorkspace();
    const clean = script("status");
    assert.equal(clean.status, 0, clean.stderr + clean.stdout);
    const block = clean.stdout.slice(clean.stdout.indexOf("settings: "));
    assert.equal(block, [
      "settings: no findings",
      "  ok      .agentic-toolkit/workspace.json (written by the installer, shared)",
      "  missing .agentic-toolkit/project.json (written by the installer, shared, not required here)",
      "  ok      .agentic-toolkit/worktree.json (written by the installer, shared)",
      "  missing .agentic-toolkit/test-management.json (written by create-test-plan, shared, optional)",
      "  missing .agentic-toolkit/workspace.lock.json (written by workspace.ts sync --lock, shared, optional)",
      "  ok      .agentic-toolkit/local.json (written by the installer, personal): ignored by Git",
      `  toolkit: managed files written by agentic-toolkit ${JSON.parse(readFileSync(join(target, ".agentic-toolkit/managed.json"), "utf8")).toolkit_version}`,
      "",
    ].join("\n"));

    writeFileSync(join(target, ".agentic-toolkit/test-management.json"), '{"system": "zephyr-scale"}\n');
    rmSync(join(target, ".agentic-toolkit/worktree.json"));
    const broken = script("status");
    assert.equal(broken.status, 0, "status reports, it does not fail");
    assert.match(broken.stdout, /^settings: 2 need attention$/m);
    assert.match(broken.stdout, /^ {2}missing \.agentic-toolkit\/worktree\.json \(written by the installer, shared, required\)$/m);
    assert.match(broken.stdout, /^ {2}invalid \.agentic-toolkit\/test-management\.json \(written by create-test-plan, shared\): test-management config requires exactly the fields schema_version, /m);
  });

  test("the script reports a missing workspace configuration", () => {
    installWorkspace();
    writeFileSync(join(target, ".agentic-toolkit/local.json"), '{"host":"claude-code","worktree_location":"home","worktree_base":null}\n');
    const result = script("status");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /worktree_location in \.agentic-toolkit\/local\.json is not workspace/);
  });
});
