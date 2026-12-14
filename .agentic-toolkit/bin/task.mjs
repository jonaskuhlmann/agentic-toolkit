#!/usr/bin/env node
// Read and advance the status of a task, installed by agentic-toolkit setup as
// .agentic-toolkit/bin/task.mjs. Self-contained: Node standard library only (the
// check reuses the settings inspection of the sibling workspace.mjs when installed).
//
// usage: node .agentic-toolkit/bin/task.mjs status <slug>
//        node .agentic-toolkit/bin/task.mjs status <slug> --init [--responsible <name>] [--assignees <a,b>]
//        node .agentic-toolkit/bin/task.mjs status <slug> [--state <state>] [--responsible <name>] [--assignees <a,b>]
//        node .agentic-toolkit/bin/task.mjs bind <slug> [<repository>] [--branch <branch>] [--rebind]
//        node .agentic-toolkit/bin/task.mjs check <slug> [--fix]
//        node .agentic-toolkit/bin/task.mjs start <slug> [--phase <n>] [--print]
//
// The status lives in tasks/<slug>/status.json of the working tree the script is run
// from (the documentation repository's main checkout, or the task worktree of a
// single repository). Identities are Git user names; no email address is written.
// A task without status.json whose numbered task artifact (01-task.md) still carries
// a `status:` frontmatter key is read as that state and reported as legacy; its
// status.json is written on the next explicit status change. `bind` records that a
// code repository (an own entry of .agentic-toolkit/workspace.json) works on the
// task's one branch: the first bind sets binding.branch (default: branch_prefix of
// .agentic-toolkit/project.json plus the slug), later binds must use the same branch,
// and changing it needs --rebind, which is written to the history. Outside a
// documentation workspace the repository is optional: `bind <slug> --branch <branch>`
// records only the task branch of the single repository (binding.repositories stays []).
//
// `check` compares the task with the workspace: a bound code worktree that is missing
// or on another branch blocks (exit 2), and so does the task worktree of a branch-only
// binding (single repository) of an open task; drift warns (exit 1): a moved base branch, a
// code repository's main checkout off its listed branch, the documentation repository
// behind origin, an assignee list without you, a settings finding, or team files
// written by a newer toolkit. It only reads: local Git state and `git ls-remote`.
// With --fix in a terminal it offers each available fix and runs its Git commands only
// after an explicit "y"; without a terminal it never fixes. Apart from such confirmed
// fixes the script changes nothing but tasks/<slug>/status.json.
//
// `start` opens the implementation session of a Documentation Repo task: it runs the
// check (exit 2 opens nothing), takes the current phase of the latest plan (the first
// phase with an unchecked box, or --phase), requires every repository of the phase's
// `Repositories:` line to be bound, and opens the team host. Claude Code starts in the
// documentation repository on every host and attaches the phase worktrees (Claude Code
// and Codex CLI --add-dir, VS Code --add); code worktrees are never the session folder.
// --print prints the command and changes nothing;
// otherwise the task state moves to implementing before the host starts.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const USAGE =
  "usage: task.mjs status <slug> [--init] [--state <state>] [--responsible <name>] [--assignees <a,b>]\n" +
  "       task.mjs bind <slug> [<repository>] [--branch <branch>] [--rebind]\n" +
  "       task.mjs check <slug> [--fix]\n" +
  "       task.mjs start <slug> [--phase <n>] [--print]\n";
export const SCHEMA_VERSION = 1;
/** The task lifecycle in order; a task moves forward along it, never back. */
export const LIFECYCLE = ["captured", "research", "design", "outline", "plan", "implementing", "acceptance", "done"];
/** States outside the lifecycle: blocked pauses an open task, cancelled closes it. */
export const SIDE_STATES = ["blocked", "cancelled"];
export const STATES = [...LIFECYCLE, ...SIDE_STATES];
const CLOSED = ["done", "cancelled"];
// Task slug: lowercase kebab-case, optionally led by a Jira issue key (KEY-111-order-export).
const SLUG = /^(?:[A-Z][A-Z0-9]*-[1-9][0-9]*-)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_KEYS = ["assignees", "binding", "history", "responsible", "schema_version", "state", "updated"];
const BINDING_KEYS = ["branch", "repositories"];
const TASK_ARTIFACT = /^(\d{2,})-task\.md$/;

export class TaskError extends Error {}

/** An invalid command line; the only error that is printed with the usage line. */
class TaskUsageError extends TaskError {}

