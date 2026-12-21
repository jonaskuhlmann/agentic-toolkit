#!/usr/bin/env node
// Create a ready Git worktree for a task, installed by agentic-toolkit setup as
// .agentic-toolkit/bin/worktree.mjs. Self-contained: Node standard library only.
//
// usage: node .agentic-toolkit/bin/worktree.mjs <slug> [--repo <name>] [--from <ref>] [--dry-run] [--no-sync]
//        node .agentic-toolkit/bin/worktree.mjs --list-stale
//
// Reads the personal location from .agentic-toolkit/local.json, the team host and the
// task branch prefix from .agentic-toolkit/project.json (host else local.json, as in
// 1.1.0) and the shared, user-confirmed bootstrap steps from .agentic-toolkit/worktree.json.
// The task branch is branch_prefix plus the slug. Never deletes or overwrites: an
// existing path stops the run, configured files are copied only when missing, and an
// existing task directory is left untouched. For the workspace location it first syncs
// the workspace repositories with the sibling workspace.mjs (a failure creates nothing)
// and pins the reference commits in tasks/<slug>/refs.lock.
//
// In a workspace with a documentation repository, that repository stays on its listed
// branch and gets no task worktree: --repo <name> names an own (code) repository, whose
// worktree lies at worktrees/<name>/<slug>/ and is prepared with the steps in
// .agentic-toolkit/worktree-repos/<name>.json. The code worktree gets no tasks/; the
// task artifacts, refs.lock and the binding (written with the sibling task.mjs) stay
// in the documentation repository's tasks/<slug>/. A task's repositories share one
// branch: an existing binding.branch is used for every further repository.
//
// Without a documentation repository (single repository), the new worktree gets
// tasks/<slug>/ as before. When its status.json exists there (committed on the starting
// ref), the script records binding.branch with the sibling task.mjs (repositories stay
// empty), so task.mjs check can verify this worktree; without status.json it only hints.
// The main checkout's own copy of status.json, when present, gets the same binding,
// so the check also blocks from there.
import { spawnSync } from "node:child_process";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const USAGE = "usage: worktree.mjs <slug> [--repo <name>] [--from <ref>] [--dry-run] [--no-sync] | --list-stale\n";
const BOOTSTRAP_PATH = ".agentic-toolkit/worktree.json";
/** Bootstrap steps of an own (code) repository, kept in the documentation repository. */
export const repoBootstrapPath = (name) => `.agentic-toolkit/worktree-repos/${name}.json`;
const LOCATIONS = ["repo", "home", "custom", "workspace"];
// Host directory of in-repository worktrees; matches profiles/<host>/profile.json worktrees_dir.
export const HOST_DIRS = { "claude-code": ".claude", "copilot-vscode": ".github", "codex-cli": ".codex" };
// Task slug: lowercase kebab-case, optionally led by a Jira issue key (KEY-111-order-export).
const SLUG = /^(?:[A-Z][A-Z0-9]*-[1-9][0-9]*-)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

class WorktreeError extends Error {}

/** An invalid command line; the only error that is printed with the usage line. */
class WorktreeUsageError extends WorktreeError {}

