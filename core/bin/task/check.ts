// `check` compares the task with the workspace: a bound code worktree that is missing
// or on another branch blocks (exit 2), and so does the task worktree of a branch-only
// binding (single repository) of an open task; drift warns (exit 1): a moved base
// branch, a code repository's main checkout off its listed branch, the documentation
// repository behind origin, an assignee list without you, a settings finding, or team
// files written by a newer toolkit. It only reads: local Git state and
// `git ls-remote`. A fix is a list of Git commands (check-run.ts).

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { ScriptError } from "../shared/errors.ts";
import { entryExists, isObject } from "../shared/files.ts";
import { git, worktreeList } from "../shared/git.ts";
import { SLUG } from "../shared/task-slug.ts";
import { HOST_DIRS, readSetting } from "../shared/team-settings.ts";
import type { WorkspaceContext } from "../workspace/context.ts";
import { mainRootOf } from "./bind.ts";
import { missingWorktreeFix, switchFix } from "./check-fix.ts";
import { compareVersions, count, currentBranch, hasCommit, lsRemote, managedVersionAt, worktreeOf } from "./check-git.ts";
import { TaskUsageError } from "./errors.ts";
import { CLOSED, readStatus, taskDirectoryOf, workingRoot } from "./status.ts";

export type GitCommand = { cwd: string; args: string[] };
export type Fix = { description: string; commands: GitCommand[] };
export type Finding = { level: "ok" | "info" | "warn" | "block"; subject: string; text: string; notes: string[]; fix: Fix | null };
/** What a finding offers: a fix, or notes on how to resolve it by hand. */
export type FixOption = { notes?: string[]; fix?: Fix | null };
export type AddFinding = (level: Finding["level"], subject: string, text: string, option?: FixOption) => void;
type Shown = (path: string) => string;

/** The sibling workspace script when installed (workspace location), else null. */
export async function loadWorkspaceModule(): Promise<typeof import("../workspace.ts") | null> {
  const url = new URL("../workspace.ts", import.meta.url);
  if (!existsSync(fileURLToPath(url))) return null;
  return import(url.href);
}

/**
 * Inspect a task against the workspace. Returns the findings in report order. Reads only.
 * @param cwd any directory inside the working tree that holds tasks/<slug>/
 */
export async function inspectTask(cwd: string, slug: string) {
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  const root = workingRoot(cwd);
  const read = readStatus(taskDirectoryOf(root, slug));
  const findings: Finding[] = [];
  const add: AddFinding = (level, subject, text, { notes = [], fix = null } = {}) => findings.push({ level, subject, text, notes, fix });

  if (read.source === "none") {
    add("warn", "status", `tasks/${slug}/ has no status.json; create it with: task.ts status ${slug} --init`);
  } else if (read.source === "legacy") {
    add("info", "status", `legacy state ${read.state} from ${read.artifact}; status.json is written on the next status change`);
  } else {
    add("ok", "status", `state ${read.status.state}, responsible ${read.status.responsible}`);
    const user = git(root, "config", "user.name").stdout;
    const assignees = read.status.assignees;
    if (!user) {
      add("warn", "assignee", "Git user.name is not set; cannot compare with the assignees");
    } else if (!assignees.includes(user)) {
      add("warn", "assignee", `${assignees.length ? assignees.join(", ") : "nobody"} (you: ${user})`);
    }
  }

  const main = mainRootOf(root);
  const workspace = await loadWorkspaceModule();
  let context: WorkspaceContext | null = null;
  let contextError: string | null = workspace ? null : ".agentic-toolkit/bin/workspace.ts is not installed";
  if (workspace) {
    try {
      context = workspace.loadContext(main);
    } catch (error) {
      if (!(error instanceof ScriptError)) throw error;
      contextError = error.message;
    }
  }
  const shown = (path: string) => {
    if (!context) return path;
    const rest = relative(context.workspaceRoot, path);
    return rest && !rest.startsWith("..") && !isAbsolute(rest) ? rest.split("\\").join("/") : path;
  };

  const binding = read.source === "file" ? read.status.binding : { branch: null, repositories: [] };
  if (binding.repositories.length && !context) {
    add("block", "binding", `cannot check the bound worktrees of ${binding.repositories.join(", ")}: ${contextError}`);
  } else if (read.source === "file" && binding.branch !== null && context && binding.repositories.length) {
    const responsible = read.status.responsible;
    for (const name of binding.repositories) checkRepository(context, slug, name, binding.branch, responsible, add, shown);
  }

  if (read.source === "file" && !CLOSED.includes(read.status.state) && binding.branch && !binding.repositories.length) {
    checkTaskWorktree(main, context, slug, binding.branch, read.status.responsible, add, shown);
  }

  if (context?.self.role === "documentation") checkDocumentation(context, main, add);

  if (workspace) {
    for (const row of workspace.settingsFindings(workspace.inspectSettingsFiles(main))) {
      add("warn", "settings", workspace.describeSettingsRow(row));
    }
  } else {
    add("info", "settings", "not checked: .agentic-toolkit/bin/workspace.ts is not installed");
  }
  return findings;
}