function git(cwd, ...args) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new TaskError(`cannot run git: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sameKeys(value, keys) {
  return Object.keys(value).sort().join(",") === keys.join(",");
}

/**
 * A Git user name as stored in status.json: a nonempty single line without an email
 * address and without the comma that separates --assignees entries.
 */
export function validIdentity(value) {
  return typeof value === "string" && value.trim() === value && value.length > 0 && !/[\r\n,@<>]/.test(value);
}

function validRepositoryName(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

/** Validate a parsed status.json; return it unchanged or throw TaskError naming the problem. */
export function validateStatus(value) {
  if (!isObject(value)) throw new TaskError("status must be a JSON object");
  if (!sameKeys(value, STATUS_KEYS)) throw new TaskError(`status requires exactly the fields ${STATUS_KEYS.join(", ")}`);
  if (value.schema_version !== SCHEMA_VERSION) {
    throw new TaskError(`unsupported schema_version ${JSON.stringify(value.schema_version)}; this toolkit reads ${SCHEMA_VERSION}`);
  }
  if (!STATES.includes(value.state)) throw new TaskError(`unknown state ${JSON.stringify(value.state)}`);
  if (!validIdentity(value.responsible)) throw new TaskError("responsible must be one Git user name");
  if (!Array.isArray(value.assignees) || !value.assignees.every(validIdentity)) {
    throw new TaskError("assignees must be a list of Git user names");
  }
  if (new Set(value.assignees).size !== value.assignees.length) throw new TaskError("assignees must be unique");
  const { binding } = value;
  if (!isObject(binding) || !sameKeys(binding, BINDING_KEYS)) {
    throw new TaskError(`binding requires exactly the fields ${BINDING_KEYS.join(", ")}`);
  }
  if (binding.branch !== null && (typeof binding.branch !== "string" || !binding.branch)) {
    throw new TaskError("binding.branch must be a branch name or null");
  }
  if (!Array.isArray(binding.repositories) || !binding.repositories.every(validRepositoryName)) {
    throw new TaskError("binding.repositories must be a list of repository names");
  }
  if (new Set(binding.repositories).size !== binding.repositories.length) {
    throw new TaskError("binding.repositories must be unique");
  }
  if (binding.repositories.length && binding.branch === null) {
    throw new TaskError("binding.branch must name the branch of the bound repositories");
  }
  if (typeof value.updated !== "string" || !DATE.test(value.updated)) throw new TaskError("updated must be a YYYY-MM-DD date");
  if (!Array.isArray(value.history) || value.history.length === 0) throw new TaskError("history must be a nonempty list");
  for (const entry of value.history) {
    const keys = isObject(entry) ? Object.keys(entry).sort().join(",") : "";
    if (keys !== "by,on,state" && keys !== "by,change,on,state") {
      throw new TaskError("history entries hold exactly state, on and by, plus an optional change");
    }
    if (!STATES.includes(entry.state)) throw new TaskError(`unknown state in history: ${JSON.stringify(entry.state)}`);
    if (typeof entry.on !== "string" || !DATE.test(entry.on)) throw new TaskError("history dates must be YYYY-MM-DD");
    if (!validIdentity(entry.by)) throw new TaskError("history entries name a Git user name in by");
    if ("change" in entry && (typeof entry.change !== "string" || !entry.change || /[\r\n]/.test(entry.change))) {
      throw new TaskError("history change must be a nonempty single line");
    }
  }
  if (value.history.at(-1).state !== value.state) throw new TaskError("the last history entry must name the current state");
  return value;
}

export function serializeStatus(value) {
  const { schema_version, state, responsible, assignees, binding, updated, history } = validateStatus(value);
  const ordered = {
    schema_version,
    state,
    responsible,
    assignees,
    binding: { branch: binding.branch, repositories: binding.repositories },
    updated,
    history,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** Local calendar date as YYYY-MM-DD. */
export function localDate(now = new Date()) {
  const pad = (number) => String(number).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Root of the working tree the script runs in (task worktrees included). */
function workingRoot(cwd) {
  const top = git(cwd, "rev-parse", "--show-toplevel");
  if (top.status !== 0) throw new TaskError(`not inside a Git working tree: ${cwd}`);
  return realpathSync(top.stdout);
}

/** The Git user name of the person running the script. */
function gitUser(root) {
  const name = git(root, "config", "user.name").stdout;
  if (!name) throw new TaskError("Git user.name is not set; set it with git config user.name <name>");
  if (!validIdentity(name)) throw new TaskError(`Git user.name cannot be stored as an identity: ${JSON.stringify(name)}`);
  return name;
}

function isRegularFile(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * State from the `status:` frontmatter key of the lowest numbered task artifact, or
 * null. Only the first frontmatter block is read; quotes around the value are dropped.
 */
export function legacyState(taskDirectory) {
  const artifacts = readdirSync(taskDirectory)
    .filter((name) => TASK_ARTIFACT.test(name) && isRegularFile(join(taskDirectory, name)))
    .sort((a, b) => Number(TASK_ARTIFACT.exec(a)[1]) - Number(TASK_ARTIFACT.exec(b)[1]));
  if (!artifacts.length) return null;
  const text = readFileSync(join(taskDirectory, artifacts[0]), "utf8").replace(/\r\n/g, "\n");
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!frontmatter) return null;
  const line = frontmatter[1].split("\n").find((entry) => /^status\s*:/.test(entry));
  if (!line) return null;
  const raw = line.slice(line.indexOf(":") + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!STATES.includes(raw)) throw new TaskError(`${artifacts[0]} frontmatter names an unknown status: ${JSON.stringify(raw)}`);
  return { state: raw, artifact: artifacts[0] };
}

/**
 * Read the status of a task: { source: "file", status } from status.json,
 * { source: "legacy", state, artifact } from the task artifact's frontmatter, or
 * { source: "none" }. An unreadable or invalid status.json throws.
 */
export function readStatus(taskDirectory) {
  const path = join(taskDirectory, "status.json");
  if (existsSync(path)) {
    if (!isRegularFile(path)) throw new TaskError("status.json must be a regular file");
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      throw new TaskError(`cannot read status.json: ${error.message}`);
    }
    try {
      return { source: "file", status: validateStatus(parsed) };
    } catch (error) {
      throw new TaskError(`invalid status.json: ${error.message}`);
    }
  }
  const legacy = legacyState(taskDirectory);
  return legacy ? { source: "legacy", ...legacy } : { source: "none" };
}

/**
 * Outcome of a state change request: "set" (write), "unchanged" (same state) or
 * "kept" (the task is already further along). Throws for a closed task.
 */
export function transition(current, target) {
  if (!STATES.includes(target)) throw new TaskUsageError(`unknown state: ${target} (choices: ${STATES.join(", ")})`);
  if (current === target) return "unchanged";
  if (CLOSED.includes(current)) throw new TaskError(`task is ${current}; its state is not changed`);
  if (current === "blocked" || SIDE_STATES.includes(target)) return "set";
  return LIFECYCLE.indexOf(target) < LIFECYCLE.indexOf(current) ? "kept" : "set";
}

function parseAssignees(value) {
  const names = value.split(",").map((name) => name.trim()).filter(Boolean);
  for (const name of names) {
    if (!validIdentity(name)) throw new TaskUsageError(`invalid assignee: ${JSON.stringify(name)}`);
  }
  if (new Set(names).size !== names.length) throw new TaskUsageError("assignees must be unique");
  return names;
}

function writeStatus(taskDirectory, slug, status) {
  const path = join(taskDirectory, "status.json");
  const temporary = join(taskDirectory, `.status.json.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, serializeStatus(status), { flag: "wx" });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    if (error instanceof TaskError) throw error;
    throw new TaskError(`cannot write tasks/${slug}/status.json: ${error.message}`);
  }
}

function describeStatus(slug, read, out) {
  if (read.source === "legacy") {
    out(`tasks/${slug}/${read.artifact} (legacy: status from frontmatter; no status.json yet)\n`);
    out(`  state        ${read.state}\n`);
    out("  status.json is written on the next explicit status change.\n");
    return;
  }
  const { status } = read;
  const binding = status.binding.repositories.length
    ? `${status.binding.repositories.join(", ")} on branch ${status.binding.branch ?? "(none)"}`
    : status.binding.branch
      ? `no repository yet, branch ${status.binding.branch}`
      : "(none)";
  out(`tasks/${slug}/status.json\n`);
  out(`  state        ${status.state}\n`);
  out(`  responsible  ${status.responsible}\n`);
  out(`  assignees    ${status.assignees.length ? status.assignees.join(", ") : "(nobody)"}\n`);
  out(`  binding      ${binding}\n`);
  out(`  updated      ${status.updated}\n`);
  const last = status.history.at(-1);
  out(`  last change  ${last.state} on ${last.on} by ${last.by}${last.change ? ` (${last.change})` : ""}\n`);
}

/** The task directory tasks/<slug>/ of a working tree; throws when it is missing. */
function taskDirectoryOf(root, slug) {
  const taskDirectory = join(root, "tasks", slug);
  if (!existsSync(taskDirectory) || !lstatSync(taskDirectory).isDirectory()) {
    throw new TaskError(`task directory not found: ${join("tasks", slug)}/ in ${root}`);
  }
  return taskDirectory;
}

/**
 * The first status.json of a task: a new task at captured, or a legacy task whose
 * frontmatter state becomes its first history entry.
 */
