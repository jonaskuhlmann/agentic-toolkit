// Local bare "remote" repositories for the team workspace tests; no network access.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Environment with a private HOME and a fixed commit identity. */
export function gitEnv(home) {
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
}

export function git(cwd, args, env) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", env });
  assert.equal(result.status, 0, `git ${args.join(" ")} in ${cwd}: ${result.stderr}`);
  return result.stdout.trim();
}

/**
 * Create <scratch>/remotes/<name>.git (bare, branch main) from a seed working copy in
 * <scratch>/seeds/<name>; return both paths. The seed pushes later commits.
 */
export function makeRemote(scratch, name, env) {
  const seed = join(scratch, "seeds", name);
  const bare = join(scratch, "remotes", `${name}.git`);
  mkdirSync(join(scratch, "remotes"), { recursive: true });
  git(scratch, ["init", "-q", "-b", "main", seed], env);
  writeFileSync(join(seed, "README.md"), `${name}\n`);
  git(seed, ["add", "-A"], env);
  git(seed, ["commit", "-q", "-m", `${name} initial`], env);
  git(scratch, ["clone", "-q", "--bare", seed, bare], env);
  git(seed, ["remote", "add", "origin", bare], env);
  return { seed, bare };
}

/** Commit a file in the seed and push it to the bare remote; return the new commit. */
export function pushCommit(remote, file, text, env) {
  writeFileSync(join(remote.seed, file), text);
  git(remote.seed, ["add", "-A"], env);
  git(remote.seed, ["commit", "-q", "-m", `change ${file}`], env);
  git(remote.seed, ["push", "-q", "origin", "main"], env);
  return git(remote.seed, ["rev-parse", "HEAD"], env);
}
