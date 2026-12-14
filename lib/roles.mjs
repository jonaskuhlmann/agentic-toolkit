// Role rendering for Claude Code, Copilot in VS Code and Codex TOML
// (ported from the removed Python adapt.py).
// Helpers reproduce the Python string and JSON behavior that the generated
// bytes depend on, so output stays byte-identical to the Python baseline.
import { existsSync, lstatSync, readFileSync } from "node:fs";

import { ProfileError, resolveToolkitSource } from "./profiles.mjs";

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
export const MODEL_TIERS = new Set(["fast", "standard"]);
// Host-neutral tool groups a core role may declare in its tool_access metadata.
// A host profile either maps every group to host tool names or has no map; a
// role then gets the host's default tools.
export const TOOL_GROUPS = new Set(["read", "search", "shell", "edit", "web", "todo", "skill"]);
const ROLE_METADATA_KEYS = new Set(["name", "description", "model_tier", "tool_access"]);

export function roleExtension(roleFormat) {
  if (roleFormat === "codex-toml") return ".toml";
  if (roleFormat === "copilot-agent") return ".agent.md";
  return ".md";
}

const pyLstrip = (text) => text.replace(LEADING_WS, "");
const pyRstrip = (text) => text.replace(TRAILING_WS, "");
const pyStrip = (text) => pyRstrip(pyLstrip(text));

/** Python str.split() without arguments. */
function pySplitWhitespace(text) {
  return text.split(WS_RUN).filter((part) => part !== "");
}

/** Python str.splitlines() without keepends. */
function pySplitlines(text) {
  if (text === "") return [];
  const lines = text.split(PY_LINE_BREAK);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Python str.split(separator, maxsplit). */
function pySplit(text, separator, maxsplit) {
  const parts = [];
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
export function pyJsonDumps(value) {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Python Path.read_text(encoding="utf-8"): strict UTF-8, BOM kept, universal newlines. */
export function readTextLikePython(path) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  return decoder.decode(readFileSync(path)).replace(/\r\n?/g, "\n");
}

function parseJson(value) {
  return JSON.parse(value);
}

/**
 * Return [description, body, tier, tools] for a role source text; tier and
 * tools are null when undeclared.
 */
export function roleContent(text, name) {
  let description;
  let body;
  let tier = null;
  let tools = null;
  if (text.startsWith("---\n")) {
    const parts = pySplit(text, "---\n", 2);
    if (parts.length !== 3) {
      throw new ProfileError(`invalid role metadata: ${name}`);
    }
    let metadata;
    let roleName;
    try {
      metadata = new Map();
      for (const line of pySplitlines(pyStrip(parts[1]))) {
        const pair = pySplit(line, ": ", 1);
        if (pair.length !== 2) throw new Error("metadata line is not a key/value pair");
        metadata.set(pair[0], pair[1]);
      }
      if (!metadata.has("name") || !metadata.has("description")) throw new Error("missing metadata key");
      roleName = parseJson(metadata.get("name"));
      description = parseJson(metadata.get("description"));
      if (metadata.has("model_tier")) tier = parseJson(metadata.get("model_tier"));
      if (metadata.has("tool_access")) tools = parseJson(metadata.get("tool_access"));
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
    if (metadata.has("model_tier") && !MODEL_TIERS.has(tier)) {
      throw new ProfileError(`unknown model tier: ${name}`);
    }
    if (
      metadata.has("tool_access") &&
      (!Array.isArray(tools) ||
        tools.length === 0 ||
        new Set(tools).size !== tools.length ||
        !tools.every((group) => TOOL_GROUPS.has(group)))
    ) {
      throw new ProfileError(`invalid tool access: ${name}`);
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
  if (!description || !pyStrip(body)) {
    throw new ProfileError(`role has no description or body: ${name}`);
  }
  return [description, body, tier, tools];
}

/**
 * Render one role file for the profile's host format.
 * @returns {Buffer}
 */
export function renderRole(profile, name, source) {
  const sourcePath = resolveToolkitSource(source, "role");
  if (!existsSync(sourcePath) || !lstatSync(sourcePath).isFile()) {
    throw new ProfileError(`role source is missing: ${source}`);
  }
  let text;
  try {
    text = readTextLikePython(sourcePath);
  } catch (error) {
    throw new ProfileError(`cannot read role source ${source}: ${error.message}`);
  }
  const [description, body, tier, toolAccess] = roleContent(text, name);
  // Only Markdown role formats carry model and tools lines in this version; a
  // profile without a tier map leaves every role on the session model, and one
  // without a tool map leaves every role on the host's default tools.
  const model = tier !== null && profile.modelTiers ? profile.modelTiers[tier] : null;
  const tools = toolAccess !== null && profile.toolNames ? toolAccess.flatMap((group) => profile.toolNames[group]) : null;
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