/**
 * Where worktree.ts puts the worktree of a single-repository task, or null when the
 * location cannot be resolved. Mirrors locationDir of worktree.ts.
 */
export function taskWorktreePath(main: string, context: WorkspaceContext | null, slug: string) {
  const local = readSetting(main, "local.json");
  if (!isObject(local)) return null;
  const location = local.worktree_location;
  const repository = basename(main);
  if (location === "workspace") return context ? join(context.workspaceRoot, "worktrees", context.self.name, slug) : null;
  if (location === "repo") {
    const project = readSetting(main, "project.json");
    const host = isObject(project) && Array.isArray(project.hosts) && project.hosts.length === 1 ? project.hosts[0] : local.host;
    return HOST_DIRS[String(host)] ? join(main, HOST_DIRS[String(host)], "worktrees", slug) : null;
  }
  if (location === "home") return join(homedir(), ".agentic-toolkit", "workspaces", repository, slug);
  if (location === "custom" && typeof local.worktree_base === "string" && local.worktree_base) return join(local.worktree_base, repository, slug);
  return null;
}

/**
 * Rule for a branch-only binding (single repository): a worktree of the main checkout
 * is on the bound branch. Another branch or a missing worktree blocks.
 */
export function checkTaskWorktree(
  main: string, context: WorkspaceContext | null, slug: string, branch: string, responsible: string, add: AddFinding, shown: Shown,
) {
  const registered = worktreeList(main).filter((item) => entryExists(item.path));
  const onBranch = registered.find((item) => item.branch === branch);
  if (onBranch) {
    add("ok", "worktree", `${shown(onBranch.path)} on branch ${branch}`);
    return;
  }
  const expected = taskWorktreePath(main, context, slug);
  if (expected && worktreeOf(expected, main)) {
    const actual = currentBranch(expected);
    add("block", "worktree", `${shown(expected)} on ${actual ? `branch ${actual}` : "a detached HEAD"}  (binding: ${branch})`, switchFix(main, expected, branch, shown));
    return;
  }
  const text = `no worktree on branch ${branch}${expected ? ` at ${shown(expected)}` : ""}  (binding: ${branch})`;
  if (!expected || entryExists(expected)) {
    add("block", "worktree", text, { notes: [expected ? "move the folder away by hand; the check never deletes or overwrites it" : "the worktree location cannot be resolved; recreate it with: bun .agentic-toolkit/bin/worktree.ts " + slug] });
    return;
  }
  add("block", "worktree", text, missingWorktreeFix(main, expected, branch, null, responsible, shown));
}