function git(cwd, ...args) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new WorktreeError(`cannot run git: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function gitOrFail(cwd, ...args) {
  const result = git(cwd, ...args);
  if (result.status !== 0) throw new WorktreeError(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

function entryExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new WorktreeError(`cannot read ${label}: ${error.message}`);
  }
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validRelative(value) {
  return (
    typeof value === "string" && value.length > 0 && !value.includes("\\") && !value.startsWith("/") &&
    !/^[A-Za-z]:/.test(value) && !value.split("/").some((part) => ["", ".", "..", ".git"].includes(part))
  );
}

/** Main working-tree root, also when invoked from a linked worktree. */
function mainRoot(cwd) {
  const top = git(cwd, "rev-parse", "--show-toplevel");
  if (top.status !== 0) throw new WorktreeError(`not inside a Git working tree: ${cwd}`);
  const common = gitOrFail(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (basename(common) !== ".git") throw new WorktreeError(`unsupported repository layout (bare or separate Git dir): ${common}`);
  return realpathSync(dirname(common));
}

function loadLocation(root) {
  const path = join(root, ".agentic-toolkit", "local.json");
  if (!existsSync(path)) {
    throw new WorktreeError("no worktree location configured; rerun agentic-toolkit setup without --no-worktree");
  }
  const local = readJson(path, ".agentic-toolkit/local.json");
  if (!isObject(local) || !LOCATIONS.includes(local.worktree_location)) {
    throw new WorktreeError("no valid worktree_location in .agentic-toolkit/local.json; rerun agentic-toolkit setup without --no-worktree");
  }
  return local;
}

function loadBootstrap(root, relativePath = BOOTSTRAP_PATH) {
  const path = join(root, ...relativePath.split("/"));
  if (!existsSync(path)) return { copy: [], commands: [] };
  const config = readJson(path, relativePath);
  const keys = isObject(config) ? Object.keys(config).sort().join(",") : "";
  if (
    keys !== "commands,copy" || !Array.isArray(config.copy) || !config.copy.every(validRelative) ||
    !Array.isArray(config.commands) || !config.commands.every((command) => typeof command === "string" && command.trim() && !/[\r\n]/.test(command))
  ) {
    throw new WorktreeError(`${relativePath} must hold only copy (relative paths) and commands (strings)`);
  }
  return { copy: config.copy, commands: config.commands.map((command) => command.trim()) };
}

/** The sibling workspace script, required only for the workspace location. */
async function loadWorkspaceModule() {
  const url = new URL("./workspace.mjs", import.meta.url);
  if (!existsSync(fileURLToPath(url))) {
    throw new WorktreeError("workspace location requires .agentic-toolkit/bin/workspace.mjs; rerun agentic-toolkit setup");
  }
  return import(url.href);
}

/** Workspace context (repositories, this checkout's entry), or null for other locations. */
async function workspaceContext(root, local) {
  if (local.worktree_location !== "workspace") return null;
  const workspace = await loadWorkspaceModule();
  try {
    return { module: workspace, context: workspace.loadContext(root, local) };
  } catch (error) {
    if (error instanceof workspace.WorkspaceError) throw new WorktreeError(error.message);
    throw error;
  }
}

/** The team settings of .agentic-toolkit/project.json, or null when the file does not exist. */
function loadProject(root) {
  const path = join(root, ".agentic-toolkit", "project.json");
  return existsSync(path) ? readJson(path, ".agentic-toolkit/project.json") : null;
}

/**
 * The host: the team host from .agentic-toolkit/project.json when it exists, else the
 * personal host in local.json (1.1.0 installations). Returns the host and its source.
 */
function loadHost(root, local) {
  const project = loadProject(root);
  if (project === null) return { host: local.host, source: ".agentic-toolkit/local.json" };
  if (!isObject(project) || !Array.isArray(project.hosts) || project.hosts.length !== 1 || typeof project.hosts[0] !== "string") {
    throw new WorktreeError(".agentic-toolkit/project.json must list exactly one host in hosts");
  }
  return { host: project.hosts[0], source: ".agentic-toolkit/project.json" };
}

/** The task branch prefix: branch_prefix of .agentic-toolkit/project.json, else empty. */
function branchPrefix(root) {
  const project = loadProject(root);
  if (project === null) return "";
  if (!isObject(project) || typeof project.branch_prefix !== "string") {
    throw new WorktreeError(".agentic-toolkit/project.json must hold branch_prefix as a string");
  }
  return project.branch_prefix;
}

/** The sibling task script, which writes the task binding. */
async function loadTaskModule() {
  const url = new URL("./task.mjs", import.meta.url);
  if (!existsSync(fileURLToPath(url))) {
    throw new WorktreeError("binding a code worktree requires .agentic-toolkit/bin/task.mjs; rerun agentic-toolkit setup");
  }
  return import(url.href);
}

/** Run a task script function, mapping its errors to WorktreeError. */
function taskCall(module, action) {
  try {
    return action();
  } catch (error) {
    if (error instanceof module.TaskError) throw new WorktreeError(error.message);
    throw error;
  }
}

/**
 * The own (code) repository that --repo names, with its main checkout: only in a
 * workspace whose Primary Repository is the documentation repository.
 */
function codeRepository(workspace, name) {
  if (!workspace) throw new WorktreeError("--repo requires the workspace location (worktree_location workspace in .agentic-toolkit/local.json)");
  const { context } = workspace;
  if (context.self.role !== "documentation") {
    throw new WorktreeError(`--repo applies to a workspace with a documentation repository; ${context.self.name} is an own repository, run worktree.mjs <slug> without --repo`);
  }
  const entry = context.repositories.find((item) => item.name === name);
  const own = context.repositories.filter((item) => item.role === "own").map((item) => item.name);
  const choices = `own repositories: ${own.length ? own.join(", ") : "none listed"}`;
  if (!entry) throw new WorktreeError(`--repo ${name}: not listed in .agentic-toolkit/workspace.json (${choices})`);
  if (entry.role === "documentation") {
    throw new WorktreeError(`--repo ${name}: the documentation repository works on ${entry.branch} and gets no task worktree (${choices})`);
  }
  if (entry.role !== "own") throw new WorktreeError(`--repo ${name}: a ${entry.role} repository gets no task worktree (${choices})`);
  const top = entryExists(entry.path) ? git(entry.path, "rev-parse", "--show-toplevel") : null;
  if (!top || top.status !== 0 || realpathSync(top.stdout) !== realpathSync(entry.path)) {
    throw new WorktreeError(`--repo ${name}: no clone at ${entry.path}; run node .agentic-toolkit/bin/workspace.mjs sync`);
  }
  return { name, root: realpathSync(entry.path) };
}

/** Directory receiving <slug> worktrees; mirrors resolveLocation in lib/worktree-config.mjs. */
function locationDir(root, local, workspace = null, code = null) {
  if (local.worktree_location === "workspace") {
    return join(workspace.context.workspaceRoot, "worktrees", code ?? workspace.context.self.name);
  }
  const repository = basename(root);
  if (local.worktree_location === "repo") {
    const { host, source } = loadHost(root, local);
    const hostDir = HOST_DIRS[host];
    if (!hostDir) throw new WorktreeError(`unknown host in ${source}: ${host}`);
    return join(root, hostDir, "worktrees");
  }
  if (local.worktree_location === "home") return join(homedir(), ".agentic-toolkit", "workspaces", repository);
  if (typeof local.worktree_base !== "string" || !local.worktree_base) {
    throw new WorktreeError("custom worktree location requires worktree_base in .agentic-toolkit/local.json");
  }
  return join(local.worktree_base, repository);
}

function within(child, parent) {
  const rest = relative(parent, child);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
}

function resolveStart(root, ref) {
  const resolved = git(root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
  if (resolved.status !== 0) throw new WorktreeError(`starting ref does not resolve to a commit: ${ref}`);
  return resolved.stdout;
}

export async function plan(argv, cwd = process.cwd()) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        from: { type: "string" },
        repo: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        "no-sync": { type: "boolean", default: false },
        "list-stale": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new WorktreeUsageError(error.message);
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  if (values["list-stale"]) {
    if (positionals.length || values.from !== undefined || values.repo !== undefined || values["dry-run"] || values["no-sync"]) {
      throw new WorktreeUsageError("--list-stale takes no slug and no other option");
    }
    const root = mainRoot(cwd);
    const local = existsSync(join(root, ".agentic-toolkit", "local.json")) ? loadLocation(root) : null;
    const workspace = local ? await workspaceContext(root, local) : null;
    return { listStale: true, root, defaultBranch: defaultBranch(root, workspace) };
  }
  if (positionals.length !== 1) throw new WorktreeUsageError("exactly one task slug is required");
  const [slug] = positionals;
  if (!SLUG.test(slug)) throw new WorktreeUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  if (values.from !== undefined && (!values.from || values.from.startsWith("-"))) {
    throw new WorktreeUsageError("--from requires a ref");
  }
  if (values.repo !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(values.repo)) {
    throw new WorktreeUsageError("--repo requires a repository name listed in .agentic-toolkit/workspace.json");
  }

  const mainCheckout = mainRoot(cwd);
  const local = loadLocation(mainCheckout);
  const workspace = await workspaceContext(mainCheckout, local);
  const code = values.repo === undefined ? null : codeRepository(workspace, values.repo);
  if (!code && workspace?.context.self.role === "documentation") {
    const { self, repositories } = workspace.context;
    const own = repositories.filter((item) => item.role === "own").map((item) => item.name);
    throw new WorktreeError(
      `${self.name} is the documentation repository and works on ${self.branch}; ` +
      `pass --repo <name> for a code repository (own repositories: ${own.length ? own.join(", ") : "none listed"})`,
    );
  }
  const bootstrap = code ? loadBootstrap(mainCheckout, repoBootstrapPath(code.name)) : loadBootstrap(mainCheckout);
  // In a documentation workspace the binding decides the branch: the task's bound
  // branch, else branch_prefix plus the slug. The check runs before anything changes.
  let task = null;
  let branch;
  if (code) {
    const module = await loadTaskModule();
    const prepared = taskCall(module, () => module.prepareBind(mainCheckout, slug, code.name));
    task = { module, prepared };
    branch = prepared.branch;
  } else {
    branch = `${branchPrefix(mainCheckout)}${slug}`;
  }
  const root = code ? code.root : mainCheckout;
  if (branch.startsWith("-") || git(root, "check-ref-format", "--branch", branch).status !== 0) throw new WorktreeError(`invalid branch name: ${branch}`);

  const path = join(locationDir(mainCheckout, local, workspace, code?.name), slug);
  const inside = within(path, root);
  if (inside && local.worktree_location !== "repo") {
    throw new WorktreeError(`worktree path must be outside the repository for location ${local.worktree_location}: ${path}`);
  }
  if (inside && git(root, "check-ignore", "-q", "--", relative(root, path).split("\\").join("/")).status !== 0) {
    throw new WorktreeError(`worktree directory is not Git-ignored: ${path}; rerun setup to install its .gitignore`);
  }
  // A code repository's worktree inside the documentation checkout (root layout) must be
  // ignored there, or it shows up as untracked; this holds with --no-sync too.
  if (code && within(path, mainCheckout) &&
      git(mainCheckout, "check-ignore", "-q", "--", relative(mainCheckout, path).split("\\").join("/")).status !== 0) {
    throw new WorktreeError(`worktree directory is not Git-ignored in ${mainCheckout}: ${path}; rerun setup to install its .gitignore`);
  }
  if (entryExists(path)) throw new WorktreeError(`worktree path already exists; nothing changed: ${path}`);

  const branchExists = git(root, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`).status === 0;
  let startCommit = null;
  if (branchExists) {
    if (values.from !== undefined) {
      throw new WorktreeError(`branch ${branch} already exists; omit --from to reuse it`);
    }
  } else {
    startCommit = resolveStart(root, values.from ?? "HEAD");
  }
  // Single repository: the binding is written when the starting ref already holds the task's status.json.
  let singleBinding = null;
  if (!code) {
    const ref = branchExists ? `refs/heads/${branch}` : startCommit;
    const taskUrl = new URL("./task.mjs", import.meta.url);
    singleBinding = {
      recorded: git(root, "cat-file", "-e", `${ref}:tasks/${slug}/status.json`).status === 0,
      module: existsSync(fileURLToPath(taskUrl)) ? await import(taskUrl.href) : null,
    };
  }
  return {
    root,
    singleBinding,
    documentationRoot: code ? mainCheckout : null,
    repository: code?.name ?? null,
    task,
    slug,
    branch,
    path,
    location: local.worktree_location,
    branchExists,
    from: values.from ?? "HEAD",
    startCommit,
    copy: bootstrap.copy,
    commands: bootstrap.commands,
    dryRun: values["dry-run"],
    workspace: workspace && !values["no-sync"] ? workspace : null,
    noSync: values["no-sync"],
  };
}

