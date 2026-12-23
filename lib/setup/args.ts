// Command-line options and their validation.
import { parseArgs } from "node:util";
import type { ParseArgsOptionsConfig } from "node:util";

import { errorMessage } from "../../core/bin/shared/errors.ts";
import { indexFileProblem, validIndexFile, validName } from "../../core/bin/workspace.ts";
import { isRole } from "../../core/bin/workspace/config.ts";
import type { RepositoryEntry, Role } from "../../core/bin/workspace/config.ts";
import { isWorktreeLocation } from "../state/preferences.ts";
import type { WorktreeLocation } from "../state/preferences.ts";
import { isMode } from "../structure-plan.ts";
import type { Mode } from "../structure-plan.ts";
import { PRIMARY_ROLES } from "../workspace-config.ts";
import { WORKTREE_SKILL } from "../worktree-config.ts";
import type { Bootstrap } from "../worktree-config.ts";
import { UsageError } from "./errors.ts";

/** The parsed command line. */
export type CliArgs = {
  target?: string;
  operation?: "setup" | "generate";
  host?: string;
  mode?: Mode;
  primaryRepo?: string;
  primaryName?: string;
  primaryRole?: Role;
  worktreeLocation?: WorktreeLocation;
  worktreeBase?: string;
  workspaceRoot?: string;
  workspaceRepo: string[];
  removeWorkspaceRepo: string[];
  workspaceIndexFile?: string;
  worktreeCopy: string[];
  worktreeCommand: string[];
  includeOptional: string[];
  /** Only the explicitly given names; checked against committed team settings. */
  includeOptionalGiven: string[];
  noWorktree: boolean;
  outputDir?: string;
  approveChange: string[];
  approveDelete: string[];
  authorize: boolean;
  initialCommit: boolean;
  nonInteractive: boolean;
  help: boolean;
};

/** A change of role for one listed repository, with the move of its clone when there is one. */
export type RoleChange = { name: string; role: Role; move: { from: string; to: string } | null };

/** The command line plus what the rerun menu and the setup steps add before the shared setup path. */
export type SetupArgs = CliArgs & {
  hostSwitch?: boolean;
  convert?: boolean;
  teamSkills?: boolean;
  introShown?: boolean;
  assumedPrimaryRole?: Role;
  roleChange?: RoleChange;
  addRepositories?: RepositoryEntry[];
  bootstrapOverride?: Bootstrap;
};

