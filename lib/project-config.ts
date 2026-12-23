// Team settings of a documentation workspace (documentation-repo-team-setup-config,
// Phase 2): .agentic-toolkit/project.json holds the team's host, its optional skills
// and the task branch prefix. It is a managed, committed output like workspace.json;
// a joining member reads it instead of answering these questions again, so every
// member generates the same skills.
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { errorMessage } from "../core/bin/shared/errors.ts";
import { isObject } from "../core/bin/shared/files.ts";
import { validBranch } from "../core/bin/workspace.ts";
import { InvalidRecord } from "./state/errors.ts";
import { STATE_DIR } from "./state/paths.ts";
import { parseJsonStrict } from "./state/strict-json.ts";
import { listHosts, loadProfile } from "./profiles.ts";

export const PROJECT_CONFIG_PATH = `${STATE_DIR}/project.json`;
export const PROJECT_SCHEMA_VERSION = 1;
const PROJECT_KEYS = ["branch_prefix", "hosts", "schema_version", "skills"];

/** Team settings: the host, its selected optional skills and the task branch prefix. */
export type ProjectConfig = { schema_version: number; hosts: string[]; skills: string[]; branch_prefix: string };

/**
 * Validate a team settings object; return a normalized copy (skills sorted).
 * Exactly the keys schema_version (1), hosts (one known host), skills (unique
 * optional skills of that host's profile) and branch_prefix ("" or a prefix that
 * forms a valid branch name with a task slug).
 */
export function validateProject(value: unknown): ProjectConfig {
  if (!isObject(value)) throw new InvalidRecord("team settings must be an object");
  const keys = Object.keys(value).sort();
  if (keys.length !== PROJECT_KEYS.length || keys.some((key, index) => key !== PROJECT_KEYS[index])) {
    throw new InvalidRecord(`team settings require exactly the fields ${PROJECT_KEYS.join(", ")}`);
  }
  if (value.schema_version !== PROJECT_SCHEMA_VERSION) {
    throw new InvalidRecord(`team settings schema_version must be ${PROJECT_SCHEMA_VERSION}`);
  }
  const hosts = listHosts();
  const hostsMessage = `team settings hosts must list exactly one host (one of ${hosts.join(", ")})`;
  if (!Array.isArray(value.hosts) || value.hosts.length !== 1) throw new InvalidRecord(hostsMessage);
  const host: unknown = value.hosts[0];
  if (typeof host !== "string" || !hosts.includes(host)) throw new InvalidRecord(hostsMessage);
  if (!Array.isArray(value.skills) || !value.skills.every((name): name is string => typeof name === "string" && name !== "")) {
    throw new InvalidRecord("team settings skills must be a list of optional skill names");
  }
  if (new Set(value.skills).size !== value.skills.length) throw new InvalidRecord("team settings skills must be unique");
  const optional = new Set(loadProfile(host).optionalSkills.map(([name]) => name));
  const unknown = value.skills.filter((name) => !optional.has(name)).sort();
  if (unknown.length) throw new InvalidRecord(`team settings list unknown optional skills for ${host}: ${unknown.join(", ")}`);
  const prefix = value.branch_prefix;
  if (typeof prefix !== "string" || (prefix && !validBranch(`${prefix}task`))) {
    throw new InvalidRecord("team settings branch_prefix must be empty or form a valid branch name with a task slug");
  }
  return { schema_version: PROJECT_SCHEMA_VERSION, hosts: [host], skills: [...value.skills].sort(), branch_prefix: prefix };
}

export function serializeProject(config: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(validateProject(config), null, 2)}\n`, "utf8");
}

/**
 * Read the committed team settings, or null when absent. Fails closed (InvalidRecord)
 * when the file is no regular file, malformed JSON or invalid.
 */
export function readProject(root: string): ProjectConfig | null {
  const path = join(root, ...PROJECT_CONFIG_PATH.split("/"));
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new InvalidRecord(`${PROJECT_CONFIG_PATH} must be a regular file`);
  let parsed;
  try {
    parsed = parseJsonStrict(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)));
  } catch (error) {
    if (error instanceof InvalidRecord) throw new InvalidRecord(`${PROJECT_CONFIG_PATH}: ${error.message}`);
    throw new InvalidRecord(`cannot read ${PROJECT_CONFIG_PATH}: ${errorMessage(error)}`);
  }
  try {
    return validateProject(parsed);
  } catch (error) {
    if (error instanceof InvalidRecord) throw new InvalidRecord(`${PROJECT_CONFIG_PATH}: ${error.message}`);
    throw error;
  }
}

/**
 * The team settings for a host and its selected optional skills; the branch prefix
 * of the previous settings is kept (empty on first setup).
 */
export function projectFor(host: string, skills: Iterable<string>, previous: ProjectConfig | null = null): ProjectConfig {
  return validateProject({
    schema_version: PROJECT_SCHEMA_VERSION,
    hosts: [host],
    skills: [...new Set(skills)],
    branch_prefix: previous?.branch_prefix ?? "",
  });
}

/** Managed (shared) target file holding the team settings. */
export function projectOutputs(config: unknown): Map<string, Buffer> {
  return new Map([[PROJECT_CONFIG_PATH, serializeProject(config)]]);
}
