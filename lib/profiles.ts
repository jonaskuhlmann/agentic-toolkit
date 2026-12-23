// Host profile loading and output collection (ported from the removed Python adapt.py).
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { isObject } from "../core/bin/shared/files.ts";
import { errorMessage } from "../core/bin/shared/errors.ts";
import { MODEL_TIERS, TOOL_GROUPS, isModelTier, isRoleFormat, isToolGroup, renderRole, roleExtension } from "./roles.ts";
import type { RoleFormat } from "./roles.ts";

export const TOOLKIT_ROOT = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
export const PROFILE_ROOT = join(TOOLKIT_ROOT, "profiles");

const EVIDENCE_FIELDS = ["url", "section", "verified_on", "access_limits"];

/** A skill or role of a profile: its name and its toolkit-relative source. */
export type SourceEntry = [name: string, source: string];

export type Profile = Readonly<{
  profileId: string;
  skillsDir: string;
  rolesDir: string;
  worktreesDir: string;
  skills: SourceEntry[];
  formatEvidence: unknown[];
  runtimeTested: boolean;
  optionalSkills: SourceEntry[];
  roles: SourceEntry[];
  roleFormat: RoleFormat;
  modelTiers: Readonly<Record<string, string>> | null;
  toolNames: Readonly<Record<string, readonly string[]>> | null;
}>;

export class ProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileError";
  }
}

/** Expand a leading ~ like Python's Path.expanduser(). */
export function expandHome(value: string): string {
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith(`~${sep}`)) return join(homedir(), value.slice(2));
  return value;
}

/** Resolve like Python's non-strict Path.resolve(): realpath of the existing part. */
export function resolveLoose(value: string): string {
  let current = resolve(value);
  const rest: string[] = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    rest.unshift(current.slice(parent.length).replace(/^[\\/]+/, ""));
    current = parent;
  }
  let real = current;
  try {
    real = realpathSync(current);
  } catch {
    // keep the lexical path when the existing prefix cannot be resolved
  }
  return rest.length ? join(real, ...rest) : real;
}

/** True when child equals parent or lies below it. */
export function isWithin(child: string, parent: string): boolean {
  if (child === parent) return true;
  const prefix = parent.endsWith(sep) ? parent : parent + sep;
  return child.startsWith(prefix);
}

/** Host ids with a profile definition, sorted; shown as choices in the host prompt. */
export function listHosts(): string[] {
  return readdirSync(PROFILE_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(PROFILE_ROOT, entry.name, "profile.json")))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Validate a profile's model_tiers map. Absent means roles inherit the session
 * model (null); present means every tier maps to a non-empty string, no extras.
 */
function parseModelTiers(value: unknown): Readonly<Record<string, string>> | null {
  if (value === undefined) return null;
  if (!isObject(value)) throw new ProfileError("model_tiers must map every model tier to a host model");
  const keys = Object.keys(value);
  const complete = keys.length === MODEL_TIERS.size && keys.every((key) => isModelTier(key));
  if (!complete) throw new ProfileError("model_tiers must map every model tier to a host model");
  const tiers: Record<string, string> = {};
  for (const tier of MODEL_TIERS) {
    const model = value[tier];
    if (typeof model !== "string" || !model.trim()) {
      throw new ProfileError("model_tiers must map every model tier to a host model");
    }
    tiers[tier] = model;
  }
  return Object.freeze(tiers);
}

function isToolList(names: unknown): names is string[] {
  return (
    Array.isArray(names) &&
    names.length > 0 &&
    names.every((tool) => typeof tool === "string" && tool.trim() && !tool.includes(",")) &&
    new Set(names).size === names.length
  );
}

/**
 * Validate a profile's tool_names map. Absent means roles get the host's
 * default tools (null); present means every tool group maps to a non-empty
 * list of non-empty, unique host tool names, no extras.
 */
function parseToolNames(value: unknown): Readonly<Record<string, readonly string[]>> | null {
  if (value === undefined) return null;
  const message = "tool_names must map every tool group to host tool names";
  if (!isObject(value)) throw new ProfileError(message);
  const keys = Object.keys(value);
  const complete = keys.length === TOOL_GROUPS.size && keys.every((key) => isToolGroup(key));
  if (!complete) throw new ProfileError(message);
  const toolNames: Record<string, readonly string[]> = {};
  for (const group of TOOL_GROUPS) {
    const names = value[group];
    if (!isToolList(names)) throw new ProfileError(message);
    toolNames[group] = Object.freeze([...names]);
  }
  return Object.freeze(toolNames);
}

