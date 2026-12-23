// Role rendering for Claude Code, Copilot in VS Code and Codex TOML
// (ported from the removed Python adapt.py).
// Helpers reproduce the Python string and JSON behavior that the generated
// bytes depend on, so output stays byte-identical to the Python baseline.
import { existsSync, lstatSync, readFileSync } from "node:fs";

import { ProfileError, resolveToolkitSource } from "./profiles.ts";
import type { Profile } from "./profiles.ts";
import { errorMessage } from "../core/bin/shared/errors.ts";

// Characters for which Python's str.isspace() is true.
const PY_WHITESPACE =
  "\t\n\u000b\u000c\r\u001c\u001d\u001e\u001f \u0085\u00a0\u1680" +
  "\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a" +
  "\u2028\u2029\u202f\u205f\u3000";
const PY_WS_CLASS = `[${PY_WHITESPACE}]`;
const LEADING_WS = new RegExp(`^${PY_WS_CLASS}+`, "u");
const TRAILING_WS = new RegExp(`${PY_WS_CLASS}+$`, "u");
const WS_RUN = new RegExp(`${PY_WS_CLASS}+`, "u");
// Line boundaries of Python's str.splitlines().
const PY_LINE_BREAK = /\r\n|[\n\r\u000b\u000c\u001c\u001d\u001e\u0085\u2028\u2029]/u;

// Host-neutral model tiers a core role may declare in its model_tier metadata.
// Each host profile maps every tier to a host model value, or has no map at all.
const MODEL_TIER_NAMES = ["fast", "standard"] as const;
export type ModelTier = (typeof MODEL_TIER_NAMES)[number];
export const MODEL_TIERS: ReadonlySet<ModelTier> = new Set(MODEL_TIER_NAMES);

export function isModelTier(value: unknown): value is ModelTier {
  return MODEL_TIER_NAMES.some((tier) => tier === value);
}
// Host-neutral tool groups a core role may declare in its tool_access metadata.
// A host profile either maps every group to host tool names or has no map; a
// role then gets the host's default tools.
const TOOL_GROUP_NAMES = ["read", "search", "shell", "edit", "web", "todo", "skill"] as const;
export type ToolGroup = (typeof TOOL_GROUP_NAMES)[number];
export const TOOL_GROUPS: ReadonlySet<ToolGroup> = new Set(TOOL_GROUP_NAMES);
const ROLE_METADATA_KEYS = new Set(["name", "description", "model_tier", "tool_access"]);

export function isToolGroup(value: unknown): value is ToolGroup {
  return TOOL_GROUP_NAMES.some((group) => group === value);
}

const ROLE_FORMATS = ["claude-agent", "copilot-agent", "codex-toml"] as const;
export type RoleFormat = (typeof ROLE_FORMATS)[number];

export function isRoleFormat(value: unknown): value is RoleFormat {
  return ROLE_FORMATS.some((format) => format === value);
}

export function roleExtension(roleFormat: RoleFormat): string {
  if (roleFormat === "codex-toml") return ".toml";
  if (roleFormat === "copilot-agent") return ".agent.md";
  return ".md";
}

const pyLstrip = (text: string) => text.replace(LEADING_WS, "");
const pyRstrip = (text: string) => text.replace(TRAILING_WS, "");
const pyStrip = (text: string) => pyRstrip(pyLstrip(text));

/** Python str.split() without arguments. */
function pySplitWhitespace(text: string): string[] {
  return text.split(WS_RUN).filter((part) => part !== "");
}

/** Python str.splitlines() without keepends. */
function pySplitlines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(PY_LINE_BREAK);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Python str.split(separator, maxsplit). */
function pySplit(text: string, separator: string, maxsplit: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (parts.length < maxsplit) {
    const index = rest.indexOf(separator);
    if (index < 0) break;
    parts.push(rest.slice(0, index));
    rest = rest.slice(index + separator.length);
  }
  parts.push(rest);
  return parts;
}