/**
 * Default branch for --list-stale: the listed branch of this checkout in a workspace,
 * else origin/HEAD, else main or master, else the main checkout's current branch.
 */
function defaultBranch(root, workspace) {
  if (workspace) return workspace.context.self.branch;
  const remoteHead = git(root, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
  if (remoteHead.status === 0 && remoteHead.stdout.startsWith("origin/")) return remoteHead.stdout.slice("origin/".length);
  for (const name of ["main", "master"]) {
    if (git(root, "show-ref", "--verify", "--quiet", `refs/heads/${name}`).status === 0) return name;
  }
  return gitOrFail(root, "branch", "--show-current");
}

/** Print linked worktrees whose branch is merged into the default branch; deletes nothing. */
export function listStale(planned, { out = (text) => process.stdout.write(text) } = {}) {
  const base = planned.defaultBranch;
  const baseCommit = git(planned.root, "rev-parse", "--verify", "--quiet", `refs/heads/${base}^{commit}`);
  if (baseCommit.status !== 0) throw new WorktreeError(`default branch does not exist locally: ${base}`);
  const merged = new Set(gitOrFail(planned.root, "branch", "--merged", base, "--format=%(refname:short)").split("\n").filter(Boolean));
  const worktrees = gitOrFail(planned.root, "worktree", "list", "--porcelain").split("\n\n").map((block) => {
    const lines = block.split("\n");
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    const branch = lines.find((line) => line.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
    return { path, branch };
  });
  let count = 0;
  for (const { path, branch } of worktrees) {
    if (!path || !branch || branch === base || !merged.has(branch)) continue;
    if (entryExists(path) && realpathSync(path) === planned.root) continue;
    count += 1;
    const notes = [`branch ${branch} merged into ${base}`];
    if (git(planned.root, "rev-parse", `refs/heads/${branch}`).stdout === baseCommit.stdout) {
      notes.push(`no commits beyond ${base}: fast-forward merged, or a task that has not started`);
    }
    if (entryExists(path) && git(path, "status", "--porcelain").stdout) notes.push("has uncommitted changes");
    out(`git worktree remove ${JSON.stringify(path)}   # ${notes.join("; ")}\n`);
  }
  out(count
    ? `${count} stale worktree(s) listed; nothing was removed. Review each before running its command.\n`
    : `No stale worktrees: no linked worktree branch is merged into ${base}.\n`);
  return 0;
}

function describe(planned, out) {
  out(`repository: ${planned.root}\n`);
  if (planned.documentationRoot) out(`documentation repository: ${planned.documentationRoot} (stays on its branch)\n`);
  out(`location: ${planned.location}\n`);
  out(`worktree: ${planned.path}\n`);
  out(
    planned.branchExists
      ? `branch: reuse existing ${planned.branch} (git worktree add ${planned.path} ${planned.branch})\n`
      : `branch: create ${planned.branch} from ${planned.from} (${planned.startCommit})\n`,
  );
  if (planned.task) {
    out(`task directory: none in the code worktree; task artifacts stay in the documentation repository's tasks/${planned.slug}/\n`);
    out(`binding: tasks/${planned.slug}/status.json binds ${planned.repository} on branch ${planned.branch}\n`);
  } else {
    out(`task directory: tasks/${planned.slug}/ (created when missing)\n`);
    if (planned.singleBinding?.recorded) {
      out(`binding: tasks/${planned.slug}/status.json gets binding.branch ${planned.branch} in the new worktree and, when present, in the main checkout\n`);
    } else if (planned.singleBinding) {
      out(`binding: not recorded, tasks/${planned.slug}/status.json is not on ${planned.from}; create it with: node .agentic-toolkit/bin/task.mjs status ${planned.slug} --init\n`);
    }
  }
  for (const relative of planned.copy) out(`copy when missing: ${relative}\n`);
  for (const command of planned.commands) out(`run in worktree: ${command}\n`);
  if (planned.workspace) {
    const where = planned.task ? "the documentation repository's " : "";
    out(`before creation: sync workspace ${planned.workspace.context.workspaceRoot} (clone missing, fast-forward existing)\n`);
    out(`after creation: pin reference commits in ${where}tasks/${planned.slug}/refs.lock (kept when present)\n`);
  } else if (planned.location === "workspace") {
    out("workspace sync and refs.lock: skipped (--no-sync)\n");
  }
}

/** Copy configured files that are missing in the worktree; never overwrite. */
function copyFiles(planned, out) {
  const failures = [];
  for (const relative of planned.copy) {
    const source = join(planned.root, ...relative.split("/"));
    const destination = join(planned.path, ...relative.split("/"));
    if (!entryExists(source) || !lstatSync(source).isFile()) {
      out(`skipped copy (no regular file in repository): ${relative}\n`);
      continue;
    }
    if (entryExists(destination)) {
      out(`skipped copy (exists in worktree): ${relative}\n`);
      continue;
    }
    try {
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(source, destination, constants.COPYFILE_EXCL);
      out(`copied: ${relative}\n`);
    } catch (error) {
      failures.push(relative);
      out(`failed copy: ${relative}: ${error.message}\n`);
    }
  }
  return failures;
}

/** Run a workspace script function, mapping its errors to WorktreeError. */
function workspaceCall(planned, action) {
  try {
    return action(planned.workspace.module, planned.workspace.context);
  } catch (error) {
    if (error instanceof planned.workspace.module.WorkspaceError) throw new WorktreeError(error.message);
    throw error;
  }
}

/**
 * Record binding.branch (no repository) in the new worktree's tasks/<slug>/status.json.
 * Returns false when the binding could not be recorded although it should have been
 * (the worktree stays); a missing status.json only prints the next step.
 */
function recordSingleBinding(planned, top, taskDirectory, out) {
  const init = `node .agentic-toolkit/bin/task.mjs status ${planned.slug} --init`;
  const bindCommand = `node .agentic-toolkit/bin/task.mjs bind ${planned.slug} --branch ${planned.branch}`;
  if (!existsSync(join(taskDirectory, "status.json"))) {
    out(`binding not recorded: tasks/${planned.slug}/status.json does not exist in the new worktree; create it with: ${init}, then: ${bindCommand}\n`);
    return true;
  }
  const module = planned.singleBinding?.module;
  if (!module) {
    out(`binding not recorded: .agentic-toolkit/bin/task.mjs is not installed; rerun agentic-toolkit setup\nWorktree created; record the binding with: ${bindCommand}\n`);
    return false;
  }
  try {
    const prepared = taskCall(module, () => module.prepareBind(top, planned.slug, null, { branch: planned.branch }));
    taskCall(module, () => module.bind(prepared, { out }));
    if (module.bindMirrors && taskCall(module, () => module.bindMirrors(prepared, { out }))) return false;
  } catch (error) {
    if (!(error instanceof WorktreeError)) throw error;
    out(`binding not recorded: ${error.message}\nWorktree created; record the binding with: ${bindCommand}\n`);
    return false;
  }
  return true;
}

export function execute(planned, { out = (text) => process.stdout.write(text), stdio = "inherit" } = {}) {
  describe(planned, out);
  if (planned.dryRun) {
    out("Dry run; nothing changed.\n");
    return 0;
  }
  if (planned.workspace) {
    const failures = workspaceCall(planned, (workspace, context) => workspace.sync(context, { out }));
    if (failures) {
      out("Workspace sync failed; no branch or worktree was created. Resolve the listed repositories and rerun, or pass --no-sync.\n");
      return 1;
    }
    // The sync may have fast-forwarded the starting branch; start from its new commit.
    if (!planned.branchExists) planned = { ...planned, startCommit: resolveStart(planned.root, planned.from) };
  }
  let prepared = null;
  if (planned.task) {
    // The sync may have brought a teammate's binding: check again before creating.
    const { module } = planned.task;
    prepared = taskCall(module, () => module.prepareBind(planned.documentationRoot, planned.slug, planned.repository, { branch: planned.branch }));
  }
  if (entryExists(planned.path)) throw new WorktreeError(`worktree path already exists; nothing changed: ${planned.path}`);
  mkdirSync(dirname(planned.path), { recursive: true });
  if (planned.branchExists) {
    gitOrFail(planned.root, "worktree", "add", planned.path, planned.branch);
  } else {
    gitOrFail(planned.root, "worktree", "add", "-b", planned.branch, planned.path, planned.startCommit);
  }
  const top = realpathSync(gitOrFail(planned.path, "rev-parse", "--show-toplevel"));
  const branch = gitOrFail(planned.path, "branch", "--show-current");
  if (top !== realpathSync(planned.path) || branch !== planned.branch) {
    throw new WorktreeError(`created worktree verification failed: root=${top}, branch=${branch}`);
  }
  out(`created worktree: ${top} on branch ${branch}\n`);

  let taskDirectory;
  if (planned.task) {
    // Task artifacts stay in the documentation repository; the code worktree gets no tasks/.
    taskDirectory = join(planned.documentationRoot, "tasks", planned.slug);
    try {
      taskCall(planned.task.module, () => planned.task.module.bind(prepared, { out }));
    } catch (error) {
      if (!(error instanceof WorktreeError)) throw error;
      out(`binding not recorded: ${error.message}\nWorktree created; record the binding with: ` +
        `node .agentic-toolkit/bin/task.mjs bind ${planned.slug} ${planned.repository} --branch ${planned.branch}\n`);
      return 1;
    }
  } else {
    taskDirectory = join(top, "tasks", planned.slug);
    if (entryExists(taskDirectory)) {
      out(`task directory exists, unchanged: tasks/${planned.slug}/\n`);
    } else {
      mkdirSync(taskDirectory, { recursive: true });
      out(`created task directory: tasks/${planned.slug}/\n`);
    }
    if (!recordSingleBinding(planned, top, taskDirectory, out)) return 1;
  }
  if (planned.workspace) {
    try {
      workspaceCall(planned, (workspace, context) => workspace.lock(context, taskDirectory, { out }));
    } catch (error) {
      if (!(error instanceof WorktreeError)) throw error;
      out(`refs.lock not written: ${error.message}\nWorktree created; pin the references with: node .agentic-toolkit/bin/workspace.mjs lock tasks/${planned.slug}\n`);
      return 1;
    }
  }

  const failedCopies = copyFiles({ ...planned, path: top }, out);
  for (const command of planned.commands) {
    out(`running in worktree: ${command}\n`);
    const result = spawnSync(command, { cwd: top, shell: true, stdio });
    if (result.error || result.status !== 0) {
      out(`command failed (${result.error ? result.error.message : `exit ${result.status}`}): ${command}\n`);
      out("Worktree created; remaining commands were not run.\n");
      return 1;
    }
  }
  if (failedCopies.length) {
    out("Worktree created; some configured files were not copied.\n");
    return 1;
  }
  out(`Worktree ready: ${top}\n`);
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const planned = await plan(argv);
    if (planned.help) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (planned.listStale) return listStale(planned);
    return execute(planned);
  } catch (error) {
    if (error instanceof WorktreeError) {
      process.stderr.write(`${error instanceof WorktreeUsageError ? USAGE : ""}worktree: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invoked && realpathSync(fileURLToPath(import.meta.url)) === invoked) {
  process.exitCode = await main();
}
