// Managed-file ownership and write classification (ported from the removed Python managed_state.py).
// Target state lives in .agentic-toolkit/: managed.json (shared, versioned) and
// local.json (personal, Git-ignored). Every read fails closed on ambiguous input.
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

import { TOOLKIT_ROOT, isWithin, resolveLoose } from "./profiles.mjs";

export const STATE_DIR = ".agentic-toolkit";
export const RECORD_PATH = `${STATE_DIR}/managed.json`;
export const LOCAL_PATH = `${STATE_DIR}/local.json`;
export const STATE_PROFILE_ID = "agentic-toolkit";
export const SCHEMA_VERSION = 1;
export const TOOLKIT_VERSION = JSON.parse(readFileSync(join(TOOLKIT_ROOT, "package.json"), "utf8")).version;
export const WORKTREE_LOCATIONS = ["repo", "home", "custom", "workspace"];

export class ManagedStateError extends Error {
  constructor(message) {
    super(message);
    this.name = "ManagedStateError";
  }
}

/** An existing-file operation lacks a matching concrete approval. */
export class ApprovalRequired extends ManagedStateError {
  constructor(message) {
    super(message);
    this.name = "ApprovalRequired";
  }
}

/** A managed file has local bytes that conflict with its recorded output. */
export class ManagedConflict extends ManagedStateError {
  constructor(message) {
    super(message);
    this.name = "ManagedConflict";
  }
}

/** A destination escapes the target root or traverses a symlink. */
export class UnsafePath extends ManagedStateError {
  constructor(message) {
    super(message);
    this.name = "UnsafePath";
  }
}

/** The shared management record or local preferences are malformed or ambiguous. */
export class InvalidRecord extends ManagedStateError {
  constructor(message) {
    super(message);
    this.name = "InvalidRecord";
  }
}

export function sha256(content) {
  return createHash("sha256").update(content).digest("hex");
}

/** Hash-bound approval of one existing-file write. `before` is null for a missing file. */
export function approval(operation, destination, before, after) {
  return { operation, destination, before, after };
}

/** Hash-bound approval of one managed-file deletion. */
export function deletionApproval(operation, destination, before) {
  return { operation, destination, before };
}

/** Parse --approve-change PATH=BEFORE:AFTER values; "-" marks a missing before-hash. */
export function parseApprovals(values, operation) {
  const approvals = new Map();
  for (const value of values) {
    const equals = value.indexOf("=");
    const colon = equals < 0 ? -1 : value.indexOf(":", equals + 1);
    if (equals < 0 || colon < 0) throw new ManagedStateError(`invalid --approve-change value: ${value}`);
    const destination = value.slice(0, equals);
    const before = value.slice(equals + 1, colon);
    approvals.set(destination, approval(operation, destination, before === "-" ? null : before, value.slice(colon + 1)));
  }
  return approvals;
}

/** Parse --approve-delete PATH=SHA256 values. */
export function parseDeletionApprovals(values, operation) {
  const approvals = new Map();
  for (const value of values) {
    const equals = value.indexOf("=");
    if (equals < 0) throw new ManagedStateError(`invalid --approve-delete value: ${value}`);
    const destination = value.slice(0, equals);
    approvals.set(destination, deletionApproval(operation, destination, value.slice(equals + 1)));
  }
  return approvals;
}

function sameApproval(left, right) {
  return (
    left != null &&
    left.operation === right.operation &&
    left.destination === right.destination &&
    left.before === right.before &&
    left.after === right.after
  );
}

function sameDeletionApproval(left, right) {
  return (
    left != null &&
    left.operation === right.operation &&
    left.destination === right.destination &&
    left.before === right.before
  );
}

// ---------------------------------------------------------------------------
// Strict JSON: standard JSON.parse semantics plus rejection of duplicate keys.