function newStatus(read, by, today, { responsible, assignees } = {}) {
  const start = read.source === "legacy" ? read.state : "captured";
  const first = { state: start, on: today, by };
  if (read.source === "legacy") first.change = `adopted from ${read.artifact} frontmatter`;
  return {
    schema_version: SCHEMA_VERSION,
    state: start,
    responsible: responsible ?? by,
    assignees: assignees ?? [by],
    binding: { branch: null, repositories: [] },
    updated: today,
    history: [first],
  };
}

/** Parse a team settings file of .agentic-toolkit/, or null when it does not exist. */
function readSetting(root, name) {
  const path = join(root, ".agentic-toolkit", name);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new TaskError(`cannot read .agentic-toolkit/${name}: ${error.message}`);
  }
}

/** The task branch prefix: branch_prefix of .agentic-toolkit/project.json, else empty. */
export function branchPrefix(root) {
  const project = readSetting(root, "project.json");
  if (project === null) return "";
  if (!isObject(project) || typeof project.branch_prefix !== "string") {
    throw new TaskError(".agentic-toolkit/project.json must hold branch_prefix as a string");
  }
  return project.branch_prefix;
}

/** Throw unless .agentic-toolkit/workspace.json lists the repository as an own (code) repository. */
function requireCodeRepository(root, name) {
  const workspace = readSetting(root, "workspace.json");
  if (workspace === null) {
    throw new TaskError(`bind needs .agentic-toolkit/workspace.json listing ${name} as an own repository`);
  }
  if (!isObject(workspace) || !Array.isArray(workspace.repositories)) {
    throw new TaskError(".agentic-toolkit/workspace.json must hold a repositories list");
  }
  const entry = workspace.repositories.find((item) => isObject(item) && item.name === name);
  if (!entry) throw new TaskError(`${name} is not listed in .agentic-toolkit/workspace.json`);
  if (entry.role !== "own") {
    throw new TaskError(`${name} is listed as ${entry.role}; a task binds only own (code) repositories`);
  }
}

/** True when .agentic-toolkit/workspace.json lists a documentation repository. */
function inDocumentationWorkspace(root) {
  const workspace = readSetting(root, "workspace.json");
  return isObject(workspace) && Array.isArray(workspace.repositories) &&
    workspace.repositories.some((item) => isObject(item) && item.role === "documentation");
}

/**
 * Check a bind before anything changes: the task has a status (status.json or a
 * legacy state) and is open, the repository is an own repository of the workspace,
 * the branch is valid and matches the task's bound branch unless rebind is set, and
 * the Git user name is known. Returns the prepared bind with the resolved branch.
 * @param {string} root working tree holding tasks/<slug>/ and .agentic-toolkit/
 * @param {string} slug
 * @param {string|null} repository workspace.json name of the code repository; null records
 *   only the task branch of a single repository (not allowed in a documentation workspace)
 * @param {{branch?: string, rebind?: boolean}} [options]
 */
