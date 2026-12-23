// Next steps printed after a completed setup (PRD R15): the folder to open, the
// first commit or a commit hint (R11), opening the host and starting a task.
import { WORKTREE_SCRIPT_PATH } from "./worktree-config.ts";

type HostSteps = { open: (root: string) => string; task: string };

const HOSTS: Readonly<Record<string, HostSteps>> = {
  "claude-code": { open: (root) => `cd ${root} && claude`, task: "/create-task" },
  "copilot-vscode": { open: (root) => `code ${root}   (then open Copilot Chat in agent mode)`, task: "/create-task" },
  "codex-cli": { open: (root) => `cd ${root} && codex`, task: "the create-task skill ($create-task)" },
};

export type NextStepsOptions = {
  /** Primary Repository (or single repository) path. */
  root: string;
  /** Profile id. */
  host: string;
  workspaceRoot?: string | null;
  /** Name of the workspace map (default INDEX.md). */
  indexFile?: string;
  /** The performed or failed first commit. */
  commit?: { commit?: string | null; message?: string; failed?: string } | null;
  /** Toolkit files were written and not committed. */
  uncommitted?: boolean;
  /** The worktree workflow is installed. */
  worktree?: boolean;
  /** workspace.json records the local path of a new Primary Repository. */
  localUrl?: boolean;
  primaryName?: string | null;
  /** Role of the Primary Repository (own or documentation). */
  primaryRole?: string;
  /** Source repositories (own) added or switched to own in this run. */
  newSources?: string[];
  /** Repositories the workspace sync could not sync. */
  failures?: number;
};

/** Render the next steps. */
export function renderNextSteps({
  root, host, workspaceRoot = null, indexFile = "INDEX.md", commit = null, uncommitted = false, worktree = false,
  localUrl = false, primaryName = null, primaryRole = "own", newSources = [], failures = 0,
}: NextStepsOptions): string {
  const hostSteps = HOSTS[host] ?? { open: (path: string) => `open ${path} in ${host}`, task: "/create-task" };
  const steps = [`Open your repository folder: ${root}${workspaceRoot ? ` (workspace map: ${workspaceRoot}/${indexFile})` : ""}`];
  if (commit?.commit) {
    steps.push(`First save (commit) created: ${commit.commit.slice(0, 12)} "${commit.message}"`);
  } else if (commit?.failed || uncommitted) {
    steps.push(`Review the new toolkit files and save them with Git: git -C ${root} status, then git add and git commit`);
  }
  if (localUrl && primaryName) {
    steps.push(
      `Once the repository has an online address, record it for your teammates: rerun setup with --workspace-repo ${primaryName}=<URL>:${primaryRole}`,
    );
  }
  if (failures) {
    steps.push(`Try again for the repositories that could not be downloaded or updated: bun ${root}/.agentic-toolkit/bin/workspace.ts sync`);
  }
  if (primaryRole === "documentation" && workspaceRoot && (workspaceRoot === root || indexFile !== "INDEX.md")) {
    steps.push(
      "Check the orientation file (CLAUDE.md or AGENTS.md): it is created once with the paths of the separate layout " +
      `(../../INDEX.md, ../<repository>/); adjust them by hand for ${workspaceRoot === root ? "the root layout" : `the map name ${indexFile}`}`,
    );
  }
  steps.push(`Open your AI tool: ${hostSteps.open(root)}`);
  steps.push(`Start with ${hostSteps.task} to describe your first task`);
  if (worktree && primaryRole === "documentation") {
    // The Documentation Repo stays on its branch; task worktrees belong to the code repositories.
    if (newSources.length) {
      for (const name of new Set(newSources)) {
        steps.push(`When a task needs changes in ${name}, create a separate working copy: bun ${WORKTREE_SCRIPT_PATH} <slug> --repo ${name} [--dry-run]`);
      }
    } else {
      steps.push(`When a task needs code changes, create a separate working copy: bun ${WORKTREE_SCRIPT_PATH} <slug> --repo <name> [--dry-run]`);
    }
  } else if (worktree) {
    steps.push(`When a task needs code changes, create a separate working copy: bun ${WORKTREE_SCRIPT_PATH} <slug> [--from <ref>] [--dry-run]`);
  }
  return `What to do next:\n${steps.map((step, index) => `  ${index + 1}. ${step}\n`).join("")}`;
}
