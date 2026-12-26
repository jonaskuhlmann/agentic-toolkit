// Team workspace configuration for the worktree location "workspace" (PRD addendum A3).
// Setup only proposes and writes the shared repository list and the personal root;
// cloning and fast-forwarding run in the installed core/bin/workspace.ts, whose
// validation and workspace map rendering this module reuses so both stay identical.
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import {
  DEFAULT_INDEX_FILE,
  PRIMARY_ROLES,
  ROLES,
  ROLE_DIRS,
  WORKSPACE_FOLDERS,
  WorkspaceError,
  documentationEntry,
  findSelf,
  renderIndex,
  repositoryPath,
  validName,
  validUrl,
  validateWorkspace,
} from "../core/bin/workspace.ts";
import type { RepositoryEntry, Role, WorkspaceConfig } from "../core/bin/workspace/config.ts";
import { errorMessage } from "../core/bin/shared/errors.ts";
import { git, remoteHead } from "./git.ts";
import { InvalidRecord } from "./state/errors.ts";
import { STATE_DIR } from "./state/paths.ts";
import { parseJsonStrict } from "./state/strict-json.ts";
import { TOOLKIT_ROOT, expandHome, resolveLoose } from "./profiles.ts";
import { scriptOutputs } from "./script-files.ts";

export const WORKSPACE_CONFIG_PATH = `${STATE_DIR}/workspace.json`;
export const WORKSPACE_SCRIPT_PATH = `${STATE_DIR}/bin/workspace.ts`;
/** Task status script: installed by every setup, because every task skill records its state. */
export const TASK_SCRIPT_PATH = `${STATE_DIR}/bin/task.ts`;
export const DEFAULT_BRANCH = "main";
/** Free team area of a documentation repository: created once, then owned by the team. */
export const TEAM_README_PATH = "team/README.md";
export const TEAM_README_SOURCE = join(TOOLKIT_ROOT, "lib", "templates", "team-readme.md");
/**
 * Orientation file of a documentation repository, per host: the file the host loads
 * automatically from the repository root, without a setting. Created once, then owned by
 * the team. Copilot in VS Code loads both `.github/copilot-instructions.md` and `AGENTS.md`
 * by default; `AGENTS.md` is the file it shares with Codex. Evidence and runtime status:
 * docs/host-compatibility.md.
 */
export const ORIENTATION_PATH: Readonly<Record<string, string>> = Object.freeze({
  "claude-code": "CLAUDE.md",
  "copilot-vscode": "AGENTS.md",
  "codex-cli": "AGENTS.md",
});
export const ORIENTATION_SOURCE = join(TOOLKIT_ROOT, "lib", "templates", "orientation.md");
export { PRIMARY_ROLES, ROLES, WORKSPACE_FOLDERS, documentationEntry, renderIndex, repositoryPath };

/** A workspace configuration to write; index_file may also be given as indexFile. */
export type WorkspaceInput = { indexFile?: string; index_file?: string; repositories: RepositoryEntry[] };

/** Run a workspace-script validator and report its errors as invalid records. */
function checked<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof WorkspaceError) throw new InvalidRecord(error.message);
    throw error;
  }
}

/** Validate a workspace configuration ({repositories: [...]}); return a normalized copy. */
export function validateRepositories(value: unknown): WorkspaceConfig {
  return checked(() => validateWorkspace(value));
}

/** Default workspace root: the parent of repos/ when the target lies in <workspace>/repos/. */
export function defaultRoot(root: string): string | null {
  return basename(dirname(root)) === ROLE_DIRS.own ? dirname(dirname(root)) : null;
}

export function serializeWorkspace(config: WorkspaceInput): Buffer {
  const indexFile = config.indexFile ?? config.index_file;
  const checked = validateRepositories({ ...(indexFile === undefined ? {} : { index_file: indexFile }), repositories: config.repositories });
  // index_file is written only when set, so an existing workspace.json keeps its bytes.
  return Buffer.from(`${JSON.stringify(checked, null, 2)}\n`, "utf8");
}

/** Read the existing shared workspace.json, or null when absent. Fails closed when malformed. */
export function readWorkspace(root: string): WorkspaceConfig | null {
  const path = join(root, ...WORKSPACE_CONFIG_PATH.split("/"));
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new InvalidRecord("workspace configuration must be a regular file");
  let parsed;
  try {
    parsed = parseJsonStrict(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)));
  } catch (error) {
    if (error instanceof InvalidRecord) throw error;
    throw new InvalidRecord(`cannot read workspace configuration: ${errorMessage(error)}`);
  }
  return validateRepositories(parsed);
}