/** Rules for one bound code repository: its main checkout and its task worktree. */
export function checkRepository(
  context: WorkspaceContext, slug: string, name: string, branch: string, responsible: string, add: AddFinding, shown: Shown,
) {
  const entry = context.repositories.find((item) => item.name === name);
  if (!entry || entry.role !== "own") {
    add("block", name, `bound to the task, but not listed as an own repository in .agentic-toolkit/workspace.json`);
    return;
  }
  const mainPath = entry.path;
  const worktree = join(context.workspaceRoot, "worktrees", name, slug);
  if (!worktreeOf(mainPath, mainPath)) {
    add("block", name, `main checkout missing at ${shown(mainPath)}; run bun .agentic-toolkit/bin/workspace.ts sync`);
    return;
  }
  const mainBranch = currentBranch(mainPath);
  if (mainBranch !== entry.branch) {
    add("warn", shown(mainPath), `main checkout on ${mainBranch ? `branch ${mainBranch}` : "a detached HEAD"}  (base branch: ${entry.branch})`);
  }

  if (!worktreeOf(worktree, mainPath)) {
    const present = entryExists(worktree);
    add("block", name, present
      ? `${shown(worktree)} is no worktree of ${shown(mainPath)}  (binding: ${branch})`
      : `worktree missing at ${shown(worktree)}  (binding: ${branch})`,
    present ? { notes: ["move the folder away by hand; the check never deletes or overwrites it"] } : missingWorktreeFix(mainPath, worktree, branch, name, responsible, shown));
    return;
  }
  const actual = currentBranch(worktree);
  if (actual !== branch) {
    add("block", name, `worktree on ${actual ? `branch ${actual}` : "a detached HEAD"}  (binding: ${branch})`, switchFix(mainPath, worktree, branch, shown));
    return;
  }
  const base = [`refs/remotes/origin/${entry.branch}`, `refs/heads/${entry.branch}`]
    .find((ref) => git(mainPath, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`).status === 0);
  if (!base) {
    add("ok", name, `worktree present, branch ${branch}`);
    return;
  }
  const label = base.startsWith("refs/remotes/") ? `origin/${entry.branch}` : entry.branch;
  const ahead = count(worktree, `${base}..HEAD`);
  add("ok", name, `worktree present, branch ${branch}, ${ahead} commit(s) ahead of ${label}`);
  const fork = git(worktree, "merge-base", "HEAD", base);
  const moved = fork.status === 0 ? count(worktree, `${fork.stdout}..${base}`) : null;
  if (moved) add("warn", name, `${label} moved ${moved} commit(s) since the task branch left it`);
}

/** Rules for the documentation repository: behind origin, team files from a newer toolkit. */
export function checkDocumentation(context: WorkspaceContext, main: string, add: AddFinding) {
  const { name, branch } = context.self;
  let remote = lsRemote(main, branch);
  let note = "";
  if (!remote.reachable) {
    const fetched = git(main, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}^{commit}`);
    if (fetched.status !== 0) {
      add("info", name, `not compared with origin/${branch}: ${remote.reason}`);
      return;
    }
    note = ` (${remote.reason}; compared with the last fetched state)`;
    remote = { reachable: true, commit: fetched.stdout };
  }
  if (!remote.commit) {
    add("info", name, `origin has no branch ${branch}; nothing to compare`);
    return;
  }
  const update = `update with: git -C ${main} pull --ff-only`;
  if (!hasCommit(main, remote.commit)) {
    add("warn", name, `behind origin/${branch}: origin has commits not fetched yet (skills or team settings may have changed); ${update}`);
    return;
  }
  const behind = count(main, `HEAD..${remote.commit}`);
  if (behind) {
    add("warn", name, `${behind} commit(s) behind origin/${branch}${note} (skills or team settings changed); ${update}`);
  } else {
    add("ok", name, `up to date with origin/${branch}${note}`);
  }
  const local = managedVersionAt(main, "HEAD");
  const team = managedVersionAt(main, remote.commit);
  if (team && compareVersions(team, local) === 1) {
    add("warn", "toolkit", `origin/${branch} has managed files from agentic-toolkit ${team}, this checkout from ${local};` +
      ` pull, and run setup only with agentic-toolkit ${team} or newer`);
  }
}
