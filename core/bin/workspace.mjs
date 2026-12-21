#!/usr/bin/env node
// Keep a team workspace in sync, installed by agentic-toolkit setup as
// .agentic-toolkit/bin/workspace.mjs. Self-contained: Node standard library only.
//
// usage: node .agentic-toolkit/bin/workspace.mjs sync [--lock | --locked] | lock <task-dir> | status
//
// The repositories are listed in the shared, committed .agentic-toolkit/workspace.json;
// being listed there is the authorization to clone. The personal workspace root is
// workspace_root in .agentic-toolkit/local.json. Layout below the workspace root:
//   INDEX.md                        generated map (name set by index_file), rewritten by every sync
// (Root layout: when the workspace root is the documentation repository's own checkout,
// the folders below lie inside it and must be Git-ignored; sync checks that first.)
//   repos/<repository>/             documentation and own repositories (main checkouts)
//   refs/<repository>/              reference repositories (read-only for agents)
//   worktrees/<repository>/<slug>/  one worktree per task
// Clone and fetch use the person's own Git credentials. The script never pushes,
// deletes, resets or rewrites history: existing clones are only fast-forwarded.
//
// sync --lock records the commit of every other listed repository in the shared
// .agentic-toolkit/workspace.lock.json; sync --locked fast-forwards each clone up to its
// recorded commit (never past it, never back) and starts missing clones there.
import { spawnSync } from "node:child_process";
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, writeSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "usage: workspace.mjs sync [--lock | --locked] | lock <task-dir> | status\n";
export const ROLES = ["documentation", "own", "reference"];
export const ROLE_DIRS = { documentation: "repos", own: "repos", reference: "refs" };
/** Roles of a Primary Repository (the checkout carrying the toolkit files). */
export const PRIMARY_ROLES = ["documentation", "own"];
export const WORKSPACE_FOLDERS = ["repos", "refs", "worktrees"];
export const LOCK_NAME = "refs.lock";
export const WORKSPACE_LOCK_PATH = ".agentic-toolkit/workspace.lock.json";
export const WORKSPACE_LOCK_SCHEMA_VERSION = 1;
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export class WorkspaceError extends Error {}

/** An invalid command line; the only error that is printed with the usage line. */
class WorkspaceUsageError extends WorkspaceError {}

function git(cwd, ...args) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw new WorkspaceError(`cannot run git: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function entryExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const toPosix = (path) => path.split(sep).join("/");

/**
 * True for a repository location git can clone without a working-directory context:
 * a URL with scheme (https://, ssh://, file://), scp-like `host:path`, or an absolute
 * local path. Relative local paths are rejected because they depend on the caller's cwd.
 */
export function validUrl(value) {
  if (typeof value !== "string" || !value || value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (value.startsWith("-")) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/./.test(value)) return true;
  if (isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)) return true;
  return /^[^/\\:]{2,}:./.test(value);
}

/** Basic branch-name check; git check-ref-format --branch runs again before use. */
export function validBranch(value) {
  return (
    typeof value === "string" && value.length > 0 && !value.startsWith("-") && !value.startsWith("/") &&
    !value.endsWith("/") && !value.endsWith(".") && !value.endsWith(".lock") && !value.includes("..") &&
    !value.includes("@{") && !/[\u0000- \u007f~^:?*[\\]/.test(value)
  );
}

export function validName(value) {
  return typeof value === "string" && value.length <= 100 && NAME.test(value) && value !== "." && value !== "..";
}

export const DEFAULT_INDEX_FILE = "INDEX.md";

/**
 * A valid name for the generated workspace map: a plain file name ending in .md, no
 * path separator, and not index.md or README.md (any case), which belong to the repositories.
 */
export function validIndexFile(name) {
  return typeof name === "string" && /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.md$/i.test(name) &&
    !["index.md", "readme.md"].includes(name.toLowerCase());
}

/** Why a name is no valid index_file; the default name gets a hint that the field can be omitted. */
export function indexFileProblem(name) {
  const rule = "must be a plain file name of letters, digits, '.', '_' or '-' that ends in .md, does not start with '.', and is not index.md or README.md (any case)";
  if (name === DEFAULT_INDEX_FILE) return `${rule}; ${DEFAULT_INDEX_FILE} is already the default, omit the field`;
  return rule;
}

/** Validate a workspace configuration object; return a normalized copy. */
export function validateWorkspace(value) {
  const keys = isObject(value) ? Object.keys(value).join(",") : "";
  if (!isObject(value) || (keys !== "repositories" && keys !== "index_file,repositories" && keys !== "repositories,index_file") ||
    !Array.isArray(value.repositories)) {
    throw new WorkspaceError("workspace configuration requires the field repositories (a list) and allows the optional field index_file");
  }
  if ("index_file" in value && !validIndexFile(value.index_file)) {
    throw new WorkspaceError(
      `index_file ${indexFileProblem(value.index_file)}: ${JSON.stringify(value.index_file)}`,
    );
  }
  const seen = new Set();
  let documentation = null;
  const repositories = value.repositories.map((entry, index) => {
    const label = `workspace repository ${index + 1}`;
    if (!isObject(entry) || Object.keys(entry).sort().join(",") !== "branch,name,role,url") {
      throw new WorkspaceError(`${label} requires exactly the fields name, url, branch and role`);
    }
    if (!validName(entry.name)) {
      throw new WorkspaceError(`${label}: name must use letters, digits, '.', '_' or '-' and start with a letter or digit`);
    }
    if (seen.has(entry.name.toLowerCase())) throw new WorkspaceError(`duplicate workspace repository name: ${entry.name}`);
    seen.add(entry.name.toLowerCase());
    if (!validUrl(entry.url)) {
      throw new WorkspaceError(`${entry.name}: url must be a remote URL, file:// URL or absolute local path (not ${JSON.stringify(entry.url)})`);
    }
    if (!validBranch(entry.branch)) throw new WorkspaceError(`${entry.name}: invalid branch name: ${JSON.stringify(entry.branch)}`);
    if (!ROLES.includes(entry.role)) throw new WorkspaceError(`${entry.name}: role must be documentation, own or reference`);
    if (entry.role === "documentation") {
      if (documentation) throw new WorkspaceError(`at most one documentation repository may be listed (${documentation}, ${entry.name})`);
      documentation = entry.name;
    }
    return { name: entry.name, url: entry.url, branch: entry.branch, role: entry.role };
  });
  return "index_file" in value ? { index_file: value.index_file, repositories } : { repositories };
}

