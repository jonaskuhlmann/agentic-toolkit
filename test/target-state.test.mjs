// Target state detection (PRD R2): missing, empty, folder, repository, installation.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { TargetError, describeTarget, detectTarget } from "../lib/target-state.mjs";

let scratch;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-target-")));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const init = (path) => execFileSync("git", ["init", "-q", "-b", "main", path]);

function installed(repository, { workspace = false } = {}) {
  mkdirSync(join(repository, ".agentic-toolkit"), { recursive: true });
  writeFileSync(join(repository, ".agentic-toolkit/managed.json"), "{}\n");
  if (workspace) writeFileSync(join(repository, ".agentic-toolkit/workspace.json"), "{\"repositories\": []}\n");
}

describe("detectTarget", () => {
  test("a missing path, also below missing parents", () => {
    const target = join(scratch, "a", "b");
    assert.deepEqual(detectTarget(target), { kind: "missing", target });
    assert.match(describeTarget(detectTarget(target)), /does not exist yet; it is created after your approval/);
  });

  test("an empty folder", () => {
    const target = join(scratch, "empty");
    mkdirSync(target);
    assert.deepEqual(detectTarget(target), { kind: "empty", target });
  });

  test("a non-empty folder without a repository names its existing files", () => {
    const target = join(scratch, "folder");
    mkdirSync(target);
    writeFileSync(join(target, "notes.txt"), "keep\n");
    const state = detectTarget(target);
    assert.deepEqual(state, { kind: "folder", target, repositories: [] });
    assert.match(describeTarget(state), /its existing files are never changed/);
  });

  test("a folder with a repository in repos/ (partial stage 1) lists it", () => {
    const target = join(scratch, "ws");
    init(join(target, "repos", "product-a"));
    mkdirSync(join(target, "repos", "not-a-repo"));
    assert.deepEqual(detectTarget(target), { kind: "folder", target, repositories: [join(target, "repos", "product-a")] });
  });

  test("a subfolder of a repository resolves the repository root", () => {
    const root = join(scratch, "project");
    init(root);
    mkdirSync(join(root, "src"));
    assert.deepEqual(detectTarget(join(root, "src")), { kind: "repo", target: join(root, "src"), root, workspaceRoot: null });
  });

  test("a repository in <workspace>/repos/<x> names the Workspace Root", () => {
    const root = join(scratch, "ws", "repos", "product-a");
    init(root);
    assert.deepEqual(detectTarget(root), { kind: "repo", target: root, root, workspaceRoot: join(scratch, "ws") });
  });

  test("a repository with managed state is an installation", () => {
    const root = join(scratch, "project");
    init(root);
    installed(root);
    assert.equal(detectTarget(root).kind, "installation");
    assert.equal(detectTarget(root).root, root);
  });

  test("a Workspace Root with one Primary Repository is an installation of it", () => {
    const workspace = join(scratch, "ws");
    const primary = join(workspace, "repos", "product-a");
    init(primary);
    installed(primary, { workspace: true });
    init(join(workspace, "refs", "producer-x"));
    const state = detectTarget(workspace);
    assert.deepEqual(state, { kind: "installation", target: workspace, workspaceRoot: workspace, candidates: [primary], root: primary });
  });

  test("a Workspace Root with two candidates leaves the choice open", () => {
    const workspace = join(scratch, "ws");
    for (const name of ["b-repo", "a-repo"]) {
      init(join(workspace, "repos", name));
      installed(join(workspace, "repos", name), { workspace: true });
    }
    const state = detectTarget(workspace);
    assert.equal(state.kind, "installation");
    assert.equal(state.root, undefined);
    assert.deepEqual(state.candidates, [join(workspace, "repos", "a-repo"), join(workspace, "repos", "b-repo")]);
    assert.match(describeTarget(state), /2 repositories to choose from/);
  });

  test("a file is no target", () => {
    const file = join(scratch, "file.txt");
    writeFileSync(file, "x\n");
    assert.throws(() => detectTarget(file), TargetError);
  });
});
