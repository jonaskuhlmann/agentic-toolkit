// Host profile loading and output collection (ported from the removed Python adapt.py).
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { MODEL_TIERS, TOOL_GROUPS, renderRole, roleExtension } from "./roles.mjs";

export const TOOLKIT_ROOT = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
export const PROFILE_ROOT = join(TOOLKIT_ROOT, "profiles");

const ROLE_FORMATS = new Set(["claude-agent", "copilot-agent", "codex-toml"]);
const EVIDENCE_FIELDS = ["url", "section", "verified_on", "access_limits"];

export class ProfileError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProfileError";
  }
}

/** Expand a leading ~ like Python's Path.expanduser(). */
export function expandHome(value) {
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith(`~${sep}`)) return join(homedir(), value.slice(2));
  return value;
}

/** Resolve like Python's non-strict Path.resolve(): realpath of the existing part. */
export function resolveLoose(value) {
  let current = resolve(value);
  const rest = [];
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
export function isWithin(child, parent) {
  if (child === parent) return true;
  const prefix = parent.endsWith(sep) ? parent : parent + sep;
  return child.startsWith(prefix);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Host ids with a profile definition, sorted; shown as choices in the host prompt. */
export function listHosts() {
  return readdirSync(PROFILE_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(PROFILE_ROOT, entry.name, "profile.json")))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Validate a profile's model_tiers map. Absent means roles inherit the session
 * model (null); present means every tier maps to a non-empty string, no extras.
 */
function parseModelTiers(value) {
  if (value === undefined) return null;
  if (!isObject(value)) throw new ProfileError("model_tiers must map every model tier to a host model");
  const keys = Object.keys(value);
  const complete = keys.length === MODEL_TIERS.size && keys.every((key) => MODEL_TIERS.has(key));
  if (!complete || !keys.every((key) => typeof value[key] === "string" && value[key].trim())) {
    throw new ProfileError("model_tiers must map every model tier to a host model");
  }
  return Object.freeze(Object.fromEntries([...MODEL_TIERS].map((tier) => [tier, value[tier]])));
}

/**
 * Validate a profile's tool_names map. Absent means roles get the host's
 * default tools (null); present means every tool group maps to a non-empty
 * list of non-empty, unique host tool names, no extras.
 */
function parseToolNames(value) {
  if (value === undefined) return null;
  const message = "tool_names must map every tool group to host tool names";
  if (!isObject(value)) throw new ProfileError(message);
  const keys = Object.keys(value);
  const complete = keys.length === TOOL_GROUPS.size && keys.every((key) => TOOL_GROUPS.has(key));
  const valid = (names) =>
    Array.isArray(names) &&
    names.length > 0 &&
    names.every((tool) => typeof tool === "string" && tool.trim() && !tool.includes(",")) &&
    new Set(names).size === names.length;
  if (!complete || !keys.every((key) => valid(value[key]))) throw new ProfileError(message);
  return Object.freeze(Object.fromEntries([...TOOL_GROUPS].map((group) => [group, Object.freeze([...value[group]])])));
}

export function loadProfile(host) {
  const profilePath = join(PROFILE_ROOT, String(host), "profile.json");
  let values;
  try {
    values = JSON.parse(readFileSync(profilePath, "utf8"));
  } catch (error) {
    throw new ProfileError(`cannot load host profile ${host}: ${error.message}`);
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
  if (!ROLE_FORMATS.has(roleFormat)) {
    throw new ProfileError("profile has no verified role output format");
  }
  if (!Array.isArray(evidence) || evidence.length === 0) {
    throw new ProfileError("profile requires official format evidence before generation");
  }
  const parsedSkills = [];
  const parsedOptionalSkills = [];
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
  const parsedRoles = [];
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
export function resolveToolkitSource(source, kind) {
  const resolved = resolveLoose(join(TOOLKIT_ROOT, source));
  if (!isWithin(resolved, TOOLKIT_ROOT)) {
    throw new ProfileError(`${kind} source escapes toolkit core: ${source}`);
  }
  return resolved;
}

function compareParts(left, right) {
  const a = left.split("/");
  const b = right.split("/");
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return a.length - b.length;
}

function listSourceFiles(sourceRoot) {
  const files = [];
  const walk = (directory, prefix) => {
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

/**
 * Collect generated outputs for a profile: Map of POSIX destination -> Buffer.
 * @param {ReturnType<typeof loadProfile>} profile
 * @param {Iterable<string>} optional selected optional skill names
 */
export function collectOutputs(profile, optional = []) {
  const optionalSources = new Map(profile.optionalSkills);
  const selected = [...new Set(optional)];
  const unknown = selected.filter((name) => !optionalSources.has(name)).sort();
  if (unknown.length) {
    throw new ProfileError(`unknown optional skills: ${unknown.join(", ")}`);
  }
  const outputs = new Map();
  const selectedSkills = [...profile.skills, ...selected.sort().map((name) => [name, optionalSources.get(name)])];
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