// ---------------------------------------------------------------------------
// Settings files (documentation-repo-team-setup-config, Phase 3). The installer's
// registry (lib/settings.mjs) reuses these rows and swaps in its full validators;
// the shape checks here stay self-contained so the installed script can report
// broken settings without the toolkit package.

/**
 * Validate a parsed workspace.lock.json: schema version, lock time, and per repository
 * its branch and full commit id. Throws WorkspaceError on the first problem.
 */
export function validateWorkspaceLock(value) {
  const keys = ["schema_version", "locked_at", "repositories"];
  if (!isObject(value) || Object.keys(value).length !== keys.length || !keys.every((key) => key in value)) {
    throw new WorkspaceError("workspace.lock.json must hold exactly schema_version, locked_at and repositories");
  }
  if (value.schema_version !== WORKSPACE_LOCK_SCHEMA_VERSION) {
    throw new WorkspaceError(`workspace.lock.json schema_version must be ${WORKSPACE_LOCK_SCHEMA_VERSION}`);
  }
  if (typeof value.locked_at !== "string" || !value.locked_at) throw new WorkspaceError("workspace.lock.json locked_at must be a time");
  if (!isObject(value.repositories)) throw new WorkspaceError("workspace.lock.json repositories must map names to branch and commit");
  for (const [name, pin] of Object.entries(value.repositories)) {
    if (!validName(name)) throw new WorkspaceError(`workspace.lock.json: invalid repository name: ${name}`);
    if (!isObject(pin) || Object.keys(pin).length !== 2 || !validBranch(pin.branch) || typeof pin.commit !== "string" || !COMMIT.test(pin.commit)) {
      throw new WorkspaceError(`workspace.lock.json: ${name} needs exactly a branch and a full commit id`);
    }
  }
  return value;
}

export const STATE_DIR = ".agentic-toolkit";
export const TEST_MANAGEMENT_PATH = `${STATE_DIR}/test-management.json`;
export const TEST_MANAGEMENT_SCHEMA_VERSION = 1;
const TEST_MANAGEMENT_KEYS = [
  "schema_version", "system", "deployment", "jira_project", "issue_types", "link_types",
  "required_fields", "step_statuses", "confirmed_by", "confirmed_on",
];
const TEST_MANAGEMENT_GROUPS = {
  issue_types: ["test_case", "bug"],
  link_types: ["tests", "bug_of_execution"],
  step_statuses: ["passed", "failed", "blocked"],
};
const DEPLOYMENTS = ["cloud", "data-center"];

const sameKeys = (value, keys) => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
};
const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;

/**
 * Validate the team's test-management config against the documented contract of
 * create-test-plan (references/test-management/contract.md): exactly the documented
 * keys, schema_version 1, a known deployment, the documented sub-keys with a name
 * or null each, and a confirmation by a team member on a YYYY-MM-DD date.
 */
export function validateTestManagement(value) {
  const label = "test-management config";
  if (!isObject(value) || !sameKeys(value, TEST_MANAGEMENT_KEYS)) {
    throw new WorkspaceError(`${label} requires exactly the fields ${TEST_MANAGEMENT_KEYS.join(", ")}`);
  }
  if (value.schema_version !== TEST_MANAGEMENT_SCHEMA_VERSION) {
    throw new WorkspaceError(`${label} schema_version must be ${TEST_MANAGEMENT_SCHEMA_VERSION}`);
  }
  if (!nonEmpty(value.system)) throw new WorkspaceError(`${label} system must name the adapter, for example zephyr-scale`);
  if (!DEPLOYMENTS.includes(value.deployment)) throw new WorkspaceError(`${label} deployment must be ${DEPLOYMENTS.join(" or ")}`);
  if (!nonEmpty(value.jira_project)) throw new WorkspaceError(`${label} jira_project must be a Jira project key`);
  for (const [group, keys] of Object.entries(TEST_MANAGEMENT_GROUPS)) {
    if (!isObject(value[group]) || !sameKeys(value[group], keys)) {
      throw new WorkspaceError(`${label} ${group} requires exactly the fields ${keys.join(", ")}`);
    }
    for (const key of keys) {
      if (value[group][key] !== null && !nonEmpty(value[group][key])) {
        throw new WorkspaceError(`${label} ${group}.${key} must be a name or null`);
      }
    }
  }
  if (!isObject(value.required_fields)) throw new WorkspaceError(`${label} required_fields must be an object`);
  if (!nonEmpty(value.confirmed_by)) throw new WorkspaceError(`${label} confirmed_by must name the confirming team member`);
  if (typeof value.confirmed_on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.confirmed_on)) {
    throw new WorkspaceError(`${label} confirmed_on must be a date YYYY-MM-DD`);
  }
  return value;
}

/** Shape of the team settings (the installer also checks hosts and skills against its profiles). */
function projectShape(value) {
  if (!isObject(value) || !sameKeys(value, ["schema_version", "hosts", "skills", "branch_prefix"])) {
    throw new WorkspaceError("team settings require exactly the fields branch_prefix, hosts, schema_version, skills");
  }
  if (value.schema_version !== 1) throw new WorkspaceError("team settings schema_version must be 1");
  if (!Array.isArray(value.hosts) || value.hosts.length !== 1 || !nonEmpty(value.hosts[0])) {
    throw new WorkspaceError("team settings hosts must list exactly one host");
  }
  if (!Array.isArray(value.skills) || !value.skills.every(nonEmpty) || new Set(value.skills).size !== value.skills.length) {
    throw new WorkspaceError("team settings skills must be a list of unique optional skill names");
  }
  if (typeof value.branch_prefix !== "string" || (value.branch_prefix && !validBranch(`${value.branch_prefix}task`))) {
    throw new WorkspaceError("team settings branch_prefix must be empty or form a valid branch name with a task slug");
  }
  return value;
}

/** Shape of the worktree bootstrap steps. */
function bootstrapShape(value) {
  if (!isObject(value) || !sameKeys(value, ["copy", "commands"])) {
    throw new WorkspaceError("worktree configuration requires exactly the fields copy and commands");
  }
  if (!Array.isArray(value.copy) || !value.copy.every(nonEmpty) || !Array.isArray(value.commands) || !value.commands.every(nonEmpty)) {
    throw new WorkspaceError("worktree copy and commands must be lists of nonempty strings");
  }
  return value;
}

