// A team workspace with one task, installed through the setup from local bare
// repositories: the Documentation Repo (committed and pushed), two own code repositories
// and a task bound to both on a branch of its name. No network access.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { git, gitEnv, makeRemote } from "./workspace-repos.mjs";

const BIN = fileURLToPath(new URL("../../bin/agentic-toolkit.ts", import.meta.url));

/** files: content by path below the Documentation Repo, committed with the installation. */
export function setupTaskWorkspace({ slug, user, files }) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-start-")));
  mkdirSync(join(scratch, "home"));
  const env = gitEnv(join(scratch, "home"));
  const remotes = {
    docs: makeRemote(scratch, "team-docs", env),
    product: makeRemote(scratch, "product-a", env),
    service: makeRemote(scratch, "service-b", env),
  };
  const workspace = join(scratch, "team");
  const url = (remote) => pathToFileURL(remote.bare).href;
  const setup = spawnSync(process.execPath, [
    BIN, workspace, "--host", "claude-code",
    "--primary-repo", url(remotes.docs), "--primary-role", "documentation",
    "--workspace-repo", `product-a=${url(remotes.product)}:own`,
    "--workspace-repo", `service-b=${url(remotes.service)}:own`,
    "--non-interactive", "--authorize",
  ], { encoding: "utf8", env });
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);
  const docs = join(workspace, "repos", "team-docs");
  git(docs, ["config", "user.name", user], env);
  const task = (...args) => spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/task.ts"), ...args], { cwd: docs, encoding: "utf8", env });
  mkdirSync(join(docs, "tasks", slug), { recursive: true });
  assert.equal(task("status", slug, "--init").status, 0);
  for (const repository of ["product-a", "service-b"]) {
    const created = spawnSync(process.execPath, [join(docs, ".agentic-toolkit/bin/worktree.ts"), slug, "--repo", repository], {
      cwd: docs, encoding: "utf8", env,
    });
    assert.equal(created.status, 0, created.stderr + created.stdout);
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(docs, path, ".."), { recursive: true });
    writeFileSync(join(docs, path), text);
  }
  git(docs, ["add", "-A"], env);
  git(docs, ["commit", "-q", "-m", "install and task"], env);
  git(docs, ["push", "-q", "origin", "main"], env);
  const worktree = (repository) => join(workspace, "worktrees", repository, slug);
  return { scratch, env, workspace, docs, task, worktree };
}