/**
 * Make a repository location given on the command line usable from any directory:
 * URLs and scp-like locations stay as given, local paths become absolute.
 */
export function normalizeUrl(value: string, cwd = process.cwd()): string {
  const text = expandHome(value.trim());
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(text) || isAbsolute(text) || /^[^/\\:]{2,}:./.test(text)) return text;
  return resolve(cwd, text);
}

/**
 * Parse --workspace-repo NAME=URL[#BRANCH][:documentation|own|reference]. The branch
 * defaults to main and the role to own in a documentation workspace (D4), else reference.
 */
export function parseRepositoryFlag(
  value: string,
  cwd = process.cwd(),
  { documentation = false }: { documentation?: boolean } = {},
): RepositoryEntry {
  const equals = value.indexOf("=");
  if (equals <= 0) throw new InvalidRecord(`invalid --workspace-repo value (expected NAME=URL[#BRANCH][:documentation|own|reference]): ${value}`);
  const name = value.slice(0, equals);
  let rest = value.slice(equals + 1);
  let role: Role = documentation ? "own" : "reference";
  for (const candidate of ROLES) {
    if (rest.endsWith(`:${candidate}`)) {
      role = candidate;
      rest = rest.slice(0, -candidate.length - 1);
      break;
    }
  }
  let branch = DEFAULT_BRANCH;
  const hash = rest.lastIndexOf("#");
  if (hash >= 0) {
    branch = rest.slice(hash + 1);
    rest = rest.slice(0, hash);
  }
  if (!rest) throw new InvalidRecord(`--workspace-repo ${name}: missing URL`);
  const entry = { name, url: normalizeUrl(rest, cwd), branch, role };
  return validateRepositories({ repositories: [entry] }).repositories[0];
}

/**
 * Replace entries with the same name and append new ones, keeping the existing order.
 * A replacement without an account keeps the account of the entry it replaces.
 */
export function mergeRepositories(base: RepositoryEntry[], additions: RepositoryEntry[]): RepositoryEntry[] {
  const result = base.map((entry) => ({ ...entry }));
  for (const entry of additions) {
    const index = result.findIndex((item) => item.name === entry.name);
    if (index >= 0) {
      const account = entry.account ?? result[index].account;
      result[index] = { ...entry, ...(account === undefined ? {} : { account }) };
    } else result.push({ ...entry });
  }
  return validateRepositories({ repositories: result }).repositories;
}

/**
 * The entry proposed for the target on first workspace setup: its directory name,
 * its origin URL (else its absolute path), its current branch and the Primary
 * Repository role (own, or documentation for a Documentation Repo).
 */
export function targetRepository(root: string, role: Role = "own"): RepositoryEntry {
  if (!PRIMARY_ROLES.includes(role)) throw new InvalidRecord(`Primary Repository role must be documentation or own, not ${role}`);
  const name = basename(root);
  if (!validName(name)) {
    throw new InvalidRecord(`repository directory name cannot be a workspace repository name: ${name}; pass --workspace-repo NAME=URL:own`);
  }
  const origin = git(root, "config", "--get", "remote.origin.url");
  const url = origin.status === 0 && validUrl(origin.stdout.trim()) ? origin.stdout.trim() : root;
  const branch = git(root, "branch", "--show-current").stdout.trim() || DEFAULT_BRANCH;
  return validateRepositories({ repositories: [{ name, url, branch, role }] }).repositories[0];
}

/** The listed Primary Repository entry (documentation or own) that is the target, or null. */
export function selfRepository(repositories: RepositoryEntry[], root: string, workspaceRoot: string): RepositoryEntry | null {
  return findSelf(repositories, root, workspaceRoot);
}

/** Workspace folders that do not exist yet (the root first when it is missing). */
export function planFolders(workspaceRoot: string): string[] {
  return [workspaceRoot, ...WORKSPACE_FOLDERS.map((folder) => join(workspaceRoot, folder))].filter((path) => !existsSync(path));
}

export type RepositoryPlan = { entry: RepositoryEntry; path: string; action: "this repository" | "clone" | "fast-forward" };

/**
 * Per repository: the sync action setup previews. The target repository is never
 * cloned or moved; a missing clone is cloned, an existing one fast-forwarded.
 */
export function planRepositories(workspaceRoot: string, root: string, repositories: RepositoryEntry[]): RepositoryPlan[] {
  const self = selfRepository(repositories, root, workspaceRoot);
  return repositories.map((entry) => {
    if (entry === self) return { entry, path: root, action: "this repository" };
    const path = repositoryPath(workspaceRoot, entry);
    return { entry, path, action: existsSync(path) ? "fast-forward" : "clone" };
  });
}

