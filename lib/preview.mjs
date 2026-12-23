// Review previews: unified diff plus before/after hashes of existing files.
import { sha256 } from "./managed-state.mjs";

function splitLinesKeepEnds(text) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** Minimal unified diff (three context lines) for review previews. */
export function unifiedDiff(before, after, fromFile, toFile, context = 3) {
  const a = splitLinesKeepEnds(before);
  const b = splitLinesKeepEnds(after);
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      ops.push([" ", a[i], i, j]);
      i += 1;
      j += 1;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      ops.push(["+", b[j], i, j]);
      j += 1;
    } else {
      ops.push(["-", a[i], i, j]);
      i += 1;
    }
  }
  // Like difflib and git diff: within each block of changes, removed lines come
  // before added lines. Positions are reassigned so hunk headers stay exact.
  for (let start = 0; start < ops.length;) {
    if (ops[start][0] === " ") {
      start += 1;
      continue;
    }
    let end = start;
    while (end < ops.length && ops[end][0] !== " ") end += 1;
    const [, , firstA, firstB] = ops[start];
    const removed = ops.slice(start, end).filter((op) => op[0] === "-");
    const added = ops.slice(start, end).filter((op) => op[0] === "+");
    const block = [
      ...removed.map((op, index) => ["-", op[1], firstA + index, firstB]),
      ...added.map((op, index) => ["+", op[1], firstA + removed.length, firstB + index]),
    ];
    ops.splice(start, end - start, ...block);
    start = end;
  }
  const changed = ops.map((op, index) => (op[0] === " " ? -1 : index)).filter((index) => index >= 0);
  if (changed.length === 0) return "";
  const hunks = [];
  let start = Math.max(0, changed[0] - context);
  let end = Math.min(ops.length, changed[0] + context + 1);
  for (const index of changed.slice(1)) {
    if (index - context <= end) {
      end = Math.min(ops.length, index + context + 1);
    } else {
      hunks.push([start, end]);
      start = Math.max(0, index - context);
      end = Math.min(ops.length, index + context + 1);
    }
  }
  hunks.push([start, end]);
  const range = (first, count) => (count === 1 ? `${first + 1}` : `${count === 0 ? first : first + 1},${count}`);
  let output = `--- ${fromFile}\n+++ ${toFile}\n`;
  for (const [from, to] of hunks) {
    const slice = ops.slice(from, to);
    const aCount = slice.filter((op) => op[0] !== "+").length;
    const bCount = slice.filter((op) => op[0] !== "-").length;
    output += `@@ -${range(slice[0][2], aCount)} +${range(slice[0][3], bCount)} @@\n`;
    for (const [mark, line] of slice) {
      output += `${mark}${line.endsWith("\n") ? line : `${line}\n\\ No newline at end of file\n`}`;
    }
  }
  return output;
}

/**
 * Print the action line and, for a changed existing file, its exact diff and the
 * before/after hashes used by --approve-change. Unchanged files get only the line.
 * `colorize` styles the diff lines (ui.diff); the default leaves them plain.
 */
export function previewWrite(out, destination, content, before, action, { colorize = (text) => text } = {}) {
  out(`${action}: ${destination}\n`);
  if (before === null || action === "unchanged") return;
  out(colorize(unifiedDiff(before.toString("utf8"), content.toString("utf8"), `a/${destination}`, `b/${destination}`)));
  out(`  before_sha256=${sha256(before)}\n`);
  out(`  after_sha256=${sha256(content)}\n`);
}

const AREA_ORDER = [
  ["skills", "skill", "skills"],
  ["roles", "role", "roles"],
  ["settings", "settings file", "settings files"],
  ["scripts", "script", "scripts"],
  ["other", "other file", "other files"],
];

/** The area of a new file by its destination path; skills count once per skill folder. */
function areaOf(destination) {
  if (/(^|\/)skills\/[^/]+\//.test(destination)) return ["skills", destination.replace(/^(.*?skills\/[^/]+)\/.*$/, "$1")];
  if (/(^|\/)agents\/[^/]+$/.test(destination)) return ["roles", destination];
  const script = /(^|\/)bin\/([^/]+?)(?:\.ts|\/[^/]+\.ts)$/.exec(destination);
  if (script) return ["scripts", script[2] === "shared" ? "task" : script[2]];
  if (/\.(json|toml|jsonc)$/.test(destination)) return ["settings", destination];
  return ["other", destination];
}

/**
 * Plain-language summary of the new files by area, for example
 * "27 skills, 6 roles, 4 settings files, 2 scripts"; "" when there are none.
 * @param {{destination: string}[]} writes the files the run creates
 */
export function summarizeNewFiles(writes) {
  const found = new Map();
  for (const write of writes) {
    const [area, key] = areaOf(write.destination);
    if (!found.has(area)) found.set(area, new Set());
    found.get(area).add(key);
  }
  return AREA_ORDER.filter(([area]) => found.has(area))
    .map(([area, one, many]) => `${found.get(area).size} ${found.get(area).size === 1 ? one : many}`).join(", ");
}