/** Python json.dumps(value) with default ensure_ascii=True. */
export function pyJsonDumps(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Python Path.read_text(encoding="utf-8"): strict UTF-8, BOM kept, universal newlines. */
export function readTextLikePython(path: string): string {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  return decoder.decode(readFileSync(path)).replace(/\r\n?/g, "\n");
}

function parseJson(value: string): unknown {
  return JSON.parse(value);
}

/** The unique tool groups of a parsed tool_access value; null when it is no such list. */
function toolGroups(value: unknown): ToolGroup[] | null {
  if (!Array.isArray(value) || value.length === 0 || new Set(value).size !== value.length) return null;
  const groups = value.filter(isToolGroup);
  return groups.length === value.length ? groups : null;
}

export type RoleParts = [description: string, body: string, tier: ModelTier | null, tools: ToolGroup[] | null];

/**
 * Return [description, body, tier, tools] for a role source text; tier and
 * tools are null when undeclared.
 */
export function roleContent(text: string, name: string): RoleParts {
  let description: unknown;
  let body: string;
  let tier: ModelTier | null = null;
  let tools: ToolGroup[] | null = null;
  if (text.startsWith("---\n")) {
    const parts = pySplit(text, "---\n", 2);
    if (parts.length !== 3) {
      throw new ProfileError(`invalid role metadata: ${name}`);
    }
    let metadata: Map<string, string>;
    let roleName: unknown;
    let rawTier: unknown = null;
    let rawTools: unknown = null;
    try {
      metadata = new Map();
      for (const line of pySplitlines(pyStrip(parts[1]))) {
        const pair = pySplit(line, ": ", 1);
        if (pair.length !== 2) throw new Error("metadata line is not a key/value pair");
        metadata.set(pair[0], pair[1]);
      }
      const nameText = metadata.get("name");
      const descriptionText = metadata.get("description");
      if (nameText === undefined || descriptionText === undefined) throw new Error("missing metadata key");
      roleName = parseJson(nameText);
      description = parseJson(descriptionText);
      const tierText = metadata.get("model_tier");
      if (tierText !== undefined) rawTier = parseJson(tierText);
      const toolsText = metadata.get("tool_access");
      if (toolsText !== undefined) rawTools = parseJson(toolsText);
    } catch {
      throw new ProfileError(`invalid role metadata: ${name}`);
    }
    if (
      [...metadata.keys()].some((key) => !ROLE_METADATA_KEYS.has(key)) ||
      roleName !== name ||
      typeof description !== "string" ||
      !pyStrip(description)
    ) {
      throw new ProfileError(`invalid role identity or description: ${name}`);
    }
    if (metadata.has("model_tier")) {
      if (!isModelTier(rawTier)) throw new ProfileError(`unknown model tier: ${name}`);
      tier = rawTier;
    }
    if (metadata.has("tool_access")) {
      tools = toolGroups(rawTools);
      if (tools === null) throw new ProfileError(`invalid tool access: ${name}`);
    }
    body = pyRstrip(pyLstrip(parts[2])) + "\n";
  } else {
    body = pyRstrip(text) + "\n";
    if (!body.includes("## Purpose\n")) {
      throw new ProfileError(`role has no description metadata: ${name}`);
    }
    const purpose = pySplit(pySplit(body, "## Purpose\n", 1)[1], "\n## ", 1)[0];
    description = pySplitWhitespace(purpose).join(" ");
  }
  if (typeof description !== "string" || !description || !pyStrip(body)) {
    throw new ProfileError(`role has no description or body: ${name}`);
  }
  return [description, body, tier, tools];
}

/** Render one role file for the profile's host format. */
export function renderRole(profile: Profile, name: string, source: string): Buffer {
  const sourcePath = resolveToolkitSource(source, "role");
  if (!existsSync(sourcePath) || !lstatSync(sourcePath).isFile()) {
    throw new ProfileError(`role source is missing: ${source}`);
  }
  let text;
  try {
    text = readTextLikePython(sourcePath);
  } catch (error) {
    throw new ProfileError(`cannot read role source ${source}: ${errorMessage(error)}`);
  }
  const [description, body, tier, toolAccess] = roleContent(text, name);
  // Only Markdown role formats carry model and tools lines in this version; a
  // profile without a tier map leaves every role on the session model, and one
  // without a tool map leaves every role on the host's default tools.
  const { modelTiers, toolNames } = profile;
  const model = tier !== null && modelTiers ? modelTiers[tier] : null;
  const tools = toolAccess !== null && toolNames ? toolAccess.flatMap((group) => toolNames[group]) : null;
  if (profile.roleFormat === "codex-toml") {
    const instructions = body.includes("'''") ? pyJsonDumps(body) : `'''\n${body}'''`;
    return Buffer.from(
      `name = ${pyJsonDumps(name)}\n` +
        `description = ${pyJsonDumps(description)}\n` +
        `developer_instructions = ${instructions}\n`,
      "utf8",
    );
  }
  return Buffer.from(
    "---\n" +
      `name: ${pyJsonDumps(name)}\n` +
      `description: ${pyJsonDumps(description)}\n` +
      (tools ? `tools: ${pyJsonDumps(tools.join(", "))}\n` : "") +
      (model ? `model: ${pyJsonDumps(model)}\n` : "") +
      "---\n\n" +
      body,
    "utf8",
  );
}
