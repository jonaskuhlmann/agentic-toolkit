// `bind` records that a code repository (an own entry of .agentic-toolkit/workspace.json)
// works on the task's one branch: the first bind sets binding.branch (default:
// branch_prefix of .agentic-toolkit/project.json plus the slug), later binds must use
// the same branch, and changing it needs --rebind, which is written to the history.
// Outside a documentation workspace the repository is optional: `bind <slug> --branch
// <branch>` records only the task branch of the single repository
// (binding.repositories stays []).

import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { ScriptError } from "../shared/errors.ts";
import { isObject, realOrSelf } from "../shared/files.ts";
import { git, worktreeList } from "../shared/git.ts";
import type { Out } from "../shared/output.ts";
import { SLUG } from "../shared/task-slug.ts";
import { branchPrefix, readSetting } from "../shared/team-settings.ts";
import { TaskError, TaskUsageError } from "./errors.ts";
import { CLOSED, describeStatus, gitUser, localDate, newStatus, readStatus, taskDirectoryOf, validRepositoryName, writeStatus } from "./status.ts";

/** A checked bind, ready to be recorded. */
export type PreparedBind = {
  root: string; slug: string; taskDirectory: string; repository: string | null;
  branch: string; rebind: boolean; by: string;
};

/** Throw unless .agentic-toolkit/workspace.json lists the repository as an own (code) repository. */
export function requireCodeRepository(root: string, name: string) {
  const workspace = readSetting(root, "workspace.json");
  if (workspace === null) {
    throw new TaskError(`bind needs .agentic-toolkit/workspace.json listing ${name} as an own repository`);
  }
  if (!isObject(workspace) || !Array.isArray(workspace.repositories)) {
    throw new TaskError(".agentic-toolkit/workspace.json must hold a repositories list");
  }
  const repositories: unknown[] = workspace.repositories;
  const entry = repositories.find((item): item is Record<string, unknown> => isObject(item) && item.name === name);
  if (!entry) throw new TaskError(`${name} is not listed in .agentic-toolkit/workspace.json`);
  if (entry.role !== "own") {
    throw new TaskError(`${name} is listed as ${entry.role}; a task binds only own (code) repositories`);
  }
}

/** True when .agentic-toolkit/workspace.json lists a documentation repository. */
export function inDocumentationWorkspace(root: string) {
  const workspace = readSetting(root, "workspace.json");
  return isObject(workspace) && Array.isArray(workspace.repositories) &&
    workspace.repositories.some((item) => isObject(item) && item.role === "documentation");
}

/**
 * Check a bind before anything changes: the task has a status (status.json or a
 * legacy state) and is open, the repository is an own repository of the workspace,
 * the branch is valid and matches the task's bound branch unless rebind is set, and
 * the Git user name is known. Returns the prepared bind with the resolved branch.
 * @param root working tree holding tasks/<slug>/ and .agentic-toolkit/
 * @param repository workspace.json name of the code repository; null records
 *   only the task branch of a single repository (not allowed in a documentation workspace)
 */
export function prepareBind(
  root: string, slug: string, repository: string | null, { branch, rebind = false }: { branch?: string; rebind?: boolean } = {},
): PreparedBind {
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  if (repository !== null && !validRepositoryName(repository)) throw new TaskUsageError(`invalid repository name: ${JSON.stringify(repository)}`);
  if (rebind && branch === undefined) throw new TaskUsageError("--rebind requires --branch with the new branch");
  if (repository === null && inDocumentationWorkspace(root)) {
    throw new TaskUsageError("bind requires a repository name in a documentation workspace");
  }
  const taskDirectory = taskDirectoryOf(root, slug);
  const read = readStatus(taskDirectory);
  if (read.source === "none") {
    throw new TaskError(`tasks/${slug}/ has no status.json; create it with: task.ts status ${slug} --init`);
  }
  const state = read.source === "file" ? read.status.state : read.state;
  if (CLOSED.includes(state)) throw new TaskError(`task is ${state}; its binding is not changed`);
  if (repository !== null) requireCodeRepository(root, repository);
  const bound = read.source === "file" ? read.status.binding.branch : null;
  const target = branch ?? bound ?? `${branchPrefix(root)}${slug}`;
  if (!target || target.startsWith("-") || git(root, "check-ref-format", "--branch", target).status !== 0) {
    throw new TaskError(`invalid branch name: ${target}`);
  }
  if (bound !== null && bound !== target && !rebind) {
    throw new TaskError(
      `tasks/${slug} is bound to branch ${bound}; ${repository ?? "the task"} must use the same branch ` +
      "(change the branch of the whole task with --branch <branch> --rebind)",
    );
  }
  return { root, slug, taskDirectory, repository, branch: target, rebind, by: gitUser(root) };
}