/** Folder of the per-repository worktree bootstrap steps (<name>.json per own repository). */
export const WORKTREE_REPOS_DIR = `${STATE_DIR}/worktree-repos`;

/**
 * Every file in .agentic-toolkit/ that holds settings: who writes it, whether it is
 * shared (committed) or personal (Git-ignored), and its check. Personal files are
 * only checked for being ignored. `writer` names the skill that creates an optional,
 * skill-owned file. A row with `pattern` stands for every `*.json` file in its folder
 * (one row each when inspected; none when the folder holds none).
 */
export const SETTINGS_FILES = Object.freeze([
  { path: `${STATE_DIR}/workspace.json`, owner: "installer", scope: "shared", validate: validateWorkspace },
  { path: `${STATE_DIR}/project.json`, owner: "installer", scope: "shared", validate: projectShape },
  { path: `${STATE_DIR}/worktree.json`, owner: "installer", scope: "shared", validate: bootstrapShape },
  { path: `${WORKTREE_REPOS_DIR}/*.json`, owner: "installer", scope: "shared", validate: bootstrapShape, pattern: true },
  { path: TEST_MANAGEMENT_PATH, owner: "skill", scope: "shared", validate: validateTestManagement, optional: true, writer: "create-test-plan" },
  { path: WORKSPACE_LOCK_PATH, owner: "script", scope: "shared", validate: validateWorkspaceLock, optional: true, writer: "workspace.mjs sync --lock" },
  { path: `${STATE_DIR}/local.json`, owner: "installer", scope: "personal", validate: null },
]);

const MANAGED_PATH = `${STATE_DIR}/managed.json`;
const PROJECT_PATH = `${STATE_DIR}/project.json`;
const WORKSPACE_PATH = `${STATE_DIR}/workspace.json`;

