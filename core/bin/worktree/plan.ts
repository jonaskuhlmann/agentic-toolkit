// Reads the personal location from .agentic-toolkit/local.json, the team host and the
// task branch prefix from .agentic-toolkit/project.json (host else local.json, as in
// 1.1.0) and the shared, user-confirmed bootstrap steps from .agentic-toolkit/worktree.json.
// The task branch is branch_prefix plus the slug. A task's repositories share one
// branch: an existing binding.branch is used for every further repository.
//
// In a workspace with a documentation repository, that repository stays on its listed
// branch and gets no task worktree: --repo <name> names an own (code) repository, whose
// worktree lies at worktrees/<name>/<slug>/ and is prepared with the steps in
// .agentic-toolkit/worktree-repos/<name>.json.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { errorMessage } from "../shared/errors.ts";
import { entryExists, isObject, within } from "../shared/files.ts";
import { git } from "../shared/git.ts";
import { SLUG } from "../shared/task-slug.ts";
import { branchPrefix } from "../shared/team-settings.ts";
import { WorktreeError, WorktreeUsageError } from "./errors.ts";
import type { PreparedBind } from "../task/bind.ts";
import { codeRepository, loadLocation, locationDir } from "./location.ts";
import type { Location } from "./location.ts";
import { loadTaskModule, taskCall, workspaceContext } from "./siblings.ts";
import type { TaskModule, WorkspaceHandle } from "./siblings.ts";
import { defaultBranch } from "./stale.ts";

export const BOOTSTRAP_PATH = ".agentic-toolkit/worktree.json";

export type Bootstrap = { copy: string[]; commands: string[] };
/** How a single-repository task gets its binding. */
export type SingleBinding = { recorded: boolean; module: TaskModule | null };
export type StalePlan = { help?: undefined; listStale: true; root: string; defaultBranch: string };
export type CreatePlan = {
  help?: undefined; listStale?: undefined; root: string; singleBinding: SingleBinding | null;
  documentationRoot: string | null; repository: string | null;
  task: { module: TaskModule; prepared: PreparedBind } | null; slug: string; branch: string; path: string;
  location: Location; branchExists: boolean; from: string; startCommit: string | null;
  copy: string[]; commands: string[]; dryRun: boolean; workspace: WorkspaceHandle | null; noSync: boolean;
};

/** Bootstrap steps of an own (code) repository, kept in the documentation repository. */
export const repoBootstrapPath = (name: string) => `.agentic-toolkit/worktree-repos/${name}.json`;

export function validRelative(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && !value.includes("\\") && !value.startsWith("/") &&
    !/^[A-Za-z]:/.test(value) && !value.split("/").some((part) => ["", ".", "..", ".git"].includes(part))
  );
}

export function loadBootstrap(root: string, relativePath = BOOTSTRAP_PATH): Bootstrap {
  const path = join(root, ...relativePath.split("/"));
  if (!existsSync(path)) return { copy: [], commands: [] };
  const config = readJson(path, relativePath);
  const keys = isObject(config) ? Object.keys(config).sort().join(",") : "";
  if (
    !isObject(config) || keys !== "commands,copy" || !Array.isArray(config.copy) || !config.copy.every(validRelative) ||
    !Array.isArray(config.commands) || !config.commands.every((command) => typeof command === "string" && command.trim() && !/[\r\n]/.test(command))
  ) {
    throw new WorktreeError(`${relativePath} must hold only copy (relative paths) and commands (strings)`);
  }
  return { copy: config.copy, commands: config.commands.map((command: string) => command.trim()) };
}

