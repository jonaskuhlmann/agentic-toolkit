// Where the target state lives and how destinations are resolved without leaving the target root.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isWithin, resolveLoose } from "../profiles.ts";
import { InvalidRecord, UnsafePath } from "./errors.ts";

export const STATE_DIR = ".agentic-toolkit";
export const RECORD_PATH = `${STATE_DIR}/managed.json`;
export const LOCAL_PATH = `${STATE_DIR}/local.json`;

export function validatedRelativePath(value: unknown): string {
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

export function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Resolve a POSIX target-relative path below root, rejecting traversal and symlinks. */
export function resolveDestination(root: string, relative: string): string {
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

export function readCurrent(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null;
}