function parseUtf8Json(bytes) {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/** Parsed managed.json, or null when absent or unreadable (reported elsewhere). */
export function readManagedRecord(root) {
  try {
    const value = parseUtf8Json(readFileSync(join(root, ...MANAGED_PATH.split("/"))));
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Inspect every settings file of a checkout. Never throws for a broken file: each
 * row reports ok, missing or invalid with a detail. An installer-owned shared file is
 * required when managed.json records it, and project.json also when workspace.json
 * lists a documentation repository; a missing file that is not required is normal.
 * @param {string} root checkout holding .agentic-toolkit/
 * @param {{registry?: object[], parse?: (bytes: Buffer) => unknown}} [options]
 * @returns {{path: string, owner: string, scope: string, optional: boolean, writer: string|null,
 *   required: boolean, state: "ok"|"missing"|"invalid", detail: string}[]}
 */
export function inspectSettingsFiles(root, { registry = SETTINGS_FILES, parse = parseUtf8Json } = {}) {
  const recorded = new Set(Object.keys(readManagedRecord(root)?.files ?? {}));
  const valid = new Map();
  const rows = expandSettings(root, registry, recorded).map((setting) => {
    const path = join(root, ...setting.path.split("/"));
    const row = {
      path: setting.path, owner: setting.owner, scope: setting.scope,
      optional: Boolean(setting.optional), writer: setting.writer ?? null, required: false, state: "ok", detail: "",
    };
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      return { ...row, state: "missing", detail: "not present" };
    }
    if (stat.isSymbolicLink() || !stat.isFile()) return { ...row, state: "invalid", detail: "must be a regular file" };
    if (setting.scope === "personal") {
      if (git(root, "ls-files", "--error-unmatch", "--", setting.path).status === 0) {
        return { ...row, state: "invalid", detail: "tracked by Git; personal settings must stay out of commits" };
      }
      if (git(root, "check-ignore", "-q", "--", setting.path).status !== 0) {
        return { ...row, state: "invalid", detail: "not ignored by Git; add it to .gitignore" };
      }
      return { ...row, detail: "ignored by Git" };
    }
    try {
      valid.set(setting.path, setting.validate(parse(readFileSync(path))));
    } catch (error) {
      return { ...row, state: "invalid", detail: error.message };
    }
    return row;
  });
  const documentation = valid.get(WORKSPACE_PATH)?.repositories?.some((entry) => entry.role === "documentation") ?? false;
  return rows.map((row) => ({
    ...row,
    required: row.owner === "installer" && row.scope === "shared" &&
      (recorded.has(row.path) || (row.path === PROJECT_PATH && documentation)),
  }));
}

/**
 * Replace each pattern row by one row per matching file: the `*.json` files present
 * in its folder and those managed.json records (a recorded one may be missing).
 */
function expandSettings(root, registry, recorded) {
  return registry.flatMap((setting) => {
    if (!setting.pattern) return [setting];
    const folder = setting.path.slice(0, setting.path.lastIndexOf("/"));
    const suffix = setting.path.slice(setting.path.lastIndexOf("*") + 1);
    const matches = (name) => name.endsWith(suffix) && name.length > suffix.length && !name.includes("/");
    let present = [];
    try {
      present = readdirSync(join(root, ...folder.split("/"))).filter(matches);
    } catch {
      // no folder: no files
    }
    const paths = new Set(present.map((name) => `${folder}/${name}`));
    for (const path of recorded) {
      if (path.startsWith(`${folder}/`) && matches(path.slice(folder.length + 1))) paths.add(path);
    }
    const { pattern: _, ...row } = setting;
    return [...paths].sort().map((path) => ({ ...row, path }));
  });
}

/** Rows that need attention: every invalid file and every missing required one. */
export function settingsFindings(rows) {
  return rows.filter((row) => row.state === "invalid" || (row.state === "missing" && row.required));
}

/** One status line per settings row. */
export function describeSettingsRow(row) {
  const writer = row.owner === "installer" ? "the installer" : row.writer ?? `a ${row.owner}`;
  const notes = [`written by ${writer}`, row.scope];
  if (row.state === "missing") notes.push(row.required ? "required" : row.optional ? "optional" : "not required here");
  const detail = row.state === "invalid" || (row.state === "ok" && row.detail) ? `: ${row.detail}` : "";
  return `${row.state.padEnd(7)} ${row.path} (${notes.join(", ")})${detail}`;
}

/** Directory of a listed repository below the workspace root. */
export function repositoryPath(workspaceRoot, entry) {
  return join(workspaceRoot, ROLE_DIRS[entry.role], entry.name);
}

function realOrSelf(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The listed Primary Repository entry that is this checkout: the one whose
 * repos/<name> is this root, else the one named like this root's directory. The
 * documentation entry is matched first, then the own entries.
 */
export function findSelf(repositories, root, workspaceRoot) {
  // Root layout: the workspace root is this checkout, which is the documentation repository.
  if (isRootLayout(workspaceRoot, root)) return documentationEntry(repositories);
  for (const role of PRIMARY_ROLES) {
    const candidates = repositories.filter((entry) => entry.role === role);
    const match = candidates.find((entry) => realOrSelf(repositoryPath(workspaceRoot, entry)) === root) ??
      candidates.find((entry) => entry.name === basename(root));
    if (match) return match;
  }
  return null;
}

/** True when the workspace root is the checkout itself (the documentation repository as root). */
export function isRootLayout(workspaceRoot, root) {
  return realOrSelf(workspaceRoot) === realOrSelf(root);
}

/** The listed documentation repository, or null (1.1.0 workspaces list none). */
export function documentationEntry(repositories) {
  return repositories.find((entry) => entry.role === "documentation") ?? null;
}

/** Main working-tree root, also when invoked from a linked worktree. */
export function mainRoot(cwd) {
  const top = git(cwd, "rev-parse", "--show-toplevel");
  if (top.status !== 0) throw new WorkspaceError(`not inside a Git working tree: ${cwd}`);
  const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common.status !== 0 || basename(common.stdout) !== ".git") {
    throw new WorkspaceError(`unsupported repository layout (bare or separate Git dir): ${common.stdout}`);
  }
  return realpathSync(dirname(common.stdout));
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new WorkspaceError(`cannot read ${label}: ${error.message}`);
  }
}

/**
 * Load the workspace context of the main checkout: personal workspace root, listed
 * repositories with their paths, and the entry for this checkout.
 */
export function loadContext(root, local = null) {
  const localPath = join(root, ".agentic-toolkit", "local.json");
  if (local === null) {
    if (!existsSync(localPath)) throw new WorkspaceError("no .agentic-toolkit/local.json; run agentic-toolkit setup with --worktree-location workspace");
    local = readJson(localPath, ".agentic-toolkit/local.json");
  }
  if (!isObject(local) || local.worktree_location !== "workspace") {
    throw new WorkspaceError("worktree_location in .agentic-toolkit/local.json is not workspace; rerun agentic-toolkit setup with --worktree-location workspace");
  }
  if (typeof local.workspace_root !== "string" || !isAbsolute(local.workspace_root)) {
    throw new WorkspaceError("workspace location requires an absolute workspace_root in .agentic-toolkit/local.json");
  }
  const configPath = join(root, ".agentic-toolkit", "workspace.json");
  if (!existsSync(configPath)) throw new WorkspaceError("no .agentic-toolkit/workspace.json; rerun agentic-toolkit setup with --worktree-location workspace");
  const { repositories, index_file: indexFile = DEFAULT_INDEX_FILE } = validateWorkspace(readJson(configPath, ".agentic-toolkit/workspace.json"));
  const rootLayout = isRootLayout(local.workspace_root, root);
  const workspaceRoot = rootLayout ? root : local.workspace_root;
  const self = findSelf(repositories, root, workspaceRoot);
  if (!self) {
    throw new WorkspaceError(`this repository (${root}) is not listed as a documentation or own repository in .agentic-toolkit/workspace.json`);
  }
  const documentation = documentationEntry(repositories);
  if (rootLayout && !documentation) {
    throw new WorkspaceError("the workspace root is this repository, which must be listed as the documentation repository in .agentic-toolkit/workspace.json");
  }
  if (documentation && documentation !== self) {
    throw new WorkspaceError(`the documentation repository ${documentation.name} is the Primary Repository; run this script from its checkout`);
  }
  const entries = repositories.map((entry) => ({
    ...entry,
    self: entry === self,
    path: entry === self ? root : repositoryPath(workspaceRoot, entry),
  }));
  return { root, workspaceRoot, rootLayout, indexFile, repositories: entries, self: entries.find((entry) => entry.self) };
}

/** Current commit, branch, and ahead/behind against origin/<branch> from local refs only. */
function inspect(entry) {
  if (!entryExists(entry.path)) return { state: "missing" };
  const head = git(entry.path, "rev-parse", "--verify", "--quiet", "HEAD^{commit}");
  const branch = git(entry.path, "branch", "--show-current");
  const counts = git(entry.path, "rev-list", "--left-right", "--count", `HEAD...refs/remotes/origin/${entry.branch}`);
  const [ahead, behind] = counts.status === 0 ? counts.stdout.split(/\s+/).map(Number) : [null, null];
  return { state: "present", commit: head.status === 0 ? head.stdout : null, branch: branch.stdout || "(detached)", ahead, behind };
}

/** Clone a missing repository or fast-forward an existing clone; return a result line or throw. */
function syncRepository(entry) {
  const label = `${entry.name} (${entry.role})`;
  if (!entryExists(entry.path)) {
    if (git(dirname(entry.path), "check-ref-format", "--branch", entry.branch).status !== 0) {
      throw new WorkspaceError(`${label}: invalid branch name: ${entry.branch}`);
    }
    const clone = git(dirname(entry.path), "clone", "--quiet", "--branch", entry.branch, "--", entry.url, entry.path);
    if (clone.status !== 0) throw new WorkspaceError(`${label}: git clone failed: ${clone.stderr || clone.stdout}`);
    return `cloned: ${label} -> ${entry.path} (${entry.branch} at ${git(entry.path, "rev-parse", "HEAD").stdout})`;
  }
  const top = git(entry.path, "rev-parse", "--show-toplevel");
  if (top.status !== 0 || realOrSelf(top.stdout) !== realOrSelf(entry.path)) {
    throw new WorkspaceError(`${label}: ${entry.path} exists but is not the root of a Git working tree`);
  }
  // This checkout keeps its own state: setup has just written files into it and a
  // task may run from it, so its problems are reported, never fixed or blocking.
  const skip = (reason) => {
    if (entry.self) return `not fast-forwarded: ${label} (this repository) ${reason}`;
    throw new WorkspaceError(`${label}: ${reason}; nothing changed in ${entry.path}`);
  };
  // A repository setup has just created has no commit and no remote yet: nothing to sync.
  if (entry.self && git(entry.path, "rev-parse", "--verify", "--quiet", "HEAD^{commit}").status !== 0) {
    return `new repository: ${label} (this repository) has no commits yet; nothing to fast-forward`;
  }
  const branch = git(entry.path, "branch", "--show-current").stdout;
  if (branch !== entry.branch) return skip(`is on ${branch ? `branch ${branch}` : "a detached HEAD"}, not ${entry.branch}`);
  if (git(entry.path, "status", "--porcelain").stdout) return skip("has local changes");
  const origin = git(entry.path, "config", "--get", "remote.origin.url");
  if (origin.status !== 0) {
    if (entry.self) return `no remote yet: ${label} (this repository) has no origin remote; nothing to fast-forward`;
    return skip("has no origin remote");
  }
  const fetch = git(entry.path, "fetch", "--quiet", "origin");
  if (fetch.status !== 0) return skip(`git fetch failed: ${fetch.stderr || fetch.stdout}`);
  const upstream = `refs/remotes/origin/${entry.branch}`;
  const remote = git(entry.path, "rev-parse", "--verify", "--quiet", `${upstream}^{commit}`);
  if (remote.status !== 0) return skip(`has no origin/${entry.branch} after fetch`);
  const head = git(entry.path, "rev-parse", "HEAD").stdout;
  const note = origin.stdout !== entry.url ? ` (origin is ${origin.stdout}; workspace.json lists ${entry.url})` : "";
  if (head === remote.stdout) return `current: ${label} ${entry.branch} at ${head}${note}`;
  if (git(entry.path, "merge-base", "--is-ancestor", head, remote.stdout).status === 0) {
    const merge = git(entry.path, "merge", "--ff-only", "--quiet", remote.stdout);
    if (merge.status !== 0) return skip(`fast-forward failed: ${merge.stderr || merge.stdout}`);
    return `fast-forwarded: ${label} ${head.slice(0, 12)}..${remote.stdout.slice(0, 12)}${note}`;
  }
  if (git(entry.path, "merge-base", "--is-ancestor", remote.stdout, head).status === 0) {
    return `ahead of origin, unchanged: ${label} ${entry.branch} at ${head}${note}`;
  }
  return skip(`has diverged from origin/${entry.branch}`);
}

/** True when commit is an ancestor of (or equal to) target in the repository at path. */
function isAncestor(path, commit, target) {
  return git(path, "merge-base", "--is-ancestor", commit, target).status === 0;
}

/** The locked commit when it exists locally and is on origin/<branch>; else null. */
function lockedCommitOnOrigin(path, branch, commit) {
  if (git(path, "cat-file", "-e", `${commit}^{commit}`).status !== 0) return null;
  const upstream = `refs/remotes/origin/${branch}`;
  if (git(path, "rev-parse", "--verify", "--quiet", `${upstream}^{commit}`).status !== 0) return null;
  return isAncestor(path, commit, upstream) ? commit : null;
}

/**
 * Bring another listed repository to its locked commit: a missing clone starts its
 * branch there; an existing clone on the listed branch is fast-forwarded up to it.
 * A clone ahead of the lock or diverged from it is reported and left unchanged.
 */
function syncToLocked(entry, pin) {
  const label = `${entry.name} (${entry.role})`;
  const short = pin.commit.slice(0, 12);
  if (!entryExists(entry.path)) {
    if (git(dirname(entry.path), "check-ref-format", "--branch", entry.branch).status !== 0) {
      throw new WorkspaceError(`${label}: invalid branch name: ${entry.branch}`);
    }
    const clone = git(dirname(entry.path), "clone", "--quiet", "--no-checkout", "--branch", entry.branch, "--", entry.url, entry.path);
    if (clone.status !== 0) throw new WorkspaceError(`${label}: git clone failed: ${clone.stderr || clone.stdout}`);
    // A fresh clone holds no local work: its branch may start at the locked commit.
    if (lockedCommitOnOrigin(entry.path, entry.branch, pin.commit)) {
      const checkout = git(entry.path, "checkout", "--quiet", "-B", entry.branch, pin.commit);
      if (checkout.status === 0) return `cloned at lock: ${label} -> ${entry.path} (${entry.branch} at ${pin.commit})`;
    }
    git(entry.path, "checkout", "--quiet", entry.branch);
    throw new WorkspaceError(`${label}: locked commit ${short} is not on origin/${entry.branch}; cloned at the branch tip instead`);
  }
  const top = git(entry.path, "rev-parse", "--show-toplevel");
  if (top.status !== 0 || realOrSelf(top.stdout) !== realOrSelf(entry.path)) {
    throw new WorkspaceError(`${label}: ${entry.path} exists but is not the root of a Git working tree`);
  }
  const unchanged = (reason) => new WorkspaceError(`${label}: ${reason}; nothing changed in ${entry.path}`);
  const branch = git(entry.path, "branch", "--show-current").stdout;
  if (branch !== entry.branch) throw unchanged(`is on ${branch ? `branch ${branch}` : "a detached HEAD"}, not ${entry.branch}`);
  if (git(entry.path, "status", "--porcelain").stdout) throw unchanged("has local changes");
  if (git(entry.path, "config", "--get", "remote.origin.url").status !== 0) throw unchanged("has no origin remote");
  const fetch = git(entry.path, "fetch", "--quiet", "origin");
  if (fetch.status !== 0) throw unchanged(`git fetch failed: ${fetch.stderr || fetch.stdout}`);
  if (!lockedCommitOnOrigin(entry.path, entry.branch, pin.commit)) throw unchanged(`locked commit ${short} is not on origin/${entry.branch}`);
  const head = git(entry.path, "rev-parse", "HEAD").stdout;
  if (head === pin.commit) return `at lock: ${label} ${entry.branch} at ${head}`;
  if (isAncestor(entry.path, head, pin.commit)) {
    const merge = git(entry.path, "merge", "--ff-only", "--quiet", pin.commit);
    if (merge.status !== 0) throw unchanged(`fast-forward failed: ${merge.stderr || merge.stdout}`);
    return `fast-forwarded to lock: ${label} ${head.slice(0, 12)}..${short}`;
  }
  if (isAncestor(entry.path, pin.commit, head)) {
    throw unchanged(`is ahead of the locked commit ${short} (at ${head.slice(0, 12)}); the script never moves a branch back`);
  }
  throw unchanged(`has diverged from the locked commit ${short}`);
}

/** Parsed and validated workspace.lock.json of the checkout; WorkspaceError when absent or invalid. */
export function readWorkspaceLock(root) {
  const path = join(root, ...WORKSPACE_LOCK_PATH.split("/"));
  if (!existsSync(path)) throw new WorkspaceError(`no ${WORKSPACE_LOCK_PATH}; run workspace.mjs sync --lock first`);
  return validateWorkspaceLock(readJson(path, WORKSPACE_LOCK_PATH));
}

/**
 * Write workspace.lock.json with the commit of every listed repository except this
 * checkout, which holds the lock. Every commit must be on origin/<branch>, so others
 * can fetch it. A lock with the same commits stays untouched.
 * @returns {number} count of repositories that block the lock (0: written or unchanged)
 */
function writeWorkspaceLock(context, out, now) {
  const repositories = {};
  let blocked = 0;
  for (const entry of context.repositories.filter((item) => !item.self)) {
    const state = inspect(entry);
    const upstream = `refs/remotes/origin/${entry.branch}`;
    if (!state.commit || state.branch !== entry.branch) {
      blocked += 1;
      out(`not locked: ${entry.name} is not on ${entry.branch} with a commit\n`);
    } else if (git(entry.path, "rev-parse", "--verify", "--quiet", `${upstream}^{commit}`).status !== 0 || !isAncestor(entry.path, state.commit, upstream)) {
      blocked += 1;
      out(`not locked: ${entry.name} at ${state.commit.slice(0, 12)} has commits that are not on origin/${entry.branch}; push them first\n`);
    } else {
      repositories[entry.name] = { branch: entry.branch, commit: state.commit };
    }
  }
  if (blocked) {
    out(`${WORKSPACE_LOCK_PATH} not written: ${blocked} repositor${blocked === 1 ? "y" : "ies"} cannot be locked\n`);
    return blocked;
  }
  const path = join(context.root, ...WORKSPACE_LOCK_PATH.split("/"));
  let previous = null;
  try {
    previous = validateWorkspaceLock(readJson(path, WORKSPACE_LOCK_PATH));
  } catch {
    // absent or invalid: written anew
  }
  const count = Object.keys(repositories).length;
  if (previous && JSON.stringify(previous.repositories) === JSON.stringify(repositories)) {
    out(`${WORKSPACE_LOCK_PATH} unchanged: ${count} repositor${count === 1 ? "y" : "ies"} locked at the same commits\n`);
    return 0;
  }
  const record = { schema_version: WORKSPACE_LOCK_SCHEMA_VERSION, locked_at: isoWithOffset(now), repositories };
  writeFileNew(path, `${JSON.stringify(record, null, 2)}\n`, { replace: true });
  out(`wrote ${WORKSPACE_LOCK_PATH}: ${count} repositor${count === 1 ? "y" : "ies"} locked; commit it to share the lock\n`);
  return 0;
}

/** Render the workspace map (<workspace>/INDEX.md or index_file) from the repository rows (deterministic for given rows and time). */
export function renderIndex(workspaceRoot, rows, generatedAt, { rootLayout = false } = {}) {
  const cell = (value) => String(value).replaceAll("|", "\\|");
  const documentation = rows.find((row) => row.role === "documentation");
  const lines = [
    "# Team Workspace",
    "",
    `Generated by \`.agentic-toolkit/bin/workspace.mjs sync\` at ${generatedAt}.`,
    "Do not edit; the repository list is `.agentic-toolkit/workspace.json` in " + (documentation ? "the" : "each"),
    `${documentation ? "documentation repository" : "own repository"}, and personal paths come from \`.agentic-toolkit/local.json\`.`,
    "",
    `Workspace root: \`${toPosix(workspaceRoot)}\``,
    "",
    "| Repository | Role | Path | Branch | Commit | URL |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const row of rows) {
    lines.push(`| ${cell(row.name)} | ${row.role} | \`${cell(toPosix(row.path))}\` | ${cell(row.branch)} | ${row.commit ? `\`${row.commit}\`` : "missing"} | ${cell(row.url)} |`);
  }
  const outside = rootLayout ? [] : rows.filter((row) => PRIMARY_ROLES.includes(row.role) && toPosix(row.path) !== toPosix(join(workspaceRoot, ROLE_DIRS.own, row.name)));
  lines.push("");
  for (const row of outside) {
    const label = row.role === "documentation" ? "Documentation repository" : "Own repository";
    lines.push(`${label} \`${row.name}\` lies outside \`repos/\`: \`${toPosix(row.path)}\`.`, "");
  }
  lines.push(
    "## Rules for Agents",
    "",
    "- `refs/<repository>/` holds reference repositories: read and search them, never edit,",
    "  commit, switch branches or run their scripts there.",
    "- A task worktree lies at `worktrees/<repository>/<slug>/`; from its root a reference",
    "  repository is `../../../refs/<repository>/`.",
    `- \`tasks/<slug>/${LOCK_NAME}\` in a task worktree pins the reference commits the task`,
    "  researched; cite those commits. When a clone has moved on, read the pinned state",
    "  with `git -C <ref> show <commit>:<path>` or `git -C <ref> grep <pattern> <commit>`.",
  );
  if (documentation && rootLayout) {
    lines.push(
      `- \`${documentation.name}\` is the documentation repository and the workspace root itself: task`,
      `  artifacts live in \`tasks/<slug>/\` in this root on its \`${documentation.branch}\` branch, never in a task worktree.`,
      "- Code changes happen only in `worktrees/<repository>/<slug>/` of a code repository;",
      "  code repositories carry no toolkit files.",
      `- A code worktree has no \`tasks/\`: \`tasks/<slug>/${LOCK_NAME}\` in this root pins the`,
      "  reference commits, with paths relative to this root, and",
      "  `status.json` there binds the task's code repositories to one branch.",
      "- `repos/`, `refs/` and `worktrees/` are Git-ignored in this repository; never commit them.",
      "- Search only `repos/`, `refs/` and `worktrees/` under this root, never parent folders,",
      "  other workspaces or repository remote URLs: no `git --git-dir=<remote>` and no fetch",
      "  for research. Report anything not found there as not in this workspace.",
      "- Another task's worktree is out of scope unless the user names it.",
    );
  } else if (documentation) {
    lines.push(
      `- \`${documentation.name}\` is the documentation repository: task artifacts live in`,
      `  \`repos/${documentation.name}/tasks/<slug>/\` on its \`${documentation.branch}\` branch, never in a task worktree.`,
      "- Code changes happen only in `worktrees/<repository>/<slug>/` of a code repository;",
      "  code repositories carry no toolkit files.",
      `- A code worktree has no \`tasks/\`: \`repos/${documentation.name}/tasks/<slug>/${LOCK_NAME}\` pins the`,
      "  reference commits, with paths relative to the documentation repository, and",
      "  `status.json` there binds the task's code repositories to one branch.",
      "- Search only the local clones and worktrees under this workspace root (`repos/`,",
      "  `refs/`, `worktrees/`), never parent folders, other workspaces or repository remote",
      "  URLs: no `git --git-dir=<remote>` and no fetch for research. Report anything not",
      "  found there as not in this workspace.",
      "- Another task's worktree is out of scope unless the user names it.",
    );
  }
  lines.push("");
  return lines.join("\n");
}

