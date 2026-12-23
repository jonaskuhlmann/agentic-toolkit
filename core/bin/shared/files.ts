import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

export function entryExists(path: string) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export const toPosix = (path: string) => path.split(sep).join("/");

export function realOrSelf(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export function isRegularFile(path: string) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

export function within(child: string, parent: string) {
  const rest = relative(parent, child);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
}
