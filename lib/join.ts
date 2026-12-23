// Joining an existing team workspace (PRD R9): the Primary Repository cloned in
// stage 1 already carries the committed .agentic-toolkit/workspace.json. Setup keeps
// that list unchanged, asks only personal settings and lets workspace.ts sync clone
// the listed repositories. A committed project.json brings the team's host and
// optional skills, so those questions are skipped too.
import { basename } from "node:path";

import type { RepositoryEntry } from "../core/bin/workspace/config.ts";
import { PROJECT_CONFIG_PATH, readProject } from "./project-config.ts";
import type { ProjectConfig } from "./project-config.ts";
import { describeSettingsFindings } from "./settings.ts";
import { WORKSPACE_CONFIG_PATH, documentationEntry, planRepositories, readWorkspace, selfRepository } from "./workspace-config.ts";
import type { RepositoryPlan } from "./workspace-config.ts";

export class JoinError extends Error {}

/** settings: report lines of the settings registry (empty when all is in order). */
export type JoinedWorkspace = {
  repositories: RepositoryEntry[];
  self: RepositoryEntry;
  clones: RepositoryPlan[];
  project: ProjectConfig | null;
  settings: string;
};

/**
 * The committed workspace of a cloned Primary Repository (root), or null when it lists none.
 */
export function joinedWorkspace(root: string, workspaceRoot: string): JoinedWorkspace | null {
  const config = readWorkspace(root);
  if (!config) return null;
  const self = selfRepository(config.repositories, root, workspaceRoot);
  const documentation = documentationEntry(config.repositories);
  if (!self || (documentation && self !== documentation)) {
    const role = documentation ? "documentation" : "own";
    throw new JoinError(
      `${WORKSPACE_CONFIG_PATH} in ${root} lists no ${role} repository named ${basename(root)}; ` +
      "rerun setup with the Primary Repository name listed there",
    );
  }
  const clones = planRepositories(workspaceRoot, root, config.repositories).filter(({ action }) => action !== "this repository");
  const project = readProject(root);
  return { repositories: config.repositories, self, clones, project, settings: describeSettingsFindings(root) };
}

/**
 * The name a Primary Repository cloned in this run takes when its committed
 * workspace.json lists its documentation repository, or exactly one own repository,
 * under another name; null when the clone already matches, no list exists, or zero
 * or several own entries (and no documentation entry) make the choice ambiguous.
 * root is the Primary Repository checkout.
 */
export function listedPrimaryName(root: string, workspaceRoot: string): string | null {
  const config = readWorkspace(root);
  if (!config || selfRepository(config.repositories, root, workspaceRoot)) return null;
  const documentation = documentationEntry(config.repositories);
  if (documentation) return documentation.name;
  const own = config.repositories.filter((entry) => entry.role === "own");
  return own.length === 1 ? own[0].name : null;
}

/** Lines announcing the join before stage 2. */
export function describeJoin(joined: JoinedWorkspace): string {
  const lines = [`Joining the workspace listed in ${WORKSPACE_CONFIG_PATH} (${joined.repositories.length} repositories; list kept unchanged):`];
  for (const { entry, path, action } of joined.clones) {
    lines.push(`  ${action === "clone" ? "clone after setup" : "present"}: ${entry.name} (${entry.role}, ${entry.branch}) -> ${path}`);
  }
  if (!joined.clones.length) lines.push("  no further repositories listed");
  if (joined.project) {
    const skills = joined.project.skills.length ? joined.project.skills.join(", ") : "none";
    lines.push(`Team settings from ${PROJECT_CONFIG_PATH}: host ${joined.project.hosts[0]}, optional skills: ${skills}`);
  }
  // Registry findings (a broken skill-owned setting such as test-management.json, or a
  // newer toolkit) are reported; the join continues and the team fixes them later.
  return `${lines.join("\n")}\n${joined.settings ?? ""}`;
}
