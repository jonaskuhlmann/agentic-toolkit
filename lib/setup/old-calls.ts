// Notice for the team's own files that still call the Node scripts of 1.5.0.
// Only reads: nothing is changed and no exit code depends on the result.
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { toPosix } from "../../core/bin/shared/files.ts";
import type { Profile } from "../profiles.ts";
import type { ManagedRecord } from "../state/record.ts";

const SCRIPTS = ["task", "workspace", "worktree"] as const;
/** Files larger than this are not scanned; the notice is a hint, not a guarantee. */
const MAX_BYTES = 1024 * 1024;
const TOP_LEVEL_FILES = ["CLAUDE.md", "AGENTS.md"];

/** nodeCall: the line holds the plain call `node .agentic-toolkit/bin/<script>.mjs`, not just the path. */
export type OldCall = { file: string; line: number; script: (typeof SCRIPTS)[number]; nodeCall: boolean };

/**
 * The path of an old script, whatever stands before it (`node`, `./`, a variable, an absolute
 * path); the first group is set when `node` calls it directly.
 */
const OLD_CALL = new RegExp(String.raw`((?<![\w./-])node[ \t]+)?\.agentic-toolkit/bin/(${SCRIPTS.join("|")})\.mjs(?![\w-]|\.\w)`, "g");

function isScript(value: string): value is OldCall["script"] {
  return SCRIPTS.some((script) => script === value);
}

/** Regular files below a directory, in name order; symlinks and unreadable folders are skipped. */
function filesBelow(directory: string): string[] {
  let names: string[];
  try {
    if (!lstatSync(directory).isDirectory()) return [];
    names = readdirSync(directory).sort();
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const name of names) {
    const path = join(directory, name);
    try {
      const stat = lstatSync(path);
      if (stat.isFile()) files.push(path);
      else if (stat.isDirectory()) files.push(...filesBelow(path));
    } catch {
      continue;
    }
  }
  return files;
}

function readText(path: string): string | null {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    const bytes = readFileSync(path);
    return bytes.includes(0) ? null : bytes.toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Old calls in CLAUDE.md, AGENTS.md and the team's own files below skills_dir and roles_dir of
 * the host. Files listed in managed.json are the toolkit's and are left out. Only reads.
 */
export function findOldCalls(root: string, profile: Profile, record: ManagedRecord): OldCall[] {
  const candidates = [
    ...TOP_LEVEL_FILES.map((name) => join(root, name)),
    ...filesBelow(join(root, ...profile.skillsDir.split("/"))),
    ...filesBelow(join(root, ...profile.rolesDir.split("/"))),
  ];
  const calls: OldCall[] = [];
  for (const path of candidates) {
    const file = toPosix(relative(root, path));
    if (record.has(file)) continue;
    const text = readText(path);
    if (text === null) continue;
    text.split(/\r?\n/).forEach((content, index) => {
      const found = new Map<OldCall["script"], OldCall>();
      for (const match of content.matchAll(OLD_CALL)) {
        const script = match[2];
        if (!isScript(script)) continue;
        const nodeCall = match[1] !== undefined || found.get(script)?.nodeCall === true;
        found.set(script, { file, line: index + 1, script, nodeCall });
      }
      calls.push(...found.values());
    });
  }
  return calls;
}

/** One line per old call, each ending in a newline; empty when there is none. */
export function describeOldCalls(calls: OldCall[]): string {
  return calls.map(({ file, line, script, nodeCall }) => {
    const path = `.agentic-toolkit/bin/${script}`;
    return `${file}:${line} still ${nodeCall ? "calls node" : "names"} ${path}.mjs; use bun ${path}.ts\n`;
  }).join("");
}
