// The shared management record .agentic-toolkit/managed.json (versioned) and the content hash it stores.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TOOLKIT_ROOT } from "../profiles.ts";
import { InvalidRecord } from "./errors.ts";
import { RECORD_PATH, isSymlink, readCurrent, resolveDestination, validatedRelativePath } from "./paths.ts";
import { isObject, readJsonFile } from "./strict-json.ts";
import { writeBytes } from "./write-bytes.ts";

export const STATE_PROFILE_ID = "agentic-toolkit";
const SCHEMA_VERSION = 1;
export const TOOLKIT_VERSION = JSON.parse(readFileSync(join(TOOLKIT_ROOT, "package.json"), "utf8")).version;

export function sha256(content) {
  return createHash("sha256").update(content).digest("hex");
}

function validatedEntry(relative, entry) {
  if (!isObject(entry)) throw new InvalidRecord(`duplicate or invalid ownership entry: ${relative}`);
  const profileId = entry.profile_id;
  const digest = entry.output_sha256;
  if (typeof profileId !== "string" || !profileId) {
    throw new InvalidRecord(`missing profile id for ${relative}`);
  }
  if (typeof digest !== "string" || !/^[0-9a-fA-F]{64}$/.test(digest)) {
    throw new InvalidRecord(`invalid output hash for ${relative}`);
  }
  return { profile_id: profileId, output_sha256: digest };
}

/** Load and validate .agentic-toolkit/managed.json; return Map destination -> entry. */
export function loadRecord(root) {
  const recordPath = join(root, ...RECORD_PATH.split("/"));
  if (!existsSync(recordPath) && !isSymlink(recordPath)) return new Map();
  const stat = lstatSync(recordPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new InvalidRecord("management record must be a regular file");
  }
  const data = readJsonFile(recordPath, "management record");
  if (!isObject(data)) throw new InvalidRecord("management record must be an object");
  for (const key of Object.keys(data)) {
    if (!["schema_version", "toolkit_version", "files"].includes(key)) {
      throw new InvalidRecord(`unknown management record field: ${key}`);
    }
  }
  if (data.schema_version !== SCHEMA_VERSION) throw new InvalidRecord("unsupported management record schema");
  if (typeof data.toolkit_version !== "string" || !data.toolkit_version) {
    throw new InvalidRecord("management record requires a toolkit_version");
  }
  if (!isObject(data.files)) throw new InvalidRecord("management record files must be an object");
  const validated = new Map();
  for (const [path, entry] of Object.entries(data.files)) {
    const relative = validatedRelativePath(path);
    if (validated.has(relative)) throw new InvalidRecord(`duplicate or invalid ownership entry: ${relative}`);
    validated.set(relative, validatedEntry(relative, entry));
  }
  return validated;
}

/** Serialize a record (Map or object of destination -> entry) deterministically. */
export function serializeRecord(files) {
  const entries = files instanceof Map ? [...files] : Object.entries(files);
  const normalized = {};
  for (const [destination, entry] of entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const relative = validatedRelativePath(destination);
    normalized[relative] = validatedEntry(relative, entry);
  }
  const record = { schema_version: SCHEMA_VERSION, toolkit_version: TOOLKIT_VERSION, files: normalized };
  return Buffer.from(`${JSON.stringify(record, null, 2)}\n`, "utf8");
}

/** Write the shared record directly (used for partial-state recovery); return its bytes. */
export function saveRecord(root, files) {
  const content = serializeRecord(files);
  const path = resolveDestination(root, RECORD_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeBytes(path, readCurrent(path), content);
  return content;
}
