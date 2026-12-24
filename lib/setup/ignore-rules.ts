// The .gitignore rules setup adds.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_INDEX_FILE, trackedRootLayoutMessage, trackedRootLayoutPaths } from "../../core/bin/workspace.ts";
import { checkIgnore, isTracked } from "../git.ts";
import { SESSIONS_PATH } from "../../core/bin/task/session-map.ts";
import { LOCAL_PATH } from "../state/paths.ts";
import { CliError } from "./errors.ts";

/** Ignore rules of the root layout, each with a path probe that the rule must ignore. */
const rootLayoutIgnores = (indexFile: string): { probe: string; rule: string }[] => [
  { probe: "repos/x", rule: "/repos/" },
  { probe: "refs/x", rule: "/refs/" },
  { probe: "worktrees/x", rule: "/worktrees/" },
  { probe: indexFile, rule: `/${indexFile}` },
];

/**
 * Return new .gitignore bytes that ignore local settings and the session map (and, in the
 * root layout, the workspace folders and the index), or null when everything is already
 * ignored.
 */
export function ensureIgnores(
  root: string,
  { local = true, rootLayout = false, indexFile = DEFAULT_INDEX_FILE, sessions = true }:
  { local?: boolean; rootLayout?: boolean; indexFile?: string; sessions?: boolean } = {},
): Buffer | null {
  if (local && isTracked(root, LOCAL_PATH)) {
    throw new CliError("local settings path is tracked; refusing to write personal preferences");
  }
  if (rootLayout) {
    const tracked = trackedRootLayoutPaths(root, indexFile);
    if (tracked.length) throw new CliError(trackedRootLayoutMessage(tracked, indexFile).replace(/\. Nothing was created$/, ". Nothing was written"));
  }
  const wanted: { rule: string; local?: boolean }[] = [];
  if (local && !checkIgnore(root, LOCAL_PATH, { noIndex: true })) wanted.push({ rule: LOCAL_PATH, local: true });
  if (sessions && !checkIgnore(root, SESSIONS_PATH, { noIndex: true })) wanted.push({ rule: SESSIONS_PATH });
  if (rootLayout) {
    for (const item of rootLayoutIgnores(indexFile)) if (!checkIgnore(root, item.probe, { noIndex: true })) wanted.push(item);
  }
  if (!wanted.length) return null;
  const ignorePath = join(root, ".gitignore");
  if (existsSync(ignorePath) && lstatSync(ignorePath).isSymbolicLink()) {
    throw new CliError(".gitignore is a symlink; refusing to modify it");
  }
  const current = existsSync(ignorePath) ? readFileSync(ignorePath) : Buffer.alloc(0);
  const lines = current.toString("latin1").split(/\r\n|\r|\n/);
  for (const item of wanted) {
    if (lines.includes(item.rule)) {
      throw new CliError(item.local
        ? ".gitignore contains a rule that does not effectively ignore local settings"
        : `.gitignore contains ${item.rule}, which does not effectively ignore it (a later negation?)`);
    }
  }
  const last = current.length ? current[current.length - 1] : null;
  const separator = last === null || last === 0x0a || last === 0x0d ? "" : "\n";
  return Buffer.concat([current, Buffer.from(`${separator}${wanted.map((item) => item.rule).join("\n")}\n`, "ascii")]);
}