export function resolveStart(root: string, ref: string) {
  const resolved = git(root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
  if (resolved.status !== 0) throw new WorktreeError(`starting ref does not resolve to a commit: ${ref}`);
  return resolved.stdout;
}

export async function plan(argv: string[], cwd = process.cwd()): Promise<CreatePlan | StalePlan | { help: true }> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        from: { type: "string" },
        repo: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        "no-sync": { type: "boolean", default: false },
        "list-stale": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new WorktreeUsageError(errorMessage(error));
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  if (values["list-stale"]) {
    if (positionals.length || values.from !== undefined || values.repo !== undefined || values["dry-run"] || values["no-sync"]) {
      throw new WorktreeUsageError("--list-stale takes no slug and no other option");
    }
    const root = mainRoot(cwd);
    const local = existsSync(join(root, ".agentic-toolkit", "local.json")) ? loadLocation(root) : null;
    const workspace = local ? await workspaceContext(root, local) : null;
    return { listStale: true, root, defaultBranch: defaultBranch(root, workspace) };
  }
  if (positionals.length !== 1) throw new WorktreeUsageError("exactly one task slug is required");
  const [slug] = positionals;
  if (!SLUG.test(slug)) throw new WorktreeUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  if (values.from !== undefined && (!values.from || values.from.startsWith("-"))) {
    throw new WorktreeUsageError("--from requires a ref");
  }
  if (values.repo !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(values.repo)) {
    throw new WorktreeUsageError("--repo requires a repository name listed in .agentic-toolkit/workspace.json");
  }

  const mainCheckout = mainRoot(cwd);
  const local = loadLocation(mainCheckout);
  const workspace = await workspaceContext(mainCheckout, local);
  const code = values.repo === undefined ? null : codeRepository(workspace, values.repo);
  if (!code && workspace?.context.self.role === "documentation") {
    const { self, repositories } = workspace.context;
    const own = repositories.filter((item) => item.role === "own").map((item) => item.name);
    throw new WorktreeError(
      `${self.name} is the documentation repository and works on ${self.branch}; ` +
      `pass --repo <name> for a code repository (own repositories: ${own.length ? own.join(", ") : "none listed"})`,
    );
  }
  const bootstrap = code ? loadBootstrap(mainCheckout, repoBootstrapPath(code.name)) : loadBootstrap(mainCheckout);
  // In a documentation workspace the binding decides the branch: the task's bound
  // branch, else branch_prefix plus the slug. The check runs before anything changes.
  let task = null;
  let branch;
  if (code) {
    const module = await loadTaskModule();
    const prepared = taskCall(module, () => module.prepareBind(mainCheckout, slug, code.name));
    task = { module, prepared };
    branch = prepared.branch;
  } else {
    branch = `${branchPrefix(mainCheckout)}${slug}`;
  }
  const root = code ? code.root : mainCheckout;
  if (branch.startsWith("-") || git(root, "check-ref-format", "--branch", branch).status !== 0) throw new WorktreeError(`invalid branch name: ${branch}`);

  const path = join(locationDir(mainCheckout, local, workspace, code?.name), slug);
  const inside = within(path, root);
  if (inside && local.worktree_location !== "repo") {
    throw new WorktreeError(`worktree path must be outside the repository for location ${local.worktree_location}: ${path}`);
  }
  if (inside && git(root, "check-ignore", "-q", "--", relative(root, path).split("\\").join("/")).status !== 0) {
    throw new WorktreeError(`worktree directory is not Git-ignored: ${path}; rerun setup to install its .gitignore`);
  }
  // A code repository's worktree inside the documentation checkout (root layout) must be
  // ignored there, or it shows up as untracked; this holds with --no-sync too.
  if (code && within(path, mainCheckout) &&
      git(mainCheckout, "check-ignore", "-q", "--", relative(mainCheckout, path).split("\\").join("/")).status !== 0) {
    throw new WorktreeError(`worktree directory is not Git-ignored in ${mainCheckout}: ${path}; rerun setup to install its .gitignore`);
  }
  if (entryExists(path)) throw new WorktreeError(`worktree path already exists; nothing changed: ${path}`);

  const branchExists = git(root, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`).status === 0;
  let startCommit = null;
  if (branchExists) {
    if (values.from !== undefined) {
      throw new WorktreeError(`branch ${branch} already exists; omit --from to reuse it`);
    }
  } else {
    startCommit = resolveStart(root, values.from ?? "HEAD");
  }
  // Single repository: the binding is written when the starting ref already holds the task's status.json.
  let singleBinding: SingleBinding | null = null;
  if (!code) {
    const ref = branchExists ? `refs/heads/${branch}` : startCommit;
    const taskUrl = new URL("../task.ts", import.meta.url);
    singleBinding = {
      recorded: git(root, "cat-file", "-e", `${ref}:tasks/${slug}/status.json`).status === 0,
      module: existsSync(fileURLToPath(taskUrl)) ? await import(taskUrl.href) : null,
    };
  }
  return {
    root,
    singleBinding,
    documentationRoot: code ? mainCheckout : null,
    repository: code?.name ?? null,
    task,
    slug,
    branch,
    path,
    location: local.worktree_location,
    branchExists,
    from: values.from ?? "HEAD",
    startCommit,
    copy: bootstrap.copy,
    commands: bootstrap.commands,
    dryRun: values["dry-run"],
    workspace: workspace && !values["no-sync"] ? workspace : null,
    noSync: values["no-sync"],
  };
}

export function readJson(path: string, label: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new WorktreeError(`cannot read ${label}: ${errorMessage(error)}`);
  }
}

/** Main working-tree root, also when invoked from a linked worktree. */
export function mainRoot(cwd: string) {
  const top = git(cwd, "rev-parse", "--show-toplevel");
  if (top.status !== 0) throw new WorktreeError(`not inside a Git working tree: ${cwd}`);
  const common = gitOrFail(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (basename(common) !== ".git") throw new WorktreeError(`unsupported repository layout (bare or separate Git dir): ${common}`);
  return realpathSync(dirname(common));
}

export function gitOrFail(cwd: string, ...args: string[]) {
  const result = git(cwd, ...args);
  if (result.status !== 0) throw new WorktreeError(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}
