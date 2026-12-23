import { git } from "../shared/git.ts";
import { DEFAULT_INDEX_FILE, NAME, WORKSPACE_FOLDERS } from "./config.ts";
import { WorkspaceError } from "./errors.ts";
import { sync } from "./sync.ts";

/** Ignore rules the root layout needs, probed with a file below each folder. */
export function rootLayoutProbes(indexFile = DEFAULT_INDEX_FILE) {
  return [...WORKSPACE_FOLDERS.map((folder) => `${folder}/x`), indexFile];
}

/** Tracked paths that root layout would overwrite or shadow: the index file and anything under repos/, refs/, worktrees/. */
export function trackedRootLayoutPaths(root, indexFile = DEFAULT_INDEX_FILE) {
  const listed = git(root, "ls-files", "-z", "--", ...WORKSPACE_FOLDERS.map((folder) => `:(literal)${folder}`), `:(literal)${indexFile}`);
  return listed.status === 0 ? listed.stdout.split("\0").filter(Boolean) : [];
}

export function trackedRootLayoutMessage(tracked, indexFile = DEFAULT_INDEX_FILE) {
  const shown = tracked.slice(0, 3).join(", ") + (tracked.length > 3 ? `, and ${tracked.length - 3} more` : "");
  const hint = tracked.includes(indexFile)
    ? `; the workspace map would overwrite ${indexFile}: choose another name with --workspace-index-file <NAME>`
    : "; move them out of repos/, refs/ and worktrees/ first";
  return `root layout: Git tracks ${shown}${hint}. Nothing was created`;
}

export function requireIgnored(root, paths, indexFile = DEFAULT_INDEX_FILE) {
  const tracked = trackedRootLayoutPaths(root, indexFile);
  if (tracked.length) throw new WorkspaceError(trackedRootLayoutMessage(tracked, indexFile));
  const missing = paths.filter((path) => git(root, "check-ignore", "-q", "--no-index", "--", path).status !== 0);
  if (missing.length) {
    throw new WorkspaceError(
      `root layout: ${missing.join(", ")} not ignored by Git in ${root}; add /repos/, /refs/, /worktrees/ and /${indexFile} to .gitignore ` +
      "(agentic-toolkit setup proposes them), then rerun sync. Nothing was created",
    );
  }
}