/**
 * Record a prepared bind in status.json: set the branch, add the repository, and
 * append one history entry per change (a rebind names the old and new branch).
 * The status is read again, so a change since prepareBind is kept.
 */
export function bind(
  prepared: PreparedBind, { out = (text) => process.stdout.write(text), now = new Date() }: { out?: Out; now?: Date } = {},
): "created" | "updated" | "unchanged" {
  const { slug, taskDirectory, repository, branch, by } = prepared;
  const read = readStatus(taskDirectory);
  if (read.source === "none") {
    throw new TaskError(`tasks/${slug}/ has no status.json; create it with: task.ts status ${slug} --init`);
  }
  const today = localDate(now);
  const created = read.source !== "file";
  const status = created ? newStatus(read, by, today) : structuredClone(read.status);
  const length = status.history.length;
  const { binding } = status;
  const previous = binding.branch;
  const listed = repository === null || binding.repositories.includes(repository);
  if (previous !== branch && (previous !== null || listed)) {
    status.history.push({ state: status.state, on: today, by, change: `binding branch ${previous ?? "(none)"} -> ${branch}` });
  }
  binding.branch = branch;
  if (!listed) {
    binding.repositories.push(repository);
    status.history.push({ state: status.state, on: today, by, change: `bound ${repository} on branch ${branch}` });
  }
  if (!created && status.history.length === length) {
    out(`unchanged: tasks/${slug}/status.json already binds ${repository ?? "the task"} on branch ${branch}\n`);
    return "unchanged";
  }
  status.updated = today;
  writeStatus(taskDirectory, slug, status);
  out(`${created ? "created" : "updated"}: tasks/${slug}/status.json\n`);
  describeStatus(slug, { source: "file", status }, out);
  return created ? "created" : "updated";
}

/**
 * Other checkouts of a single repository that hold their own copy of
 * tasks/<slug>/status.json: the main checkout and the worktree on the bound branch,
 * each only when that copy exists. The checkout at root itself is left out.
 * Returns working-tree roots.
 */
export function bindingMirrors(root: string, slug: string, branch: string) {
  const main = mainRootOf(root);
  const seen = new Set([realOrSelf(root)]);
  const mirrors: string[] = [];
  const candidates = [main, ...worktreeList(main).filter((item) => item.branch === branch).map((item) => item.path)];
  for (const path of candidates) {
    const real = realOrSelf(path);
    if (seen.has(real)) continue;
    seen.add(real);
    if (existsSync(join(real, "tasks", slug, "status.json"))) mirrors.push(real);
  }
  return mirrors;
}

/**
 * Write a branch-only binding (single repository) also into the other checkouts'
 * copies of status.json, so task.ts check blocks from the main checkout as well.
 * A copy that cannot be bound (closed task, other branch without --rebind) is
 * reported and left unchanged. A repository binding has no mirrors.
 * Returns the number of copies that could not be bound.
 */
export function bindMirrors(
  prepared: PreparedBind, { out = (text) => process.stdout.write(text), now = new Date() }: { out?: Out; now?: Date } = {},
) {
  if (prepared.repository !== null) return 0;
  let failed = 0;
  for (const mirror of bindingMirrors(prepared.root, prepared.slug, prepared.branch)) {
    out(`also in ${mirror}:\n`);
    try {
      bind(prepareBind(mirror, prepared.slug, null, { branch: prepared.branch, rebind: prepared.rebind }), { out, now });
    } catch (error) {
      if (!(error instanceof ScriptError)) throw error;
      failed += 1;
      out(`binding not recorded in ${mirror}: ${error.message}\n`);
    }
  }
  return failed;
}

/** Main working-tree root (also from a linked worktree); the working root for other layouts. */
export function mainRootOf(root: string) {
  const common = git(root, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return common.status === 0 && basename(common.stdout) === ".git" ? realOrSelf(dirname(common.stdout)) : root;
}