const OPTIONS = {
  operation: { type: "string" },
  host: { type: "string" },
  mode: { type: "string" },
  "primary-repo": { type: "string" },
  "primary-name": { type: "string" },
  "primary-role": { type: "string" },
  "worktree-location": { type: "string" },
  "no-worktree": { type: "boolean", default: false },
  "worktree-base": { type: "string" },
  "workspace-root": { type: "string" },
  "workspace-repo": { type: "string", multiple: true, default: [] },
  "remove-workspace-repo": { type: "string", multiple: true, default: [] },
  "workspace-index-file": { type: "string" },
  "worktree-copy": { type: "string", multiple: true, default: [] },
  "worktree-command": { type: "string", multiple: true, default: [] },
  "include-optional": { type: "string", multiple: true, default: [] },
  "output-dir": { type: "string" },
  "approve-change": { type: "string", multiple: true, default: [] },
  "approve-delete": { type: "string", multiple: true, default: [] },
  authorize: { type: "boolean", default: false },
  "initial-commit": { type: "boolean", default: false },
  "non-interactive": { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} satisfies ParseArgsOptionsConfig;

export function parseCliArgs(argv: string[]): CliArgs {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(errorMessage(error));
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) {
    throw new UsageError(`unrecognized arguments: ${positionals.slice(1).join(" ")}`);
  }
  const operation = values.operation;
  if (operation !== undefined && operation !== "setup" && operation !== "generate") {
    throw new UsageError(`argument --operation: invalid choice: '${operation}' (choose from 'setup', 'generate')`);
  }
  const location = values["worktree-location"];
  if (location !== undefined && !isWorktreeLocation(location)) {
    throw new UsageError(`argument --worktree-location: invalid choice: '${location}' (choose from 'repo', 'home', 'custom', 'workspace')`);
  }
  const noWorktree = values["no-worktree"];
  if (noWorktree && values["include-optional"].includes(WORKTREE_SKILL)) {
    throw new UsageError(`argument --no-worktree: not allowed with --include-optional ${WORKTREE_SKILL}`);
  }
  if (noWorktree && (location !== undefined || values["worktree-base"] !== undefined)) {
    throw new UsageError("argument --no-worktree: not allowed with --worktree-location or --worktree-base");
  }
  if (noWorktree && (values["worktree-copy"].length || values["worktree-command"].length)) {
    throw new UsageError("argument --no-worktree: not allowed with --worktree-copy or --worktree-command");
  }
  const removals = values["remove-workspace-repo"];
  for (const name of removals) {
    if (!validName(name)) throw new UsageError(`argument --remove-workspace-repo: invalid repository name: '${name}'`);
  }
  const addedNames = values["workspace-repo"].map((value) => value.slice(0, Math.max(0, value.indexOf("="))));
  const both = removals.filter((name) => addedNames.includes(name));
  if (both.length) throw new UsageError(`argument --remove-workspace-repo: not allowed with --workspace-repo for the same name: ${both.join(", ")}`);
  const indexFile = values["workspace-index-file"];
  if (indexFile !== undefined && !validIndexFile(indexFile)) {
    throw new UsageError(
      `argument --workspace-index-file: ${indexFileProblem(indexFile)}: '${indexFile}'`,
    );
  }
  const workspaceFlags = values["workspace-root"] !== undefined || values["workspace-repo"].length > 0 || removals.length > 0 ||
    indexFile !== undefined;
  const mode = values.mode;
  if (mode !== undefined && !isMode(mode)) {
    throw new UsageError(`argument --mode: invalid choice: '${mode}' (choose from 'single', 'workspace')`);
  }
  const primaryRole = values["primary-role"];
  if (primaryRole !== undefined && !(isRole(primaryRole) && PRIMARY_ROLES.includes(primaryRole))) {
    throw new UsageError(`argument --primary-role: invalid choice: '${primaryRole}' (choose from 'own', 'documentation')`);
  }
  if (primaryRole !== undefined && (mode === "single" || noWorktree || values["worktree-base"] !== undefined ||
    (location !== undefined && location !== "workspace"))) {
    throw new UsageError("argument --primary-role: applies only to workspace mode (not allowed with --mode single, --no-worktree, --worktree-base or another --worktree-location)");
  }
  const primaryFlags = values["primary-repo"] !== undefined || values["primary-name"] !== undefined;
  if (mode === "single" && (primaryFlags || workspaceFlags || location === "workspace")) {
    throw new UsageError("argument --mode single: not allowed with --primary-repo, --primary-name, --workspace-root, --workspace-repo, --remove-workspace-repo, --workspace-index-file or --worktree-location workspace");
  }
  if ((mode === "workspace" || primaryFlags) && (noWorktree || values["worktree-base"] !== undefined || (location !== undefined && location !== "workspace"))) {
    throw new UsageError("arguments --mode workspace, --primary-repo and --primary-name: not allowed with --no-worktree, --worktree-base or another --worktree-location");
  }
  if (noWorktree && workspaceFlags) {
    throw new UsageError("argument --no-worktree: not allowed with --workspace-root, --workspace-repo, --remove-workspace-repo or --workspace-index-file");
  }
  if (workspaceFlags && values["worktree-base"] !== undefined) {
    throw new UsageError("argument --worktree-base: not allowed with --workspace-root, --workspace-repo, --remove-workspace-repo or --workspace-index-file");
  }
  if (workspaceFlags && location !== undefined && location !== "workspace") {
    throw new UsageError("arguments --workspace-root, --workspace-repo, --remove-workspace-repo and --workspace-index-file apply only to --worktree-location workspace");
  }
  // The worktree workflow is part of the default selection; --include-optional
  // setup-worktree stays accepted as a no-op alias.
  const includeOptional = noWorktree
    ? values["include-optional"]
    : [...new Set([...values["include-optional"], WORKTREE_SKILL])];
  return {
    target: positionals[0],
    operation,
    host: values.host,
    mode,
    primaryRepo: values["primary-repo"],
    primaryName: values["primary-name"],
    primaryRole,
    worktreeLocation: location,
    worktreeBase: values["worktree-base"],
    workspaceRoot: values["workspace-root"],
    workspaceRepo: values["workspace-repo"],
    removeWorkspaceRepo: removals,
    workspaceIndexFile: indexFile,
    worktreeCopy: values["worktree-copy"],
    worktreeCommand: values["worktree-command"],
    includeOptional,
    // Only the explicitly given names; checked against committed team settings.
    includeOptionalGiven: values["include-optional"],
    noWorktree,
    outputDir: values["output-dir"],
    approveChange: values["approve-change"],
    approveDelete: values["approve-delete"],
    authorize: values.authorize,
    initialCommit: values["initial-commit"],
    nonInteractive: values["non-interactive"],
    help: values.help,
  };
}