export function prepareBind(root, slug, repository, { branch, rebind = false } = {}) {
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  if (repository !== null && !validRepositoryName(repository)) throw new TaskUsageError(`invalid repository name: ${JSON.stringify(repository)}`);
  if (rebind && branch === undefined) throw new TaskUsageError("--rebind requires --branch with the new branch");
  if (repository === null && inDocumentationWorkspace(root)) {
    throw new TaskUsageError("bind requires a repository name in a documentation workspace");
  }
  const taskDirectory = taskDirectoryOf(root, slug);
  const read = readStatus(taskDirectory);
  if (read.source === "none") {
    throw new TaskError(`tasks/${slug}/ has no status.json; create it with: task.mjs status ${slug} --init`);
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
 * @returns {"created"|"updated"|"unchanged"}
 */
export function bind(prepared, { out = (text) => process.stdout.write(text), now = new Date() } = {}) {
  const { slug, taskDirectory, repository, branch, by } = prepared;
  const read = readStatus(taskDirectory);
  if (read.source === "none") {
    throw new TaskError(`tasks/${slug}/ has no status.json; create it with: task.mjs status ${slug} --init`);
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
 * @returns {string[]} working-tree roots
 */
export function bindingMirrors(root, slug, branch) {
  const main = mainRootOf(root);
  const seen = new Set([realOrSelf(root)]);
  const mirrors = [];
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
 * copies of status.json, so task.mjs check blocks from the main checkout as well.
 * A copy that cannot be bound (closed task, other branch without --rebind) is
 * reported and left unchanged. A repository binding has no mirrors.
 * @returns {number} copies that could not be bound
 */
export function bindMirrors(prepared, { out = (text) => process.stdout.write(text), now = new Date() } = {}) {
  if (prepared.repository !== null) return 0;
  let failed = 0;
  for (const mirror of bindingMirrors(prepared.root, prepared.slug, prepared.branch)) {
    out(`also in ${mirror}:\n`);
    try {
      bind(prepareBind(mirror, prepared.slug, null, { branch: prepared.branch, rebind: prepared.rebind }), { out, now });
    } catch (error) {
      if (!(error instanceof TaskError)) throw error;
      failed += 1;
      out(`binding not recorded in ${mirror}: ${error.message}\n`);
    }
  }
  return failed;
}

// ---------------------------------------------------------------------------
// Sync check (documentation-repo-team-setup-config, Phase 6). Every rule only reads;
// a fix is a list of Git commands that runs after an explicit "y" in a terminal.

/** Exit codes of the check: in sync, warnings only, blocked (also any error). */
export const CHECK_EXIT = Object.freeze({ ok: 0, warn: 1, block: 2 });
const MARKS = { ok: "\u2713", info: "\u00b7", warn: "\u26a0", block: "\u2717" };
const REMOTE_TIMEOUT_MS = 20000;

function entryExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function realOrSelf(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Main working-tree root (also from a linked worktree); the working root for other layouts. */
function mainRootOf(root) {
  const common = git(root, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return common.status === 0 && basename(common.stdout) === ".git" ? realOrSelf(dirname(common.stdout)) : root;
}

/** True when path is the root of a working tree whose Git common dir is <mainPath>/.git. */
function worktreeOf(path, mainPath) {
  if (!entryExists(path)) return false;
  const top = git(path, "rev-parse", "--show-toplevel");
  if (top.status !== 0 || realOrSelf(top.stdout) !== realOrSelf(path)) return false;
  const common = git(path, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return common.status === 0 && realOrSelf(common.stdout) === realOrSelf(join(mainPath, ".git"));
}

function currentBranch(path) {
  return git(path, "branch", "--show-current").stdout;
}

function count(cwd, range) {
  const result = git(cwd, "rev-list", "--count", range);
  return result.status === 0 ? Number(result.stdout) : null;
}

function hasCommit(cwd, commit) {
  return git(cwd, "cat-file", "-e", `${commit}^{commit}`).status === 0;
}

/**
 * The commit of refs/heads/<branch> on origin, read with `git ls-remote` (changes no
 * local state). { reachable, commit } or { reachable: false, reason }.
 */
function lsRemote(cwd, branch) {
  if (git(cwd, "config", "--get", "remote.origin.url").status !== 0) return { reachable: false, reason: "no origin remote" };
  const result = spawnSync("git", ["-C", cwd, "ls-remote", "--heads", "origin", `refs/heads/${branch}`], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: REMOTE_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.error || result.status !== 0) {
    const reason = result.error ? result.error.message : (result.stderr || "").trim().split("\n").at(-1) || `exit ${result.status}`;
    return { reachable: false, reason: `origin not reachable: ${reason}` };
  }
  const line = result.stdout.split("\n").find((entry) => entry.endsWith(`\trefs/heads/${branch}`));
  return { reachable: true, commit: line ? line.split("\t")[0] : null };
}

/** Linked and main worktrees of a repository: [{ path, branch }] from `git worktree list --porcelain`. */
function worktreeList(mainPath) {
  const result = git(mainPath, "worktree", "list", "--porcelain");
  if (result.status !== 0) return [];
  return result.stdout.split("\n\n").map((block) => {
    const lines = block.split("\n");
    return {
      path: lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length) ?? null,
      branch: lines.find((line) => line.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length) ?? null,
    };
  }).filter((entry) => entry.path);
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)/;

/** -1, 0 or 1 by major.minor.patch; null when either version is not of that form. */
export function compareVersions(left, right) {
  const a = VERSION.exec(left ?? "");
  const b = VERSION.exec(right ?? "");
  if (!a || !b) return null;
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(a[index]) - Number(b[index]);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/** toolkit_version of .agentic-toolkit/managed.json at a commit, else null. */
function managedVersionAt(cwd, commit) {
  const shown = git(cwd, "show", `${commit}:.agentic-toolkit/managed.json`);
  if (shown.status !== 0) return null;
  try {
    const version = JSON.parse(shown.stdout)?.toolkit_version;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/** The sibling workspace script when installed (workspace location), else null. */
async function loadWorkspaceModule() {
  const url = new URL("./workspace.mjs", import.meta.url);
  if (!existsSync(fileURLToPath(url))) return null;
  return import(url.href);
}

/**
 * Inspect a task against the workspace. Returns the findings in report order; each is
 * { level: "ok"|"info"|"warn"|"block", subject, text, notes: string[], fix: null |
 * { description, commands: [{ cwd, args }] } }. Reads only.
 * @param {string} cwd any directory inside the working tree that holds tasks/<slug>/
 * @param {string} slug
 */
export async function inspectTask(cwd, slug) {
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  const root = workingRoot(cwd);
  const read = readStatus(taskDirectoryOf(root, slug));
  const findings = [];
  const add = (level, subject, text, { notes = [], fix = null } = {}) => findings.push({ level, subject, text, notes, fix });

  if (read.source === "none") {
    add("warn", "status", `tasks/${slug}/ has no status.json; create it with: task.mjs status ${slug} --init`);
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
  let context = null;
  let contextError = workspace ? null : ".agentic-toolkit/bin/workspace.mjs is not installed";
  if (workspace) {
    try {
      context = workspace.loadContext(main);
    } catch (error) {
      if (!(error instanceof workspace.WorkspaceError)) throw error;
      contextError = error.message;
    }
  }
  const shown = (path) => {
    if (!context) return path;
    const rest = relative(context.workspaceRoot, path);
    return rest && !rest.startsWith("..") && !isAbsolute(rest) ? rest.split("\\").join("/") : path;
  };

  const binding = read.source === "file" ? read.status.binding : { branch: null, repositories: [] };
  if (binding.repositories.length && !context) {
    add("block", "binding", `cannot check the bound worktrees of ${binding.repositories.join(", ")}: ${contextError}`);
  } else if (binding.repositories.length) {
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
    add("info", "settings", "not checked: .agentic-toolkit/bin/workspace.mjs is not installed");
  }
  return findings;
}

// Host directory of in-repository worktrees; matches worktree.mjs.
const HOST_DIRS = { "claude-code": ".claude", "copilot-vscode": ".github", "codex-cli": ".codex" };

/**
 * Where worktree.mjs puts the worktree of a single-repository task, or null when the
 * location cannot be resolved. Mirrors locationDir of worktree.mjs.
 */
function taskWorktreePath(main, context, slug) {
  const local = readSetting(main, "local.json");
  const location = isObject(local) ? local.worktree_location : null;
  const repository = basename(main);
  if (location === "workspace") return context ? join(context.workspaceRoot, "worktrees", context.self.name, slug) : null;
  if (location === "repo") {
    const project = readSetting(main, "project.json");
    const host = isObject(project) && Array.isArray(project.hosts) && project.hosts.length === 1 ? project.hosts[0] : local.host;
    return HOST_DIRS[host] ? join(main, HOST_DIRS[host], "worktrees", slug) : null;
  }
  if (location === "home") return join(homedir(), ".agentic-toolkit", "workspaces", repository, slug);
  if (location === "custom" && typeof local.worktree_base === "string" && local.worktree_base) return join(local.worktree_base, repository, slug);
  return null;
}

/**
 * Rule for a branch-only binding (single repository): a worktree of the main checkout
 * is on the bound branch. Another branch or a missing worktree blocks.
 */
function checkTaskWorktree(main, context, slug, branch, responsible, add, shown) {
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
    add("block", "worktree", text, { notes: [expected ? "move the folder away by hand; the check never deletes or overwrites it" : "the worktree location cannot be resolved; recreate it with: node .agentic-toolkit/bin/worktree.mjs " + slug] });
    return;
  }
  add("block", "worktree", text, missingWorktreeFix(main, expected, branch, null, responsible, shown));
}

/** Rules for one bound code repository: its main checkout and its task worktree. */
function checkRepository(context, slug, name, branch, responsible, add, shown) {
  const entry = context.repositories.find((item) => item.name === name);
  if (!entry || entry.role !== "own") {
    add("block", name, `bound to the task, but not listed as an own repository in .agentic-toolkit/workspace.json`);
    return;
  }
  const mainPath = entry.path;
  const worktree = join(context.workspaceRoot, "worktrees", name, slug);
  if (!worktreeOf(mainPath, mainPath)) {
    add("block", name, `main checkout missing at ${shown(mainPath)}; run node .agentic-toolkit/bin/workspace.mjs sync`);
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

/** The fix for a missing bound worktree: from the local branch, else from the pushed branch, never fresh. */
function missingWorktreeFix(mainPath, worktree, branch, name, responsible, shown) {
  const registered = worktreeList(mainPath);
  const busy = registered.find((item) => item.branch === branch && realOrSelf(item.path) !== realOrSelf(worktree) && entryExists(item.path));
  if (busy) return { notes: [`branch ${branch} is checked out at ${shown(busy.path)}; free it there, then rerun the check`] };
  // A worktree folder deleted by hand stays registered; --force reuses that registration.
  const stale = registered.some((item) => item.path === worktree || realOrSelf(item.path) === realOrSelf(worktree));
  const force = stale ? ["--force"] : [];
  if (git(mainPath, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`).status === 0) {
    return {
      fix: {
        description: `recreate ${shown(worktree)} from the local branch ${branch}`,
        commands: [{ cwd: mainPath, args: ["worktree", "add", ...force, worktree, branch] }],
      },
    };
  }
  const remote = lsRemote(mainPath, branch);
  if (!remote.reachable) {
    return { notes: [`whether ${branch} was pushed is unknown (${remote.reason}); rerun the check when origin is reachable`] };
  }
  if (!remote.commit) {
    return {
      notes: [
        `branch ${branch} is neither on origin nor in ${shown(mainPath)}: it exists only on the machine that created the worktree;` +
        ` ask ${responsible} to push it. A fresh branch of that name is never created.`,
      ],
    };
  }
  return {
    fix: {
      description: `take over the pushed branch: create ${shown(worktree)} from origin/${branch}`,
      commands: [
        { cwd: mainPath, args: ["fetch", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`] },
        { cwd: mainPath, args: ["worktree", "add", ...force, "--track", "-b", branch, worktree, `origin/${branch}`] },
      ],
    },
    notes: name ? [`the worktree bootstrap of .agentic-toolkit/worktree-repos/${name}.json is not run by the check`] : [],
  };
}

/** The fix for a bound worktree on another branch: switch back, only with a clean tree. */
function switchFix(mainPath, worktree, branch, shown) {
  if (git(worktree, "--no-optional-locks", "status", "--porcelain").stdout) {
    return { notes: [`${shown(worktree)} has local changes; commit or stash them, then rerun the check`] };
  }
  const busy = worktreeList(mainPath).find((item) => item.branch === branch && realOrSelf(item.path) !== realOrSelf(worktree) && entryExists(item.path));
  if (busy) return { notes: [`branch ${branch} is checked out at ${shown(busy.path)}; free it there, then rerun the check`] };
  return {
    fix: { description: `switch ${shown(worktree)} back to ${branch}`, commands: [{ cwd: worktree, args: ["switch", branch] }] },
  };
}

/** Rules for the documentation repository: behind origin, team files from a newer toolkit. */
function checkDocumentation(context, main, add) {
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

/** Exit code for a list of findings. */
export function checkExit(findings) {
  if (findings.some((item) => item.level === "block")) return CHECK_EXIT.block;
  return findings.some((item) => item.level === "warn") ? CHECK_EXIT.warn : CHECK_EXIT.ok;
}

const shellWord = (word) => (/^[A-Za-z0-9_./:@+=-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);
const commandLine = ({ cwd, args }) => ["git", "-C", cwd, ...args].map(shellWord).join(" ");

function report(slug, findings, out, { fix }) {
  out(`task check: ${slug}\n`);
  for (const item of findings) {
    out(`  ${MARKS[item.level]} ${item.subject.padEnd(11)} ${item.text}\n`);
    for (const note of item.notes) out(`      ${note}\n`);
    if (item.fix) {
      out(`      fix: ${item.fix.description}${fix ? "" : "  (run task.mjs check " + slug + " --fix in a terminal; it asks first)"}\n`);
    }
  }
  const blocks = findings.filter((item) => item.level === "block").length;
  const warnings = findings.filter((item) => item.level === "warn").length;
  if (blocks) {
    out(`  \u2192 blocked: ${blocks} hard mismatch(es); the task does not continue until they are fixed\n`);
  } else if (warnings) {
    out(`  \u2192 ${warnings} warning(s); work can continue\n`);
  } else {
    out("  \u2192 in sync\n");
  }
}

/** Ask one question on the terminal; true only for y or yes. */
async function askTerminal(question) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise((resolve) => {
      prompt.question(question, resolve);
      prompt.once("close", () => resolve(""));
    });
    return /^(y|yes)$/i.test(answer.trim());
  } finally {
    prompt.close();
  }
}

/**
 * Run the check and report it; with fix and an interactive terminal, offer each
 * available fix, run its commands only after confirm() answers true, and check again.
 * Non-interactive runs never fix. Returns the exit code of the last check.
 * @param {string} cwd
 * @param {string} slug
 * @param {{fix?: boolean, interactive?: boolean, confirm?: (question: string) => Promise<boolean>,
 *   out?: (text: string) => void}} [options]
 */
export async function runCheck(cwd, slug, {
  fix = false,
  interactive = Boolean(process.stdin.isTTY),
  confirm = askTerminal,
  out = (text) => process.stdout.write(text),
} = {}) {
  let findings = await inspectTask(cwd, slug);
  report(slug, findings, out, { fix });
  const fixes = findings.filter((item) => item.fix);
  if (!fix || !fixes.length) return checkExit(findings);
  if (!interactive) {
    out("Fixes run only after confirmation in a terminal; this run is not interactive, so nothing was changed.\n");
    return checkExit(findings);
  }
  let applied = 0;
  for (const item of fixes) {
    out(`\n${item.subject}: ${item.fix.description}\n`);
    for (const command of item.fix.commands) out(`  ${commandLine(command)}\n`);
    if (!(await confirm(`Apply this fix? [y/N] `))) {
      out("  skipped; nothing changed\n");
      continue;
    }
    let failed = false;
    for (const command of item.fix.commands) {
      if (command.args[0] === "worktree" && command.args[1] === "add") mkdirSync(dirname(command.args.at(-2)), { recursive: true });
      const result = git(command.cwd, ...command.args);
      if (result.status !== 0) {
        out(`  failed: ${commandLine(command)}: ${result.stderr || result.stdout}\n`);
        failed = true;
        break;
      }
    }
    if (!failed) {
      applied += 1;
      out("  applied\n");
    }
  }
  if (!applied) return checkExit(findings);
  out("\n");
  findings = await inspectTask(cwd, slug);
  report(slug, findings, out, { fix: false });
  return checkExit(findings);
}

// ---------------------------------------------------------------------------
// Task start (documentation-repo-team-setup-config, Phase 7). The launch is a pure
// function of the host, the phase worktrees and the paths; only start() runs it.

/** Hosts the toolkit generates for; every host opens in the documentation repository. */
export const LAUNCH_HOSTS = Object.freeze({
  "claude-code": { label: "Claude Code" },
  "copilot-vscode": { label: "Copilot in VS Code" },
  "codex-cli": { label: "Codex CLI" },
});
const PLAN_ARTIFACT = /^(\d{2,})-plan(?:-[^/\\]*)?\.md$/;
const PHASE_HEADING = /^##\s+(?:(\u2705)\s*)?Phase\s+(\d+)\s*:\s*(.*?)\s*$/;
const CHECKBOX = /^\s*[-*]\s+\[([ xX])\]/;
const REPOSITORIES_LINE = /^Repositories:\s*(.*?)\s*$/;
const VERIFICATION_ITEM = /^\s*(?:[-*]\s+)?([A-Za-z0-9][A-Za-z0-9._-]*):\s+(.+?)\s*$/;

/** The latest numbered plan artifact (NN-plan-*.md) of a task directory, or null. */
export function latestPlan(taskDirectory) {
  const plans = readdirSync(taskDirectory)
    .filter((name) => PLAN_ARTIFACT.test(name) && isRegularFile(join(taskDirectory, name)))
    .sort((a, b) => Number(PLAN_ARTIFACT.exec(a)[1]) - Number(PLAN_ARTIFACT.exec(b)[1]) || a.localeCompare(b));
  return plans.at(-1) ?? null;
}

const unquote = (text) => text.trim().replace(/^`(.*)`$/, "$1").trim();

/**
 * The phases of a plan: [{ number, title, done, repositories, verification }].
 * A phase runs from its `## Phase N: title` heading to the next level 1 or 2 heading;
 * fenced code blocks are skipped. It is done when its title carries a check mark, or
 * when it has checkboxes and none is unchecked. repositories is null without a
 * `Repositories:` line and [] for `Repositories: none`; verification lists the
 * `- <repository>: <command>` entries below `Verification:`.
 * @param {string} text plan Markdown
 */
export function parsePlanPhases(text) {
  const phases = [];
  let phase = null;
  let fence = null;
  let verifying = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !line.trim().slice(marker[1].length).trim()) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      verifying = null;
      continue;
    }
    const heading = PHASE_HEADING.exec(line);
    if (heading) {
      phase = { number: Number(heading[2]), title: heading[3], marked: Boolean(heading[1]), boxes: 0, open: 0, repositories: null, verification: [] };
      phases.push(phase);
      verifying = null;
      continue;
    }
    if (/^#{1,2}\s/.test(line)) {
      phase = null;
      verifying = null;
      continue;
    }
    if (!phase) continue;
    if (verifying) {
      const item = VERIFICATION_ITEM.exec(line);
      if (item && !CHECKBOX.test(line)) {
        phase.verification.push({ repository: item[1], command: unquote(item[2]) });
        verifying.items += 1;
        continue;
      }
      if (!line.trim() && !verifying.items) continue;
      verifying = null;
    }
    const box = CHECKBOX.exec(line);
    if (box) {
      phase.boxes += 1;
      if (box[1] === " ") phase.open += 1;
      continue;
    }
    const repositories = REPOSITORIES_LINE.exec(line);
    if (repositories && phase.repositories === null) {
      const value = unquote(repositories[1]);
      phase.repositories = /^none$/i.test(value) ? [] : value.split(",").map(unquote).filter(Boolean);
      continue;
    }
    if (/^Verification:\s*$/.test(line)) verifying = { items: 0 };
  }
  return phases.map(({ number, title, marked, boxes, open, repositories, verification }) => ({
    number, title, done: marked || (boxes > 0 && open === 0), repositories, verification,
  }));
}

/** The phase to start: --phase N, else the first phase that is not done. */
export function selectPhase(phases, number) {
  if (!phases.length) throw new TaskError("the plan has no ## Phase <n>: <title> headings");
  if (number !== undefined) {
    const chosen = phases.find((item) => item.number === number);
    if (!chosen) throw new TaskError(`the plan has no phase ${number} (phases: ${phases.map((item) => item.number).join(", ")})`);
    return chosen;
  }
  const current = phases.find((item) => !item.done);
  if (!current) throw new TaskError("every plan phase is checked off; pass --phase <n> to open one again");
  return current;
}

/** One line for the session's first prompt: plan, phase, task folder, worktrees, checks. */
function sessionPrompt({ slug, planPath, phase, taskDir, branch, worktrees, verification }) {
  const parts = [`Task ${slug}: implement phase ${phase.number} (${phase.title}) of ${planPath} with /implement-plan.`];
  parts.push(`Task folder: ${taskDir}; record progress and status there.`);
  parts.push(`Edit code only in the attached worktrees ${worktrees.map((item) => `${item.path} (${item.repository})`).join(", ")} on branch ${branch}; commit code per worktree and task files separately in the documentation repository.`);
  parts.push("This session runs in the documentation repository: the code repositories' own instructions do not load, so read them in each worktree and run the plan's verification commands there.");
  if (verification.length) {
    parts.push(`Verification: ${verification.map((item) => `${item.repository}: ${item.command}`).join("; ")}.`);
  }
  return parts.join(" ");
}

/**
 * How to open the implementation session; pure, starts nothing. Returns
 * { host, label, cwd, command, args, prompt, attached, notes }. Every host opens in
 * the documentation repository (its skills load there) and attaches the phase
 * worktrees: Claude Code `claude '<prompt>' --add-dir <worktree>...`, Copilot in VS
 * Code `code . --add <worktree>...` (the prompt is printed for the chat), Codex CLI
 * `codex '<prompt>' --add-dir <worktree>...` (prompt first, as for Claude Code, so a
 * multi-value --add-dir cannot take it as a directory). The runtime result of the attachment is
 * recorded in docs/host-compatibility.md.
 * @param {string} host claude-code | copilot-vscode | codex-cli
 * @param {{ slug: string, worktrees: {repository: string, path: string}[], docRepo: string,
 *   taskDir: string, planPath: string, phase: {number: number, title: string},
 *   branch: string, verification?: {repository: string, command: string}[] }} context
 */
export function launchCommand(host, { slug, worktrees, docRepo, taskDir, planPath, phase, branch, verification = [] }) {
  const profile = LAUNCH_HOSTS[host];
  if (!profile) throw new TaskError(`unknown host: ${host} (choices: ${Object.keys(LAUNCH_HOSTS).join(", ")})`);
  if (!worktrees.length) throw new TaskError("task start needs at least one phase worktree");
  const prompt = sessionPrompt({ slug, planPath, phase, taskDir, branch, worktrees, verification });
  const attached = worktrees.map((item) => item.path);
  const checks = verification.length
    ? verification.map((item) => `${item.repository}: ${item.command}`)
    : ["the plan names no verification commands for this phase"];
  const notes = [
    "the session opens in the documentation repository; code worktrees are attached, never the session folder",
    `code-repo checks come from the plan: ${checks.join("; ")}`,
  ];
  const base = { host, label: profile.label, cwd: docRepo, prompt, attached };
  if (host === "claude-code") {
    return { ...base, command: "claude", args: [prompt, ...attached.flatMap((path) => ["--add-dir", path])], notes };
  }
  if (host === "copilot-vscode") {
    return {
      ...base, command: "code", args: [".", ...attached.flatMap((path) => ["--add", path])],
      notes: [...notes, `first prompt for the session: ${prompt}`],
    };
  }
  return { ...base, command: "codex", args: [prompt, ...attached.flatMap((path) => ["--add-dir", path])], notes };
}

/** The launch as one shell line: cd <cwd> && <command> <args>. */
export function launchLine(launch) {
  return `cd ${shellWord(launch.cwd)} && ${[launch.command, ...launch.args].map(shellWord).join(" ")}`;
}

/** The team host: hosts[0] of .agentic-toolkit/project.json, else host of local.json. */
function teamHost(root) {
  const project = readSetting(root, "project.json");
  if (project !== null) {
    if (!isObject(project) || !Array.isArray(project.hosts) || project.hosts.length !== 1 || typeof project.hosts[0] !== "string") {
      throw new TaskError(".agentic-toolkit/project.json must list exactly one host in hosts");
    }
    return project.hosts[0];
  }
  const local = readSetting(root, "local.json");
  if (!isObject(local) || typeof local.host !== "string") {
    throw new TaskError("no team host: .agentic-toolkit/project.json is missing and local.json names no host");
  }
  return local.host;
}

/**
 * Everything start needs after a passing check, read from the documentation
 * repository: plan, phase, phase worktrees, host and the launch. Throws TaskError
 * naming the next step when something is missing.
 */
export async function prepareStart(cwd, slug, { phase: number } = {}) {
  const root = workingRoot(cwd);
  const main = mainRootOf(root);
  const workspace = await loadWorkspaceModule();
  if (!workspace) throw new TaskError("task start needs .agentic-toolkit/bin/workspace.mjs (workspace location)");
  let context;
  try {
    context = workspace.loadContext(main);
  } catch (error) {
    if (!(error instanceof workspace.WorkspaceError)) throw error;
    throw new TaskError(`task start needs a team workspace: ${error.message}`);
  }
  if (context.self.role !== "documentation" || realOrSelf(root) !== realOrSelf(main)) {
    throw new TaskError(
      "task start opens the code worktrees of a Documentation Repo task; run it from the Documentation Repo's checkout" +
      (context.self.role === "documentation" ? "" : " (this workspace has no documentation repository; open the task worktree directly)"),
    );
  }
  const taskDirectory = taskDirectoryOf(root, slug);
  const read = readStatus(taskDirectory);
  if (read.source !== "file") throw new TaskError(`tasks/${slug}/ has no status.json; create it with: task.mjs status ${slug} --init`);
  if (CLOSED.includes(read.status.state)) throw new TaskError(`task is ${read.status.state}; no implementation session is opened`);
  const planName = latestPlan(taskDirectory);
  if (!planName) throw new TaskError(`tasks/${slug}/ has no plan (NN-plan-<name>.md); write one with /create-plan`);
  const planPath = join(taskDirectory, planName);
  let chosen;
  try {
    chosen = selectPhase(parsePlanPhases(readFileSync(planPath, "utf8")), number);
  } catch (error) {
    if (error instanceof TaskError) throw new TaskError(`tasks/${slug}/${planName}: ${error.message}`);
    throw error;
  }
  const where = `phase ${chosen.number} of tasks/${slug}/${planName}`;
  if (chosen.repositories === null) {
    throw new TaskError(`${where} has no Repositories: line; add it (iterate-plan) so task start knows which worktrees to open`);
  }
  if (!chosen.repositories.length) {
    throw new TaskError(`${where} changes no code repository (Repositories: none); work on it in the documentation repository`);
  }
  const { binding } = read.status;
  const unbound = chosen.repositories.filter((name) => !binding.repositories.includes(name));
  if (unbound.length) {
    throw new TaskError(
      `${where} names ${unbound.join(", ")}, not bound to the task; create the worktree first: ` +
      unbound.map((name) => `node .agentic-toolkit/bin/worktree.mjs ${slug} --repo ${name}`).join("; "),
    );
  }
  const worktrees = chosen.repositories.map((repository) => ({ repository, path: join(context.workspaceRoot, "worktrees", repository, slug) }));
  const missing = worktrees.filter((item) => !entryExists(item.path));
  if (missing.length) throw new TaskError(`worktree missing at ${missing.map((item) => item.path).join(", ")}; run task.mjs check ${slug} --fix`);
  const host = teamHost(main);
  const launch = launchCommand(host, {
    slug, worktrees, docRepo: main, taskDir: taskDirectory, planPath,
    phase: chosen, branch: binding.branch, verification: chosen.verification,
  });
  const shown = (path) => {
    const rest = relative(context.workspaceRoot, path);
    return rest && !rest.startsWith("..") && !isAbsolute(rest) ? rest.split("\\").join("/") : path;
  };
  return { root, main, slug, taskDirectory, planName, phase: chosen, worktrees, branch: binding.branch, host, launch, shown, docName: context.self.name };
}

function describeStart(prepared, out) {
  const { slug, planName, phase, worktrees, branch, launch, shown, docName } = prepared;
  out(`task start: ${slug}\n`);
  out(`  ${MARKS.ok} plan ${planName}, phase ${phase.number} "${phase.title}"   repos: ${worktrees.map((item) => item.repository).join(", ")}\n`);
  out(`  ${MARKS.ok} ${worktrees.length > 1 ? "worktrees" : "worktree"} on branch ${branch}\n`);
  out(`  \u2192 ${launch.label} in the documentation repository ${docName}\n`);
  for (const path of launch.attached) out(`    + attached: ${shown(path)}/\n`);
  for (const note of launch.notes) out(`    ${note}\n`);
}

/**
 * Run the check, then open the implementation session (or print its command).
 * The check's exit 2 stops before anything opens. Without print, the task state moves
 * to implementing (never back) before the host starts.
 * @param {string} cwd
 * @param {string} slug
 * @param {{ phase?: number, print?: boolean, out?: (text: string) => void,
 *   info?: (text: string) => void, spawn?: typeof spawnSync, now?: Date }} [options]
 *   out receives the command with print; info receives the report (stderr with print).
 */
export async function runStart(cwd, slug, {
  phase,
  print = false,
  out = (text) => process.stdout.write(text),
  info = print ? (text) => process.stderr.write(text) : out,
  spawn = spawnSync,
  now = new Date(),
} = {}) {
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  const checked = await runCheck(cwd, slug, { out: info });
  if (checked === CHECK_EXIT.block) {
    info("task start: stopped by the check; nothing was opened\n");
    return CHECK_EXIT.block;
  }
  const prepared = await prepareStart(cwd, slug, { phase });
  describeStart(prepared, info);
  const line = launchLine(prepared.launch);
  if (print) {
    out(`${line}\n`);
    return 0;
  }
  execute({
    command: "status", root: prepared.root, slug, taskDirectory: prepared.taskDirectory,
    init: false, state: "implementing", responsible: undefined, assignees: undefined,
  }, { out: info, now });
  info(`opening: ${line}\n`);
  const { launch } = prepared;
  const result = spawn(launch.command, launch.args, { cwd: launch.cwd, stdio: "inherit" });
  if (result.error) {
    throw new TaskError(`cannot start ${launch.command}: ${result.error.message}; run it yourself: ${line}`);
  }
  return result.status ?? 0;
}

const COMMANDS = ["status", "bind", "check", "start"];

/** Parse the command line; return the planned status, bind, check or start command. */
export function plan(argv, cwd = process.cwd()) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        init: { type: "boolean", default: false },
        state: { type: "string" },
        responsible: { type: "string" },
        assignees: { type: "string" },
        branch: { type: "string" },
        rebind: { type: "boolean", default: false },
        fix: { type: "boolean", default: false },
        phase: { type: "string" },
        print: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new TaskUsageError(error.message);
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  const [command, ...rest] = positionals;
  if (!COMMANDS.includes(command)) throw new TaskUsageError(command ? `unknown command: ${command}` : "a command is required");
  if (command === "start") {
    if (rest.length !== 1) throw new TaskUsageError("start requires exactly one task slug");
    if (values.init || values.rebind || values.fix || [values.state, values.responsible, values.assignees, values.branch].some((value) => value !== undefined)) {
      throw new TaskUsageError("start takes only --phase and --print");
    }
    if (values.phase !== undefined && !/^[1-9]\d*$/.test(values.phase)) throw new TaskUsageError("--phase requires a phase number");
    const [slug] = rest;
    if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
    return { command, cwd, slug, phase: values.phase === undefined ? undefined : Number(values.phase), print: values.print };
  }
  if (values.phase !== undefined || values.print) throw new TaskUsageError("--phase and --print apply only to start");
  if (command === "check") {
    if (rest.length !== 1) throw new TaskUsageError("check requires exactly one task slug");
    if (values.init || values.rebind || [values.state, values.responsible, values.assignees, values.branch].some((value) => value !== undefined)) {
      throw new TaskUsageError("check takes only --fix");
    }
    const [slug] = rest;
    if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
    return { command, cwd, slug, fix: values.fix };
  }
  if (values.fix) throw new TaskUsageError("--fix applies only to check");
  if (command === "bind") {
    if (rest.length < 1 || rest.length > 2) throw new TaskUsageError("bind requires a task slug and, in a documentation workspace, a repository name");
    if (values.init || values.state !== undefined || values.responsible !== undefined || values.assignees !== undefined) {
      throw new TaskUsageError("bind takes only --branch and --rebind");
    }
    if (values.branch !== undefined && (!values.branch || values.branch.startsWith("-"))) {
      throw new TaskUsageError("--branch requires a branch name");
    }
    const [slug, repository = null] = rest;
    if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
    if (repository !== null && !validRepositoryName(repository)) throw new TaskUsageError(`invalid repository name: ${JSON.stringify(repository)}`);
    if (values.rebind && values.branch === undefined) throw new TaskUsageError("--rebind requires --branch with the new branch");
    return { command, bind: prepareBind(workingRoot(cwd), slug, repository, { branch: values.branch, rebind: values.rebind }) };
  }
  if (values.branch !== undefined || values.rebind) throw new TaskUsageError("--branch and --rebind apply only to bind");
  if (rest.length !== 1) throw new TaskUsageError("status requires exactly one task slug");
  const [slug] = rest;
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  if (values.init && values.state !== undefined) throw new TaskUsageError("--init starts at captured and takes no --state");
  if (values.state !== undefined && !STATES.includes(values.state)) {
    throw new TaskUsageError(`unknown state: ${values.state} (choices: ${STATES.join(", ")})`);
  }
  if (values.responsible !== undefined && !validIdentity(values.responsible)) {
    throw new TaskUsageError(`invalid responsible: ${JSON.stringify(values.responsible)}`);
  }
  const assignees = values.assignees === undefined ? undefined : parseAssignees(values.assignees);
  const root = workingRoot(cwd);
  const taskDirectory = taskDirectoryOf(root, slug);
  return {
    command,
    root,
    slug,
    taskDirectory,
    init: values.init,
    state: values.state,
    responsible: values.responsible,
    assignees,
  };
}

/** Run a planned command; return the exit code (a promise for check and start). */
export function execute(planned, { out = (text) => process.stdout.write(text), now = new Date() } = {}) {
  if (planned.command === "check") return runCheck(planned.cwd, planned.slug, { fix: planned.fix, out });
  if (planned.command === "start") return runStart(planned.cwd, planned.slug, { phase: planned.phase, print: planned.print, out, now });
  if (planned.command === "bind") {
    bind(planned.bind, { out, now });
    return bindMirrors(planned.bind, { out, now }) ? 1 : 0;
  }
  const read = readStatus(planned.taskDirectory);
  const changes = planned.init || planned.state !== undefined || planned.responsible !== undefined || planned.assignees !== undefined;
  if (!changes) {
    if (read.source === "none") {
      throw new TaskError(`tasks/${planned.slug}/ has no status.json; create it with: task.mjs status ${planned.slug} --init`);
    }
    describeStatus(planned.slug, read, out);
    return 0;
  }
  if (planned.init && read.source === "file") throw new TaskError(`tasks/${planned.slug}/status.json already exists; nothing changed`);
  if (!planned.init && read.source === "none") {
    throw new TaskError(`tasks/${planned.slug}/ has no status.json; create it with: task.mjs status ${planned.slug} --init`);
  }

  const by = gitUser(planned.root);
  const today = localDate(now);
  // A new task, or a legacy task whose frontmatter state becomes its first entry.
  const status = read.source === "file"
    ? structuredClone(read.status)
    : newStatus(read, by, today, { responsible: planned.responsible, assignees: planned.assignees });

  const notes = [];
  if (read.source === "file") {
    if (planned.responsible !== undefined && planned.responsible !== status.responsible) {
      status.history.push({ state: status.state, on: today, by, change: `responsible ${status.responsible} -> ${planned.responsible}` });
      status.responsible = planned.responsible;
    }
    if (planned.assignees !== undefined && planned.assignees.join(",") !== status.assignees.join(",")) {
      const list = (names) => (names.length ? names.join(", ") : "nobody");
      status.history.push({ state: status.state, on: today, by, change: `assignees ${list(status.assignees)} -> ${list(planned.assignees)}` });
      status.assignees = planned.assignees;
    }
  }
  if (planned.state !== undefined) {
    const outcome = transition(status.state, planned.state);
    if (outcome === "set") {
      status.history.push({ state: planned.state, on: today, by });
      status.state = planned.state;
    } else if (outcome === "kept") {
      notes.push(`state stays ${status.state}: a task never moves back to ${planned.state}`);
    } else {
      notes.push(`state is already ${status.state}`);
    }
  }

  // Every change appends a history entry, so an unchanged history means nothing to write.
  const created = read.source !== "file";
  for (const note of notes) out(`${note}\n`);
  if (!created && status.history.length === read.status.history.length) {
    out(`unchanged: tasks/${planned.slug}/status.json\n`);
    return 0;
  }
  status.updated = today;
  writeStatus(planned.taskDirectory, planned.slug, status);
  out(`${created ? "created" : "updated"}: tasks/${planned.slug}/status.json\n`);
  describeStatus(planned.slug, { source: "file", status }, out);
  return 0;
}

export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  try {
    const planned = plan(argv, cwd);
    if (planned.help) {
      process.stdout.write(USAGE);
      return 0;
    }
    return await execute(planned);
  } catch (error) {
    if (error instanceof TaskError) {
      process.stderr.write(`${error instanceof TaskUsageError ? USAGE : ""}task: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invoked && realpathSync(fileURLToPath(import.meta.url)) === invoked) {
  process.exitCode = await main();
}
