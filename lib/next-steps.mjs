// Next steps printed after a completed setup (PRD R15): the folder to open, the
// first commit or a commit hint (R11), opening the host and starting a task.
import { WORKTREE_SCRIPT_PATH } from "./worktree-config.mjs";

const HOSTS = {
  "claude-code": { open: (root) => `cd ${root} && claude`, task: "/create-task" },
  "copilot-vscode": { open: (root) => `code ${root}   (then open Copilot Chat in agent mode)`, task: "/create-task" },
  "codex-cli": { open: (root) => `cd ${root} && codex`, task: "the create-task skill ($create-task)" },
};

/**
 * Render the next steps.
 * @param {object} options
 * @param {string} options.root Primary Repository (or single repository) path
 * @param {string} options.host profile id
 * @param {string|null} [options.workspaceRoot]
 * @param {string} [options.indexFile] name of the workspace map (default INDEX.md)
 * @param {{commit?: string, message?: string, failed?: string}|null} [options.commit] performed or failed first commit
 * @param {boolean} [options.uncommitted] toolkit files were written and not committed
 * @param {boolean} [options.worktree] the worktree workflow is installed
 * @param {boolean} [options.localUrl] workspace.json records the local path of a new Primary Repository
 * @param {string|null} [options.primaryName]
 * @param {string} [options.primaryRole] role of the Primary Repository (own or documentation)
 * @param {string[]} [options.newSources] source repositories (own) added or switched to own in this run
 * @param {number} [options.failures] repositories the workspace sync could not sync
 * @returns {string}
 */
export function renderNextSteps({
  root, host, workspaceRoot = null, indexFile = "INDEX.md", commit = null, uncommitted = false, worktree = false,
  localUrl = false, primaryName = null, primaryRole = "own", newSources = [], failures = 0,
}) {
  const hostSteps = HOSTS[host] ?? { open: (path) => `open ${path} in ${host}`, task: "/create-task" };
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
    steps.push(`Try again for the repositories that could not be downloaded or updated: node ${root}/.agentic-toolkit/bin/workspace.mjs sync`);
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
        steps.push(`When a task needs changes in ${name}, create a separate working copy: node ${WORKTREE_SCRIPT_PATH} <slug> --repo ${name} [--dry-run]`);
      }
    } else {
      steps.push(`When a task needs code changes, create a separate working copy: node ${WORKTREE_SCRIPT_PATH} <slug> --repo <name> [--dry-run]`);
    }
  } else if (worktree) {
    steps.push(`When a task needs code changes, create a separate working copy: node ${WORKTREE_SCRIPT_PATH} <slug> [--from <ref>] [--dry-run]`);
  }
  return `What to do next:\n${steps.map((step, index) => `  ${index + 1}. ${step}\n`).join("")}`;
}
