import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

export function entryExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export const toPosix = (path) => path.split(sep).join("/");

export function realOrSelf(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export function isRegularFile(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

export function within(child, parent) {
  const rest = relative(parent, child);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
}