export function parseJsonStrict(text) {
  let index = 0;
  const fail = (message) => {
    throw new SyntaxError(`${message} at position ${index}`);
  };
  const skip = () => {
    while (index < text.length && " \t\n\r".includes(text[index])) index += 1;
  };
  const parseString = () => {
    const start = index;
    index += 1;
    while (index < text.length && text[index] !== '"') {
      if (text[index] === "\\") index += 1;
      index += 1;
    }
    if (index >= text.length) fail("unterminated string");
    index += 1;
    return JSON.parse(text.slice(start, index));
  };
  const parseValue = () => {
    skip();
    const char = text[index];
    if (char === "{") {
      index += 1;
      const result = Object.create(null);
      const keys = new Set();
      skip();
      if (text[index] === "}") {
        index += 1;
        return { ...result };
      }
      for (;;) {
        skip();
        if (text[index] !== '"') fail("expected object key");
        const key = parseString();
        if (keys.has(key)) throw new InvalidRecord(`duplicate JSON key: ${key}`);
        keys.add(key);
        skip();
        if (text[index] !== ":") fail("expected ':'");
        index += 1;
        result[key] = parseValue();
        skip();
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        if (text[index] === "}") {
          index += 1;
          return { ...result };
        }
        fail("expected ',' or '}'");
      }
    }
    if (char === "[") {
      index += 1;
      const result = [];
      skip();
      if (text[index] === "]") {
        index += 1;
        return result;
      }
      for (;;) {
        result.push(parseValue());
        skip();
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        if (text[index] === "]") {
          index += 1;
          return result;
        }
        fail("expected ',' or ']'");
      }
    }
    if (char === '"') return parseString();
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(index));
    if (!match) fail("unexpected token");
    index += match[0].length;
    return JSON.parse(match[0]);
  };
  const value = parseValue();
  skip();
  if (index !== text.length) fail("unexpected trailing content");
  return value;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readJsonFile(path, label) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
    return parseJsonStrict(text);
  } catch (error) {
    if (error instanceof InvalidRecord) throw error;
    throw new InvalidRecord(`cannot read ${label}: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
// Paths

function validatedRelativePath(value) {
  if (typeof value !== "string" || !value || value.includes("\\")) {
    throw new InvalidRecord("managed paths must be nonempty POSIX relative paths");
  }
  if (value.split("/").some((part) => ["", ".", "..", ".git"].includes(part))) {
    throw new InvalidRecord(`managed path is unsafe: ${value}`);
  }
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value)) {
    throw new InvalidRecord(`managed path is absolute: ${value}`);
  }
  return value;
}

function isSymlink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Resolve a POSIX target-relative path below root, rejecting traversal and symlinks. */
export function resolveDestination(root, relative) {
  if (!relative || typeof relative !== "string" || relative.includes("\\")) {
    throw new UnsafePath(`invalid target-relative path: ${JSON.stringify(relative)}`);
  }
  const parts = relative.split("/");
  if (relative.startsWith("/") || /^[A-Za-z]:/.test(relative) || parts.some((part) => ["", ".", "..", ".git"].includes(part))) {
    throw new UnsafePath(`unsafe target-relative path: ${relative}`);
  }
  const base = resolveLoose(root);
  let path = base;
  for (const part of parts) {
    path = join(path, part);
    if (isSymlink(path)) {
      throw new UnsafePath(`symlink in destination path: ${relative}`);
    }
  }
  if (!isWithin(resolveLoose(path), base)) {
    throw new UnsafePath(`destination escapes target root: ${relative}`);
  }
  return path;
}

function readCurrent(path) {
  return existsSync(path) ? readFileSync(path) : null;
}

// ---------------------------------------------------------------------------
// Shared management record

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

// ---------------------------------------------------------------------------
// Personal preferences

/**
 * Load .agentic-toolkit/local.json. Allowed keys: nonempty `host`, `worktree_location`
 * (repo | home | custom | workspace), `worktree_base` (a nonempty path, or null unless
 * custom) and `workspace_root` (an absolute path, required for the workspace location).
 */
export function loadLocalPreferences(root) {
  const path = resolveDestination(root, LOCAL_PATH);
  if (!existsSync(path)) return {};
  if (!lstatSync(path).isFile()) throw new InvalidRecord("local preferences must be a regular file");
  const values = readJsonFile(path, "local preferences");
  if (!isObject(values)) throw new InvalidRecord("local preferences must be an object");
  const preferences = {};
  for (const [key, value] of Object.entries(values)) {
    const valid =
      key === "host" ? typeof value === "string" && value
        : key === "worktree_location" ? WORKTREE_LOCATIONS.includes(value)
          : key === "worktree_base" ? value === null || (typeof value === "string" && value)
            : key === "workspace_root" ? typeof value === "string" && isAbsolute(value)
              : false;
    if (!valid) {
      throw new InvalidRecord(
        "local preferences may contain only nonempty host, worktree_location (repo, home, custom or workspace), " +
          "worktree_base and absolute workspace_root values",
      );
    }
    preferences[key] = value;
  }
  if (preferences.worktree_location === "custom" && typeof preferences.worktree_base !== "string") {
    throw new InvalidRecord("custom worktree location requires a worktree_base path");
  }
  if (preferences.worktree_location === "workspace" && typeof preferences.workspace_root !== "string") {
    throw new InvalidRecord("workspace location requires a workspace_root path");
  }
  return preferences;
}

export function serializePreferences(preferences) {
  return Buffer.from(`${JSON.stringify(preferences, null, 2)}\n`, "utf8");
}

// ---------------------------------------------------------------------------
// Classification

/**
 * Classify one proposed write against the current bytes and the ownership record.
 * @returns {{destination: string, content: Buffer, before: Buffer|null, action: string}}
 */
export function classifyWrite(root, destination, proposed, record, operation, granted = null) {
  const relative = validatedRelativePath(destination);
  if (relative === LOCAL_PATH) {
    throw new UnsafePath("personal local settings cannot be managed as shared output");
  }
  const path = resolveDestination(root, relative);
  const current = readCurrent(path);
  const managed = record.get(relative);
  const proposedHash = sha256(proposed);
  const beforeHash = current === null ? null : sha256(current);
  const expected = approval(operation, relative, beforeHash, proposedHash);

  if (managed === undefined) {
    if (current === null) return { destination: relative, content: proposed, before: null, action: "create" };
    if (!sameApproval(granted, expected)) {
      throw new ApprovalRequired(`existing unowned file requires approval: ${relative}`);
    }
    return { destination: relative, content: proposed, before: current, action: current.equals(proposed) ? "adopt" : "update" };
  }
  if (typeof managed.output_sha256 !== "string") throw new InvalidRecord(`invalid ownership entry for ${relative}`);
  if (current === null) {
    throw new ManagedConflict(`managed file is missing; refusing to recreate without resolution: ${relative}`);
  }
  if (beforeHash === proposedHash) return { destination: relative, content: proposed, before: current, action: "unchanged" };
  if (beforeHash !== managed.output_sha256) {
    throw new ManagedConflict(`local changes conflict with the proposed update: ${relative}`);
  }
  if (!sameApproval(granted, expected)) {
    throw new ApprovalRequired(`managed-file diff requires approval: ${relative}`);
  }
  return { destination: relative, content: proposed, before: current, action: "update" };
}

/**
 * Classify removal of an obsolete managed file. Returns null when it is already gone.
 * @returns {{destination: string, before: Buffer}|null}
 */
export function classifyDeletion(root, destination, record, operation, granted = null) {
  const relative = validatedRelativePath(destination);
  const managed = record.get(relative);
  if (managed === undefined) throw new InvalidRecord(`unowned file is not a deletion candidate: ${relative}`);
  const path = resolveDestination(root, relative);
  if (!existsSync(path)) return null;
  const current = readFileSync(path);
  const currentHash = sha256(current);
  if (currentHash !== managed.output_sha256) {
    throw new ManagedConflict(`modified obsolete file requires manual resolution: ${relative}`);
  }
  if (!sameDeletionApproval(granted, deletionApproval(operation, relative, currentHash))) {
    throw new ApprovalRequired(`managed-file deletion requires separate approval: ${relative}`);
  }
  return { destination: relative, before: current };
}

// ---------------------------------------------------------------------------
// Application

/** Write bytes without following symlinks; verify the expected current bytes first. */
export function writeBytes(path, expected, content) {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const flags =
    expected === null
      ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow
      : constants.O_RDWR | noFollow;
  const descriptor = openSync(path, flags, 0o644);
  try {
    if (expected !== null) {
      const size = fstatSync(descriptor).size;
      const current = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const read = readSync(descriptor, current, offset, size - offset, offset);
        if (read === 0) break;
        offset += read;
      }
      if (!current.subarray(0, offset).equals(expected)) {
        throw new ManagedConflict(`file changed immediately before write: ${path}`);
      }
      ftruncateSync(descriptor, 0);
    }
    let written = 0;
    while (written < content.length) {
      written += writeSync(descriptor, content, written, content.length - written, written);
    }
  } finally {
    closeSync(descriptor);
  }
}

/** Apply a classified write after rechecking the previewed bytes. */
export function applyWrite(root, plan) {
  const path = resolveDestination(root, plan.destination);
  mkdirSync(dirname(path), { recursive: true });
  resolveDestination(root, plan.destination);
  if (isSymlink(path)) throw new UnsafePath(`destination became a symlink: ${plan.destination}`);
  const current = readCurrent(path);
  if (plan.action === "unchanged") {
    if (current === null || !current.equals(plan.content)) {
      throw new ManagedConflict(`file changed after preview: ${plan.destination}`);
    }
    return "unchanged";
  }
  const matches = current === null ? plan.before === null : plan.before !== null && current.equals(plan.before);
  if (!matches) throw new ManagedConflict(`file changed after preview: ${plan.destination}`);
  writeBytes(path, plan.before, plan.content);
  return plan.action;
}

/** Delete a classified obsolete file after rechecking the previewed bytes. */
export function applyDeletion(root, plan) {
  const path = resolveDestination(root, plan.destination);
  const current = existsSync(path) && lstatSync(path).isFile() ? readFileSync(path) : null;
  if (current === null || !current.equals(plan.before)) {
    throw new ManagedConflict(`file changed after deletion preview: ${plan.destination}`);
  }
  unlinkSync(path);
}
