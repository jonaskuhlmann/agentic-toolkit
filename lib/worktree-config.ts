// Worktree location and bootstrap configuration for the optional setup-worktree workflow.
// Setup only proposes, confirms and writes configuration; it never runs bootstrap
// commands or creates a worktree. The installed script is core/bin/worktree.ts.
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { errorMessage } from "../core/bin/shared/errors.ts";
import { isObject } from "../core/bin/shared/files.ts";
import { isTracked } from "./git.ts";
import type { Profile } from "./profiles.ts";
import { InvalidRecord } from "./state/errors.ts";
import { STATE_DIR } from "./state/paths.ts";
import { WORKTREE_LOCATIONS } from "./state/preferences.ts";
import type { WorktreeLocation } from "./state/preferences.ts";
import { parseJsonStrict } from "./state/strict-json.ts";
import { scriptOutputs } from "./script-files.ts";

export const WORKTREE_SKILL = "setup-worktree";
export const WORKTREE_CONFIG_PATH = `${STATE_DIR}/worktree.json`;
/**
 * Bootstrap steps of each own (code) repository of a documentation workspace, kept in
 * the documentation repository: same schema and validator as worktree.json.
 */
export const WORKTREE_REPOS_DIR = `${STATE_DIR}/worktree-repos`;
export const WORKTREE_REPOS_PATTERN = `${WORKTREE_REPOS_DIR}/*.json`;
export const repoBootstrapPath = (name: string) => `${WORKTREE_REPOS_DIR}/${name}.json`;
export const WORKTREE_SCRIPT_PATH = `${STATE_DIR}/bin/worktree.ts`;
export const WORKTREE_IGNORE_CONTENT = Buffer.from("*\n", "ascii");
export { WORKTREE_LOCATIONS };

/** Bootstrap steps of a repository: files to copy into a new worktree and commands to run there. */
export type Bootstrap = { copy: string[]; commands: string[] };

// Lockfile -> proposed install command, in detection order (PRD R8).
export const LOCKFILE_COMMANDS: [lockfile: string, command: string][] = [
  ["bun.lock", "bun install"],
  ["bun.lockb", "bun install"],
  ["package-lock.json", "npm ci"],
  ["pnpm-lock.yaml", "pnpm install"],
  ["yarn.lock", "yarn install"],
  ["uv.lock", "uv sync"],
];

/** Target-relative path of the self-ignoring worktree directory's .gitignore (repo location). */
export function worktreeIgnorePath(profile: Profile): string {
  return `${profile.worktreesDir}/worktrees/.gitignore`;
}

/**
 * Propose bootstrap steps from repository evidence: one install command per detected
 * lockfile and every untracked top-level `.env*` file (tracked files already exist in
 * a new worktree). The result is only a proposal; nothing is stored without confirmation.
 */
export function detectBootstrap(root: string): Bootstrap {
  const commands: string[] = [];
  for (const [lockfile, command] of LOCKFILE_COMMANDS) {
    const path = join(root, lockfile);
    if (existsSync(path) && lstatSync(path).isFile() && !commands.includes(command)) commands.push(command);
  }
  const copy = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^\.env(?:\..+)?$/.test(entry.name))
    .map((entry) => entry.name)
    .filter((name) => !isTracked(root, name))
    .sort();
  return { copy, commands };
}

function validCopyPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.includes("\\") &&
    !value.startsWith("/") &&
    !/^[A-Za-z]:/.test(value) &&
    !value.split("/").some((part) => ["", ".", "..", ".git"].includes(part))
  );
}

function validCommand(command: unknown): command is string {
  return typeof command === "string" && command.trim() !== "" && !/[\r\n]/.test(command);
}

/** Validate a bootstrap configuration object; return a normalized copy. */
export function validateBootstrap(value: unknown): Bootstrap {
  if (!isObject(value)) {
    throw new InvalidRecord("worktree configuration must be an object");
  }
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== "commands" || keys[1] !== "copy") {
    throw new InvalidRecord("worktree configuration requires exactly the fields copy and commands");
  }
  if (!Array.isArray(value.copy) || !value.copy.every(validCopyPath)) {
    throw new InvalidRecord("worktree copy entries must be relative POSIX file paths inside the repository");
  }
  if (!Array.isArray(value.commands) || !value.commands.every(validCommand)) {
    throw new InvalidRecord("worktree commands must be nonempty single-line strings");
  }
  if (new Set(value.copy).size !== value.copy.length) {
    throw new InvalidRecord("worktree copy entries must be unique");
  }
  return { copy: [...value.copy], commands: value.commands.map((command) => command.trim()) };
}