export function loadProfile(host: string): Profile {
  const profilePath = join(PROFILE_ROOT, String(host), "profile.json");
  let values: unknown;
  try {
    values = JSON.parse(readFileSync(profilePath, "utf8"));
  } catch (error) {
    throw new ProfileError(`cannot load host profile ${host}: ${errorMessage(error)}`);
  }
  if (!isObject(values) || values.id !== host) {
    throw new ProfileError(`profile identity does not match ${host}`);
  }
  const skillsDir = values.skills_dir;
  const rolesDir = values.roles_dir;
  const worktreesDir = values.worktrees_dir;
  const skills = values.skills;
  const optionalSkills = values.optional_skills ?? [];
  const roles = values.roles ?? [];
  const roleFormat = values.role_format;
  const evidence = values.format_evidence;
  const modelTiers = parseModelTiers(values.model_tiers);
  const toolNames = parseToolNames(values.tool_names);
  if (typeof skillsDir !== "string" || typeof rolesDir !== "string") {
    throw new ProfileError("profile must define verified skill and role directories");
  }
  if (typeof worktreesDir !== "string" || !/^\.[a-z]+$/.test(worktreesDir)) {
    throw new ProfileError("profile must define a host worktrees directory");
  }
  if (!Array.isArray(skills) || skills.length === 0) {
    throw new ProfileError("profile has no enabled skills");
  }
  if (!Array.isArray(optionalSkills) || !Array.isArray(roles)) {
    throw new ProfileError("optional skills and roles must be lists");
  }
  if (!isRoleFormat(roleFormat)) {
    throw new ProfileError("profile has no verified role output format");
  }
  if (!Array.isArray(evidence) || evidence.length === 0) {
    throw new ProfileError("profile requires official format evidence before generation");
  }
  const parsedSkills: SourceEntry[] = [];
  const parsedOptionalSkills: SourceEntry[] = [];
  const destinations = new Set();
  for (const [entries, target] of [
    [skills, parsedSkills],
    [optionalSkills, parsedOptionalSkills],
  ]) {
    for (const skill of entries) {
      if (!isObject(skill) || typeof skill.name !== "string") {
        throw new ProfileError("profile skill entries require a name and source");
      }
      const { name, source } = skill;
      if (typeof source !== "string" || !source.startsWith("core/skills/")) {
        throw new ProfileError(`unsupported skill source for ${name}`);
      }
      const destination = `${skillsDir}/${name}`;
      if (destinations.has(destination)) {
        throw new ProfileError(`duplicate generated skill destination: ${destination}`);
      }
      destinations.add(destination);
      target.push([name, source]);
    }
  }
  const parsedRoles: SourceEntry[] = [];
  const roleDestinations = new Set();
  for (const role of roles) {
    if (!isObject(role) || typeof role.name !== "string") {
      throw new ProfileError("profile role entries require a name and source");
    }
    const { name, source } = role;
    if (typeof source !== "string" || !source.startsWith("core/agents/")) {
      throw new ProfileError(`unsupported role source for ${name}`);
    }
    const destination = `${rolesDir}/${name}${roleExtension(roleFormat)}`;
    if (roleDestinations.has(destination)) {
      throw new ProfileError(`duplicate generated role destination: ${destination}`);
    }
    roleDestinations.add(destination);
    parsedRoles.push([name, source]);
  }
  for (const item of evidence) {
    if (!isObject(item) || !EVIDENCE_FIELDS.every((field) => typeof item[field] === "string" && item[field])) {
      throw new ProfileError("format evidence requires URL, section, date, and access limits");
    }
  }
  return Object.freeze({
    profileId: host,
    skillsDir,
    rolesDir,
    worktreesDir,
    skills: parsedSkills,
    formatEvidence: evidence,
    runtimeTested: values.runtime_tested === true,
    optionalSkills: parsedOptionalSkills,
    roles: parsedRoles,
    roleFormat,
    modelTiers,
    toolNames,
  });
}

/** Resolve a toolkit-relative source and reject escapes from the toolkit tree. */
export function resolveToolkitSource(source: string, kind: string): string {
  const resolved = resolveLoose(join(TOOLKIT_ROOT, source));
  if (!isWithin(resolved, TOOLKIT_ROOT)) {
    throw new ProfileError(`${kind} source escapes toolkit core: ${source}`);
  }
  return resolved;
}

function compareParts(left: string, right: string): number {
  const a = left.split("/");
  const b = right.split("/");
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return a.length - b.length;
}

function listSourceFiles(sourceRoot: string): string[] {
  const files: string[] = [];
  const walk = (directory: string, prefix: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        throw new ProfileError(`symlink in generated source: ${absolute}`);
      }
      if (entry.isDirectory()) {
        walk(absolute, relative);
      } else if (entry.isFile()) {
        files.push(relative);
      }
    }
  };
  walk(sourceRoot, "");
  return files.sort(compareParts);
}

/** Collect generated outputs for a profile: Map of POSIX destination -> Buffer; optional names the selected optional skills. */
export function collectOutputs(profile: Profile, optional: Iterable<string> = []): Map<string, Buffer> {
  const optionalSources = new Map(profile.optionalSkills);
  const selected = [...new Set(optional)];
  const unknown = selected.filter((name) => !optionalSources.has(name)).sort();
  if (unknown.length) {
    throw new ProfileError(`unknown optional skills: ${unknown.join(", ")}`);
  }
  const outputs = new Map<string, Buffer>();
  const selectedOptional: SourceEntry[] = [];
  for (const name of selected.sort()) {
    const source = optionalSources.get(name);
    if (source !== undefined) selectedOptional.push([name, source]);
  }
  const selectedSkills = [...profile.skills, ...selectedOptional];
  for (const [name, source] of selectedSkills) {
    const sourceRoot = resolveToolkitSource(source, "skill");
    if (!existsSync(sourceRoot) || !lstatSync(sourceRoot).isDirectory()) {
      throw new ProfileError(`skill source directory is missing: ${source}`);
    }
    for (const relative of listSourceFiles(sourceRoot)) {
      const destination = `${profile.skillsDir}/${name}/${relative}`;
      if (outputs.has(destination)) {
        throw new ProfileError(`duplicate generated file: ${destination}`);
      }
      outputs.set(destination, readFileSync(join(sourceRoot, ...relative.split("/"))));
    }
  }
  for (const [name, source] of profile.roles) {
    const destination = `${profile.rolesDir}/${name}${roleExtension(profile.roleFormat)}`;
    if (outputs.has(destination)) {
      throw new ProfileError(`duplicate generated file: ${destination}`);
    }
    outputs.set(destination, renderRole(profile, name, source));
  }
  if (outputs.size === 0) {
    throw new ProfileError("profile produced an empty output set");
  }
  return outputs;
}