/** Local time as ISO 8601 with offset, for example 2026-11-12T14:03:00+01:00. */
export function isoWithOffset(date = new Date()) {
  const offset = -date.getTimezoneOffset();
  const pad = (value) => String(Math.floor(Math.abs(value))).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:` +
    `${pad(date.getMinutes())}:${pad(date.getSeconds())}${offset >= 0 ? "+" : "-"}${pad(offset / 60)}:${pad(offset % 60)}`;
}

/** Ignore rules the root layout needs, probed with a file below each folder. */
export function rootLayoutProbes(indexFile = DEFAULT_INDEX_FILE) {
  return [...WORKSPACE_FOLDERS.map((folder) => `${folder}/x`), indexFile];
}

/** Tracked paths that root layout would overwrite or shadow: the index file and anything under repos/, refs/, worktrees/. */
export function trackedRootLayoutPaths(root, indexFile = DEFAULT_INDEX_FILE) {
  const listed = git(root, "ls-files", "-z", "--", ...WORKSPACE_FOLDERS.map((folder) => `:(literal)${folder}`), `:(literal)${indexFile}`);
  return listed.status === 0 ? listed.stdout.split("\0").filter(Boolean) : [];
}

export function trackedRootLayoutMessage(tracked, indexFile = DEFAULT_INDEX_FILE) {
  const shown = tracked.slice(0, 3).join(", ") + (tracked.length > 3 ? `, and ${tracked.length - 3} more` : "");
  const hint = tracked.includes(indexFile)
    ? `; the workspace map would overwrite ${indexFile}: choose another name with --workspace-index-file <NAME>`
    : "; move them out of repos/, refs/ and worktrees/ first";
  return `root layout: Git tracks ${shown}${hint}. Nothing was created`;
}

function requireIgnored(root, paths, indexFile = DEFAULT_INDEX_FILE) {
  const tracked = trackedRootLayoutPaths(root, indexFile);
  if (tracked.length) throw new WorkspaceError(trackedRootLayoutMessage(tracked, indexFile));
  const missing = paths.filter((path) => git(root, "check-ignore", "-q", "--no-index", "--", path).status !== 0);
  if (missing.length) {
    throw new WorkspaceError(
      `root layout: ${missing.join(", ")} not ignored by Git in ${root}; add /repos/, /refs/, /worktrees/ and /${indexFile} to .gitignore ` +
      "(agentic-toolkit setup proposes them), then rerun sync. Nothing was created",
    );
  }
}

const GENERATED_MAP_HEADER = /^# Team Workspace\n\nGenerated by `\.agentic-toolkit\/bin\/workspace\.mjs sync` at /;

/** Toolkit-generated maps in the workspace root under another name than the current one, untracked by Git. */
function leftBehindMaps(context) {
  let names;
  try {
    names = readdirSync(context.workspaceRoot);
  } catch {
    return [];
  }
  const found = [];
  for (const name of names.sort()) {
    if (name === context.indexFile || !/^[^/\\]+\.md$/.test(name)) continue;
    const path = join(context.workspaceRoot, name);
    try {
      if (!lstatSync(path).isFile() || !GENERATED_MAP_HEADER.test(readFileSync(path, "utf8").slice(0, 200).replaceAll("\r\n", "\n"))) continue;
    } catch {
      continue;
    }
    if (git(context.workspaceRoot, "ls-files", "--error-unmatch", "--", name).status === 0) continue;
    found.push(name);
  }
  return found;
}

function writeIndex(context) {
  const rows = context.repositories.map((entry) => {
    const state = inspect(entry);
    return { ...entry, commit: state.commit ?? null };
  });
  writeFileNew(join(context.workspaceRoot, context.indexFile), renderIndex(context.workspaceRoot, rows, isoWithOffset(), { rootLayout: context.rootLayout }), { replace: true });
}

function writeFileNew(path, text, { replace = false } = {}) {
  const flags = replace
    ? constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0)
    : constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
  const descriptor = openSync(path, flags, 0o644);
  try {
    writeSync(descriptor, text);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Create the workspace folders, clone missing repositories, fast-forward existing ones
 * and regenerate the workspace map (INDEX.md or index_file). Each failing repository is reported and left unchanged.
 * mode "lock" then writes workspace.lock.json when every repository synced; mode
 * "locked" brings every locked repository to its recorded commit instead of the tip.
 * @returns {number} count of failed repositories (and, for "lock", unlockable ones)
 */
export function sync(context, { out = (text) => process.stdout.write(text), mode = null, now = new Date() } = {}) {
  if (isWithinPath(context.workspaceRoot, context.root) && !context.rootLayout) {
    throw new WorkspaceError(`workspace root must be outside this repository: ${context.workspaceRoot}`);
  }
  if (context.rootLayout) requireIgnored(context.root, rootLayoutProbes(context.indexFile), context.indexFile);
  const pins = mode === "locked" ? readWorkspaceLock(context.root).repositories : null;
  for (const folder of WORKSPACE_FOLDERS) mkdirSync(join(context.workspaceRoot, folder), { recursive: true });
  let failures = 0;
  for (const entry of context.repositories) {
    try {
      const pin = pins && !entry.self ? pins[entry.name] : undefined;
      if (pin && pin.branch !== entry.branch) {
        throw new WorkspaceError(`${entry.name} (${entry.role}): locked on ${pin.branch}, but workspace.json lists ${entry.branch}; nothing changed in ${entry.path}`);
      }
      if (pin) out(`${syncToLocked(entry, pin)}\n`);
      else out(`${syncRepository(entry)}${pins && !entry.self ? ` (not in ${WORKSPACE_LOCK_PATH})` : ""}\n`);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      failures += 1;
      out(`sync stopped for ${error.message}\n`);
    }
  }
  if (pins) {
    const listed = new Set(context.repositories.map((entry) => entry.name));
    for (const name of Object.keys(pins).filter((item) => !listed.has(item))) {
      out(`ignored: ${name} is in ${WORKSPACE_LOCK_PATH} but not listed in workspace.json\n`);
    }
  }
  writeIndex(context);
  out(`workspace index: ${join(context.workspaceRoot, context.indexFile)}\n`);
  for (const name of leftBehindMaps(context)) {
    out(`old workspace map ${name} left in place; delete it when nothing uses it\n`);
  }
  if (mode === "lock") {
    if (failures) out(`${WORKSPACE_LOCK_PATH} not written: sync stopped for ${failures} repositor${failures === 1 ? "y" : "ies"}\n`);
    else failures += writeWorkspaceLock(context, out, now);
  }
  return failures;
}

function isWithinPath(child, parent) {
  const rest = relative(parent, child);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
}

/**
 * Write <task-dir>/refs.lock with the current commit of every reference repository and
 * its path relative to the task's working-tree root. An existing lock stays untouched.
 * @returns {string} "written" or "unchanged"
 */
export function lock(context, taskDirectory, { out = (text) => process.stdout.write(text), now = new Date() } = {}) {
  if (!existsSync(taskDirectory) || !lstatSync(taskDirectory).isDirectory()) {
    throw new WorkspaceError(`task directory does not exist: ${taskDirectory}`);
  }
  const top = git(taskDirectory, "rev-parse", "--show-toplevel");
  if (top.status !== 0) throw new WorkspaceError(`task directory is not inside a Git working tree: ${taskDirectory}`);
  const worktreeRoot = realpathSync(top.stdout);
  const path = join(realpathSync(taskDirectory), LOCK_NAME);
  const shown = toPosix(relative(worktreeRoot, path));
  if (entryExists(path)) {
    out(`${LOCK_NAME} exists, unchanged: ${shown}\n`);
    return "unchanged";
  }
  const repositories = {};
  const paths = {};
  for (const entry of context.repositories.filter((item) => item.role === "reference")) {
    const state = inspect(entry);
    if (!state.commit) throw new WorkspaceError(`reference repository ${entry.name} is missing at ${entry.path}; run workspace.mjs sync`);
    repositories[entry.name] = state.commit;
    paths[entry.name] = toPosix(relative(worktreeRoot, entry.path));
  }
  const record = { synced_at: isoWithOffset(now), repositories, paths };
  writeFileNew(path, `${JSON.stringify(record, null, 2)}\n`);
  out(`wrote ${shown}: ${Object.keys(repositories).length} reference commit(s) pinned\n`);
  return "written";
}

/** Print path, branch, commit and ahead/behind (local refs, no fetch) per repository. */
export function status(context, { out = (text) => process.stdout.write(text) } = {}) {
  out(`workspace root: ${context.workspaceRoot}\n`);
  for (const entry of context.repositories) {
    const state = inspect(entry);
    const name = `${entry.name}${entry.self ? " (this repository)" : ""}`;
    if (state.state === "missing") {
      out(`${entry.role.padEnd(9)} ${name}: missing at ${entry.path} (run workspace.mjs sync)\n`);
      continue;
    }
    const tracking = state.ahead === null ? `no origin/${entry.branch}` : `ahead ${state.ahead}, behind ${state.behind} of origin/${entry.branch}`;
    out(`${entry.role.padEnd(9)} ${name}: ${entry.path} on ${state.branch} at ${state.commit ?? "(no commit)"}; ${tracking}\n`);
  }
  const rows = inspectSettingsFiles(context.root);
  const findings = settingsFindings(rows).length;
  out(`settings: ${findings ? `${findings} need${findings === 1 ? "s" : ""} attention` : "no findings"}\n`);
  for (const row of rows) out(`  ${describeSettingsRow(row)}\n`);
  // The installed script cannot know the toolkit a person runs; it names the version
  // that last wrote the managed files, which setup compares with its own (rerun, join).
  const version = readManagedRecord(context.root)?.toolkit_version;
  out(`  toolkit: managed files written by agentic-toolkit ${typeof version === "string" && version ? version : "(unknown; no readable managed.json)"}\n`);
}

export function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  try {
    const [command, ...rest] = argv;
    if (command === "-h" || command === "--help") {
      process.stdout.write(USAGE);
      return 0;
    }
    if (!["sync", "lock", "status"].includes(command)) throw new WorkspaceUsageError("a command is required: sync, lock or status");
    if (command === "sync") {
      if (rest.length > 1 || (rest.length === 1 && !["--lock", "--locked"].includes(rest[0]))) {
        throw new WorkspaceUsageError("sync takes at most one option: --lock or --locked");
      }
    } else if (command === "lock" ? rest.length !== 1 || rest[0].startsWith("-") : rest.length !== 0) {
      throw new WorkspaceUsageError(command === "lock" ? "lock requires exactly one task directory" : `${command} takes no arguments`);
    }
    const context = loadContext(mainRoot(cwd));
    if (command === "status") {
      status(context);
      return 0;
    }
    if (command === "lock") {
      lock(context, resolve(cwd, rest[0]));
      return 0;
    }
    const failures = sync(context, { mode: rest[0] === "--lock" ? "lock" : rest[0] === "--locked" ? "locked" : null });
    if (failures) {
      process.stdout.write(`Workspace sync stopped for ${failures} repositor${failures === 1 ? "y" : "ies"}; resolve and rerun.\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    if (error instanceof WorkspaceError) {
      process.stderr.write(`${error instanceof WorkspaceUsageError ? USAGE : ""}workspace: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

const invoked = process.argv[1] ? realOrSelf(process.argv[1]) : "";
if (invoked && realpathSync(fileURLToPath(import.meta.url)) === invoked) {
  process.exitCode = main();
}