export function serializeBootstrap(config: unknown): Buffer {
  const { copy, commands } = validateBootstrap(config);
  return Buffer.from(`${JSON.stringify({ copy, commands }, null, 2)}\n`, "utf8");
}

/**
 * Read the existing shared worktree.json (or another bootstrap file such as a
 * repository's worktree-repos/<name>.json), or null when absent. Fails closed when malformed.
 */
export function readBootstrap(root: string, relativePath = WORKTREE_CONFIG_PATH): Bootstrap | null {
  const path = join(root, ...relativePath.split("/"));
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return null;
  }
  const label = relativePath === WORKTREE_CONFIG_PATH ? "worktree configuration" : relativePath;
  if (stat.isSymbolicLink() || !stat.isFile()) throw new InvalidRecord(`${label} must be a regular file`);
  let parsed;
  try {
    parsed = parseJsonStrict(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)));
  } catch (error) {
    if (error instanceof InvalidRecord) throw error;
    throw new InvalidRecord(`cannot read ${label}: ${errorMessage(error)}`);
  }
  try {
    return validateBootstrap(parsed);
  } catch (error) {
    if (error instanceof InvalidRecord && relativePath !== WORKTREE_CONFIG_PATH) throw new InvalidRecord(`${relativePath}: ${error.message}`);
    throw error;
  }
}

/** Every existing per-repository bootstrap file, by repository name (no folder: empty). */
export function readRepoBootstraps(root: string): Map<string, Bootstrap | null> {
  let names: string[];
  try {
    names = readdirSync(join(root, ...WORKTREE_REPOS_DIR.split("/")));
  } catch {
    return new Map();
  }
  const configs = new Map<string, Bootstrap | null>();
  for (const file of names.filter((name) => name.endsWith(".json") && name.length > ".json".length).sort()) {
    const name = file.slice(0, -".json".length);
    configs.set(name, readBootstrap(root, repoBootstrapPath(name)));
  }
  return configs;
}

export type LocationOptions = {
  /** Main working-tree root. */
  root: string;
  /** Host directory such as .claude. */
  worktreesDir: string;
  location: WorktreeLocation;
  /** Custom base or workspace root (absolute). */
  base?: string | null;
  /** Home directory (defaults to the OS home). */
  home?: string;
  /** Repository name (defaults to the root's basename; for the workspace location the name listed in workspace.json). */
  repository?: string;
};

/**
 * Directory that receives `<slug>` worktrees for a location choice. Mirrors the
 * resolution in core/bin/worktree.ts (kept self-contained; tests compare both).
 */
export function resolveLocation({
  root,
  worktreesDir,
  location,
  base = null,
  home = homedir(),
  repository = basename(root),
}: LocationOptions): string {
  if (location === "repo") return join(root, worktreesDir, "worktrees");
  if (location === "home") return join(home, ".agentic-toolkit", "workspaces", repository);
  if (location === "custom") {
    if (!base) throw new InvalidRecord("custom worktree location requires a worktree base");
    return join(base, repository);
  }
  if (location === "workspace") {
    if (!base) throw new InvalidRecord("workspace worktree location requires a workspace root");
    return join(base, "worktrees", repository);
  }
  throw new InvalidRecord(`unknown worktree location: ${location}`);
}

/** Managed (shared) per-repository bootstrap files of a documentation workspace. */
export function repoBootstrapOutputs(configs: Map<string, unknown>): Map<string, Buffer> {
  return new Map([...configs].map(([name, config]) => [repoBootstrapPath(name), serializeBootstrap(config)]));
}

/** Managed (shared) target files added by the optional worktree workflow. */
export function worktreeOutputs(config: Bootstrap): Map<string, Buffer> {
  return new Map([
    [WORKTREE_CONFIG_PATH, serializeBootstrap(config)],
    ...scriptOutputs("worktree"),
  ]);
}

export function describeBootstrap(config: Bootstrap): string {
  const list = (items: string[]) => (items.length ? items.join(", ") : "(none)");
  return `  copy: ${list(config.copy)}\n  commands: ${list(config.commands)}\n`;
}