/** Managed (shared) target files added by the workspace location. */
export function workspaceOutputs(config: WorkspaceInput): Map<string, Buffer> {
  return new Map([
    [WORKSPACE_CONFIG_PATH, serializeWorkspace(config)],
    ...scriptOutputs("workspace"),
  ]);
}

/** Managed (shared) task status script, part of every setup. */
export function taskOutputs(): Map<string, Buffer> {
  return scriptOutputs("shared", "task", "factory");
}

/** Note shown when the optional orientation append is skipped. */
export const ORIENTATION_SKIP_NOTE = "orientation not added";

/**
 * The orientation template as a section appended to an existing host file: its title
 * becomes a second-level heading and its closing note names the append.
 */
export function orientationSection(): Buffer {
  const text = readFileSync(ORIENTATION_SOURCE, "utf8")
    .replace(/^# /, "## ")
    .replace("created this file once", "appended this section once");
  return Buffer.from(text);
}

/** Existing host file plus the orientation section; the existing bytes stay the prefix. */
export function appendOrientation(before: Buffer): Buffer {
  const separator = before.length === 0 ? "" : before.at(-1) === 0x0a ? "\n" : "\n\n";
  return Buffer.concat([before, Buffer.from(separator), orientationSection()]);
}

/** A team write: the bytes, or bytes the user may decline without stopping setup. */
export type TeamWrite = Buffer | { content: Buffer; optional: true; note: string };

/**
 * Unrecorded writes of a documentation repository, each proposed only when the target
 * becomes the documentation repository in this run:
 * - the free team area team/README.md, when absent;
 * - the host's orientation file, created when absent; an existing regular file gets an
 *   optional append diff ({content, optional, note}) that the user may decline without
 *   stopping setup.
 * The files go through the normal preview and approval but are never recorded in
 * managed.json, so later reruns neither propose, update nor delete them.
 * `self` is the target's entry in the proposed repository list, `previous` the committed
 * workspace.json, `host` the setup host: no orientation file without a mapping.
 */
export function teamWrites(
  root: string,
  self: RepositoryEntry | null | undefined,
  previous: WorkspaceConfig | null | undefined,
  host?: string,
): Map<string, TeamWrite> {
  const writes = new Map<string, TeamWrite>();
  if (self?.role !== "documentation") return writes;
  if (previous && documentationEntry(previous.repositories)?.name === self.name) return writes;
  const stat = (path: string) => {
    try {
      return lstatSync(join(root, ...path.split("/")));
    } catch {
      return null;
    }
  };
  if (!existsSync(join(root, ...TEAM_README_PATH.split("/")))) writes.set(TEAM_README_PATH, readFileSync(TEAM_README_SOURCE));
  const orientation = host !== undefined && Object.hasOwn(ORIENTATION_PATH, host) ? ORIENTATION_PATH[host] : null;
  if (!orientation) return writes;
  const existing = stat(orientation);
  if (!existing) {
    writes.set(orientation, readFileSync(ORIENTATION_SOURCE));
  } else if (existing.isFile()) {
    // A symlink or folder is left alone; a regular file gets the declinable append.
    const before = readFileSync(join(root, ...orientation.split("/")));
    writes.set(orientation, { content: appendOrientation(before), optional: true, note: ORIENTATION_SKIP_NOTE });
  }
  return writes;
}

/** Preview lines for folders, repositories and the index. */
export function describeWorkspace(
  workspaceRoot: string,
  root: string,
  repositories: RepositoryEntry[],
  indexFile = DEFAULT_INDEX_FILE,
): string {
  const rootLayout = resolveLoose(workspaceRoot) === resolveLoose(root);
  const lines = [`Workspace root: ${workspaceRoot}`];
  if (rootLayout) lines.push(`Root layout: ${workspaceRoot} is the documentation repository`);
  const folders = planFolders(workspaceRoot);
  lines.push(folders.length ? `Workspace folders to create: ${folders.join(", ")}` : "Workspace folders: present");
  lines.push("Workspace repositories (cloned or fast-forwarded by workspace.ts sync after apply):");
  for (const { entry, path, action } of planRepositories(workspaceRoot, root, repositories)) {
    const label = `${entry.name} (${entry.role}, ${entry.branch})`;
    if (action === "this repository") {
      const expected = repositoryPath(workspaceRoot, entry);
      const inside = existsSync(expected) && realpathSync(expected) === path;
      const note = inside || rootLayout ? "" : `; not in ${join(workspaceRoot, ROLE_DIRS.own)}, recorded in ${indexFile}, never moved`;
      lines.push(`  this repository: ${label} at ${path}${note}`);
    } else if (action === "clone") {
      lines.push(`  clone: ${label}: git clone --branch ${entry.branch} -- ${entry.url} ${path}`);
    } else {
      lines.push(`  fast-forward: ${label} at ${path}`);
    }
  }
  lines.push(`Workspace index: ${join(workspaceRoot, indexFile)} (regenerated by every sync)`);
  return `${lines.join("\n")}\n`;
}

/**
 * Repository name proposed for a URL: its last path segment without a trailing
 * ".git"; null when that is no valid workspace repository name.
 */
export function deriveName(url: string): string | null {
  const trimmed = String(url).trim().replace(/[\\/]+$/, "").replace(/\.git$/i, "");
  const name = trimmed.split(/[\\/:]/).pop() ?? "";
  return validName(name) ? name : null;
}

export type BranchProposal = { branch: string; source: "remote" | "empty" | "fallback"; detail: string };

/**
 * Branch proposal for a repository URL (PRD R7): the remote default branch from
 * git ls-remote --symref; main when the query fails or the remote has no default
 * branch yet (source "empty": reachable but without commits).
 */
export async function proposeBranch(url: string, { signal }: { signal?: AbortSignal } = {}): Promise<BranchProposal> {
  const head = await remoteHead(url, { signal });
  if (head.branch) return { branch: head.branch, source: "remote", detail: "" };
  return { branch: DEFAULT_BRANCH, source: head.status === 0 ? "empty" : "fallback", detail: head.detail };
}

/** The remote default branch of url, or null when git ls-remote cannot tell it. */
export async function defaultBranch(url: string): Promise<string | null> {
  const proposal = await proposeBranch(url);
  return proposal.source === "remote" ? proposal.branch : null;
}

/** The roles a proposal or a role question offers; the documentation role is chosen only for the Primary Repository. */
export type SourceRole = Exclude<Role, "documentation">;

export type ProposedRepository = Omit<RepositoryEntry, "name" | "role"> & { name: string | null; role: SourceRole };

/**
 * Repository entry proposed for a URL alone (R7); name null when none can be derived.
 * In a documentation workspace the proposal is a source repository (own), else a reference.
 */
export function proposeRepository(
  url: string,
  branch: string,
  { documentation = false }: { documentation?: boolean } = {},
): ProposedRepository {
  return { name: deriveName(url), url, branch, role: documentation ? "own" : "reference" };
}

/** What each repository role lets the agent do; shown wherever a role is chosen. */
export const ROLE_EXPLANATIONS = Object.freeze({
  own: "source code you work on: the AI changes it, but only in separate working copies",
  reference: "read only: the AI can read it but never changes it",
});

export type RoleChangePlan = { name: string; role: Role; move: { from: string; to: string } | null; blocked: string | null };

/**
 * Plan changing the role of a listed repository between own and reference (D5, D6).
 * The clone moves between repos/ and refs/ only when it is clean and has no linked
 * worktrees and the target folder is free; otherwise the plan is blocked with the reason.
 * A repository without a clone has nothing to move.
 */
export function roleChangePlan(workspaceRoot: string, entry: RepositoryEntry, role: Role): RoleChangePlan {
  const plan: RoleChangePlan = { name: entry.name, role, move: null, blocked: null };
  if (!["own", "reference"].includes(role) || !["own", "reference"].includes(entry.role)) {
    plan.blocked = `${entry.name}: only own and reference repositories can change role`;
    return plan;
  }
  if (entry.role === role) {
    plan.blocked = `${entry.name} is already ${role}`;
    return plan;
  }
  const from = repositoryPath(workspaceRoot, entry);
  const to = repositoryPath(workspaceRoot, { ...entry, role });
  if (!existsSync(from)) return plan;
  if (from === to) return plan;
  const status = git(from, "status", "--porcelain");
  if (status.status !== 0) {
    plan.blocked = `${entry.name}: cannot read the working tree state of ${from}`;
    return plan;
  }
  if (status.stdout.trim()) {
    plan.blocked = `${entry.name}: ${from} has uncommitted changes; commit or discard them first`;
    return plan;
  }
  const trees = git(from, "worktree", "list", "--porcelain");
  const linked = trees.status === 0 ? trees.stdout.split("\n").filter((line) => line.startsWith("worktree ")).length - 1 : 0;
  if (linked > 0) {
    plan.blocked = `${entry.name}: ${from} has ${linked} linked worktree${linked === 1 ? "" : "s"}; remove them first`;
    return plan;
  }
  if (existsSync(to)) {
    plan.blocked = `${entry.name}: the target folder ${to} already exists`;
    return plan;
  }
  plan.move = { from, to };
  return plan;
}
