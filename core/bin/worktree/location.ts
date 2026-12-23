import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { entryExists, isObject } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import { HOST_DIRS } from "../shared/team-settings.ts";
import { WorktreeError } from "./errors.ts";
import { readJson } from "./plan.ts";
import type { WorkspaceHandle } from "./siblings.ts";

export const LOCATIONS = ["repo", "home", "custom", "workspace"] as const;

export type Location = (typeof LOCATIONS)[number];
/** The personal .agentic-toolkit/local.json once its location is confirmed. */
export type Local = Record<string, unknown> & { worktree_location: Location };

export function isLocal(value: unknown): value is Local {
  const locations: readonly unknown[] = LOCATIONS;
  return isObject(value) && locations.includes(value.worktree_location);
}

export function loadLocation(root: string) {
  const path = join(root, ".agentic-toolkit", "local.json");
  if (!existsSync(path)) {
    throw new WorktreeError("no worktree location configured; rerun agentic-toolkit setup without --no-worktree");
  }
  const local = readJson(path, ".agentic-toolkit/local.json");
  if (!isLocal(local)) {
    throw new WorktreeError("no valid worktree_location in .agentic-toolkit/local.json; rerun agentic-toolkit setup without --no-worktree");
  }
  return local;
}

/**
 * The host: the team host from .agentic-toolkit/project.json when it exists, else the
 * personal host in local.json (1.1.0 installations). Returns the host and its source.
 */
export function loadHost(root: string, local: Local) {
  const project = loadProject(root);
  if (project === null) return { host: local.host, source: ".agentic-toolkit/local.json" };
  if (!isObject(project) || !Array.isArray(project.hosts) || project.hosts.length !== 1 || typeof project.hosts[0] !== "string") {
    throw new WorktreeError(".agentic-toolkit/project.json must list exactly one host in hosts");
  }
  return { host: project.hosts[0], source: ".agentic-toolkit/project.json" };
}

/** The team settings of .agentic-toolkit/project.json, or null when the file does not exist. */
export function loadProject(root: string) {
  const path = join(root, ".agentic-toolkit", "project.json");
  return existsSync(path) ? readJson(path, ".agentic-toolkit/project.json") : null;
}

/**
 * The own (code) repository that --repo names, with its main checkout: only in a
 * workspace whose Primary Repository is the documentation repository.
 */
export function codeRepository(workspace: WorkspaceHandle | null, name: string) {
  if (!workspace) throw new WorktreeError("--repo requires the workspace location (worktree_location workspace in .agentic-toolkit/local.json)");
  const { context } = workspace;
  if (context.self.role !== "documentation") {
    throw new WorktreeError(`--repo applies to a workspace with a documentation repository; ${context.self.name} is an own repository, run worktree.ts <slug> without --repo`);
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
    throw new WorktreeError(`--repo ${name}: no clone at ${entry.path}; run bun .agentic-toolkit/bin/workspace.ts sync`);
  }
  return { name, root: realpathSync(entry.path) };
}

/** Directory receiving <slug> worktrees; mirrors resolveLocation in lib/worktree-config.mjs. */
export function locationDir(root: string, local: Local, workspace: WorkspaceHandle | null = null, code: string | null = null) {
  if (local.worktree_location === "workspace") {
    if (!workspace) throw new WorktreeError("workspace location requires a workspace context");
    return join(workspace.context.workspaceRoot, "worktrees", code ?? workspace.context.self.name);
  }
  const repository = basename(root);
  if (local.worktree_location === "repo") {
    const { host, source } = loadHost(root, local);
    const hostDir = HOST_DIRS[String(host)];
    if (!hostDir) throw new WorktreeError(`unknown host in ${source}: ${host}`);
    return join(root, hostDir, "worktrees");
  }
  if (local.worktree_location === "home") return join(homedir(), ".agentic-toolkit", "workspaces", repository);
  if (typeof local.worktree_base !== "string" || !local.worktree_base) {
    throw new WorktreeError("custom worktree location requires worktree_base in .agentic-toolkit/local.json");
  }
  return join(local.worktree_base, repository);
}
