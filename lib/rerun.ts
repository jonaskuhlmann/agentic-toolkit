// Rerun menu for an existing installation (PRD R12, R13): add, remove or sync
// workspace repositories, update the toolkit, change settings or exit. Every action
// reuses the setup building blocks the CLI passes in; changes to workspace.json go
// through the existing diff approvals, and removing a repository never deletes its
// clone. Each menu action has a flag equivalent (R19), so --non-interactive reruns
// pick the action from the flags without a question.
import { existsSync } from "node:fs";

import type { Out } from "../core/bin/shared/output.ts";
import type { RepositoryEntry } from "../core/bin/workspace/config.ts";
import type { ProjectConfig } from "./project-config.ts";
import { describeSettingsFindings } from "./settings.ts";
import type { CliArgs, SetupArgs } from "./setup/args.ts";
import type { Preferences } from "./state/preferences.ts";
import type { Ui } from "./ui/index.ts";
import type { Choice } from "./ui/prompts.ts";
import type { Bootstrap } from "./worktree-config.ts";
import {
  ROLE_EXPLANATIONS,
  defaultRoot,
  documentationEntry,
  WORKSPACE_CONFIG_PATH,
  readWorkspace,
  repositoryPath,
  roleChangePlan,
  selfRepository,
} from "./workspace-config.ts";

export class RerunError extends Error {}

export type RerunAction = "add" | "remove" | "role" | "sync" | "update" | "settings" | "convert" | "exit";

type ActionRow = { value: RerunAction; key: string; label: string; hint: string; workspace?: true; convertible?: true };

export const RERUN_ACTIONS: readonly ActionRow[] = Object.freeze([
  { value: "add", key: "a", label: "add repository", hint: "list a repository in workspace.json and clone it", workspace: true },
  { value: "remove", key: "r", label: "remove repository", hint: "entry in workspace.json only; the clone stays", workspace: true },
  { value: "role", key: "o", label: "change role", hint: "let the AI change a listed repository (own) or only read it (reference)", workspace: true },
  { value: "sync", key: "s", label: "sync", hint: "clone missing repositories, fast-forward the others, rewrite the workspace map (INDEX.md by default)", workspace: true },
  { value: "update", key: "u", label: "update toolkit", hint: "managed files with diff approvals" },
  { value: "settings", key: "c", label: "change settings", hint: "host, optional skills, worktree bootstrap steps" },
  { value: "convert", key: "v", label: "make this the Documentation Repo", hint: "convert to a team workspace with this repository as its Documentation Repo", convertible: true },
  { value: "exit", key: "x", label: "exit", hint: "change nothing" },
]);

/** Progress labels of each action after the menu step (the header counts them). */
export const ACTION_STEPS: Readonly<Record<RerunAction, readonly string[]>> = Object.freeze({
  add: ["Add repository", "Settings", "Toolkit files", "Finish"],
  remove: ["Remove repository", "Settings", "Toolkit files", "Finish"],
  role: ["Change role", "Settings", "Toolkit files", "Finish"],
  sync: ["Workspace sync"],
  update: ["Settings", "Toolkit files", "Finish"],
  settings: ["Change settings", "Settings", "Toolkit files", "Finish"],
  convert: ["Convert", "Settings", "Toolkit files", "Finish"],
  exit: [],
});

export type InstalledWorkspace = { root: string; repositories: RepositoryEntry[] };

/**
 * The installation's workspace: its root and listed repositories when the personal
 * location is "workspace" and workspace.json exists; null for a single repository.
 */
export function installedWorkspace(root: string, preferences: Preferences): InstalledWorkspace | null {
  if (preferences.worktree_location !== "workspace" || !preferences.workspace_root) return null;
  const config = readWorkspace(root);
  return config ? { root: preferences.workspace_root, repositories: config.repositories } : null;
}

/**
 * Header printed before the menu (and before the flag-decided update): invalid or
 * missing required settings and a newer toolkit version in managed.json; empty when
 * all is in order.
 */
export function settingsHeader(root: string, options: { current?: string } = {}): string {
  return describeSettingsFindings(root, options);
}

/**
 * True when the installation's Primary Repository is not yet a Documentation Repo: a
 * single-repository installation, or a workspace that does not list one (D8).
 */
export function convertible(workspace: Pick<InstalledWorkspace, "repositories"> | null | undefined): boolean {
  return !workspace || !documentationEntry(workspace.repositories);
}

/** Menu choices; repository actions only for a workspace installation, convert only when convertible. */
export function menuChoices({ workspace, convertible: canConvert = false }: { workspace?: boolean; convertible?: boolean }): Choice<RerunAction>[] {
  return RERUN_ACTIONS.filter((action) => (workspace || !action.workspace) && (canConvert || !action.convertible))
    .map(({ value, key, label, hint }) => ({ value, key, label, hint }));
}

/**
 * True when flags decide the rerun without the menu: --non-interactive, or a flag
 * of 1.0.0 (an explicit --operation setup, --host, location, bootstrap or approval
 * flags) that keeps the 1.0.0 update behavior. --workspace-repo adds and
 * --remove-workspace-repo removes repositories on that same update path.
 */
export function flagsDecide(args: CliArgs): boolean {
  return args.nonInteractive || args.operation !== undefined || args.host !== undefined || args.mode !== undefined ||
    args.primaryRole !== undefined ||
    args.worktreeLocation !== undefined || args.worktreeBase !== undefined || args.workspaceRoot !== undefined ||
    args.workspaceRepo.length > 0 || (args.removeWorkspaceRepo?.length ?? 0) > 0 || args.workspaceIndexFile !== undefined || args.worktreeCopy.length > 0 ||
    args.worktreeCommand.length > 0 || args.noWorktree || args.approveChange.length > 0 || args.approveDelete.length > 0 ||
    args.authorize || args.initialCommit;
}

/**
 * Remove entries by name (R13). The Primary Repository (the target's own entry)
 * cannot be removed; an unknown name stops. Returns the remaining list and the
 * removed entries with their clone paths, which stay on disk.
 */
export function removeRepositories(
  repositories: RepositoryEntry[],
  names: string[],
  { root, workspaceRoot }: { root: string; workspaceRoot: string },
): { repositories: RepositoryEntry[]; removed: { entry: RepositoryEntry; path: string }[] } {
  const self = selfRepository(repositories, root, workspaceRoot);
  for (const name of names) {
    const entry = repositories.find((item) => item.name === name);
    if (!entry) throw new RerunError(`--remove-workspace-repo ${name}: not listed in ${WORKSPACE_CONFIG_PATH}`);
    if (entry === self) throw new RerunError(`--remove-workspace-repo ${name}: the Primary Repository cannot be removed from its own workspace`);
  }
  const removed = repositories.filter((entry) => names.includes(entry.name))
    .map((entry) => ({ entry, path: repositoryPath(workspaceRoot, entry) }));
  return { repositories: repositories.filter((entry) => !names.includes(entry.name)), removed };
}

/** Lines naming the removed entries and their clones that stay on disk. */
export function describeRemoval(removed: { entry: RepositoryEntry; path: string }[]): string {
  return removed.map(({ entry, path }) => (existsSync(path)
    ? `Removing ${entry.name} (${entry.role}) from ${WORKSPACE_CONFIG_PATH}; its clone stays on disk: ${path}\n`
    : `Removing ${entry.name} (${entry.role}) from ${WORKSPACE_CONFIG_PATH}; no clone at ${path}\n`)).join("");
}

/**
 * Ask the maintenance action (R12); flags select the update path (flagsDecide).
 */
export async function chooseAction({
  args,
  ui,
  workspace,
}: {
  args: CliArgs;
  ui: Ui;
  workspace: InstalledWorkspace | null;
}): Promise<RerunAction> {
  if (flagsDecide(args)) return "update";
  return ui.select({
    message: "installation found; choose an action",
    choices: menuChoices({ workspace: Boolean(workspace), convertible: convertible(workspace) }),
    initial: "update",
    unsupported: "action",
  });
}

export type RerunContext = {
  /** Parsed CLI arguments. */
  args: SetupArgs;
  ui: Ui;
  out: Out;
  workspace: InstalledWorkspace | null;
  /** Primary Repository. */
  root: string;
  /** Team host (project.json), else the saved host. */
  host: string | undefined;
  /** Committed team settings (project.json). */
  project?: ProjectConfig | null;
  /** Selectable optional skills of a host. */
  optionalSkills?: (host: string) => string[];
  /** Asks one repository by URL; null ends. */
  promptRepository: (listed: () => RepositoryEntry[], options?: { documentation?: boolean }) => Promise<RepositoryEntry | null>;
  hosts: () => string[];
  /** Asks bootstrap steps; null keeps them. */
  askBootstrap: () => Promise<Bootstrap | null>;
  /** Runs the installed workspace sync. */
  sync: () => Promise<number>;
  /** Progress header. */
  progress?: { enter: (label: string) => void } | null;
};

/** A final status for actions that need no setup, or the arguments of the shared setup path. */
export type RerunResult = { status: number } | { args: SetupArgs };

function requireWorkspace(context: RerunContext): InstalledWorkspace {
  if (!context.workspace) throw new RerunError("this action needs a workspace installation");
  return context.workspace;
}

/**
 * Run the interactive part of a menu action and return the setup arguments for the
 * shared setup path, or a final status for actions that need no setup.
 */
export async function prepareAction(action: RerunAction, context: RerunContext): Promise<RerunResult> {
  const { args, ui, out, root } = context;
  if (action === "exit") {
    out("Nothing changed.\n");
    return { status: 0 };
  }
  if (action !== "update") context.progress?.enter(ACTION_STEPS[action][0]);
  if (action === "sync") return { status: await context.sync() };
  if (action === "update") return { args };
  if (action === "add") {
    const { repositories } = requireWorkspace(context);
    const added: RepositoryEntry[] = [];
    const listed = () => [...repositories, ...added];
    for (let entry = await context.promptRepository(listed); entry; entry = await context.promptRepository(listed)) added.push(entry);
    if (!added.length) {
      out("No repository added; nothing changed.\n");
      return { status: 0 };
    }
    return { args: { ...args, addRepositories: added } };
  }
  if (action === "remove") {
    const installed = requireWorkspace(context);
    const self = selfRepository(installed.repositories, root, installed.root);
    const choices = installed.repositories.filter((entry) => entry !== self)
      .map((entry) => ({ value: entry.name, hint: `${entry.role}, ${entry.branch}` }));
    if (!choices.length) {
      out(`${WORKSPACE_CONFIG_PATH} lists no repository besides the Primary Repository; nothing to remove.\n`);
      return { status: 0 };
    }
    const names = await ui.multiSelect({ message: "repositories to remove from workspace.json (clones stay)", choices });
    if (!names.length) {
      out("No repository selected; nothing changed.\n");
      return { status: 0 };
    }
    return { args: { ...args, removeWorkspaceRepo: names } };
  }
  if (action === "role") return changeRole(context);
  if (action === "convert") return convertToDocumentation(context);
  if (action === "settings") {
    const host = await ui.select({ message: "host", choices: context.hosts(), initial: context.host ?? "copilot-vscode" });
    const skills = await askTeamSkills(context, host);
    const bootstrap = await context.askBootstrap();
    // A changed host applies its managed-file changes after one summary confirmation;
    // with team settings (project.json) both changes rewrite that file through its diff.
    return {
      args: {
        ...args,
        host,
        ...(host !== context.host && { hostSwitch: true }),
        ...(skills && { includeOptional: skills, teamSkills: true }),
        ...(bootstrap && { bootstrapOverride: bootstrap }),
      },
    };
  }
  throw new RerunError(`unknown action: ${action}`);
}

/**
 * The team's optional skills from the settings menu, or null without team settings
 * (project.json). Skills the host offers for selection are asked when it offers some;
 * the others the team lists (the worktree workflow a workspace needs) stay selected.
 */
async function askTeamSkills(context: RerunContext, host: string): Promise<string[] | null> {
  if (!context.project) return null;
  const selectable = context.optionalSkills?.(host) ?? [];
  const kept = context.project.skills.filter((name) => !selectable.includes(name));
  if (!selectable.length) return kept;
  const chosen = await context.ui.multiSelect({
    message: "optional skills for the team",
    choices: selectable,
    initial: context.project.skills.filter((name) => selectable.includes(name)),
  });
  return [...new Set([...kept, ...chosen])];
}

/**
 * The "change role" action (D5, D6): choose a listed repository and its other role,
 * check the clone and confirm moving it between repos/ and refs/. A dirty clone or a
 * clone with linked worktrees stops the action and changes nothing.
 */
async function changeRole(context: RerunContext): Promise<RerunResult> {
  const { args, ui, out, root } = context;
  const workspace = requireWorkspace(context);
  const self = selfRepository(workspace.repositories, root, workspace.root);
  const choices = workspace.repositories.filter((entry) => entry !== self && ["own", "reference"].includes(entry.role))
    .map((entry) => ({ value: entry.name, hint: `${entry.role}, ${entry.branch}` }));
  if (!choices.length) {
    out(`${WORKSPACE_CONFIG_PATH} lists no repository besides the Primary Repository; nothing to change.\n`);
    return { status: 0 };
  }
  const name = await ui.select({ message: "Which repository should change its role?", choices, unsupported: "repository" });
  const entry = workspace.repositories.find((item) => item.name === name);
  if (!entry) throw new RerunError(`unknown repository: ${name}`);
  const role = entry.role === "own" ? "reference" : "own";
  out(`${role}: ${ROLE_EXPLANATIONS[role]}\n`);
  const plan = roleChangePlan(workspace.root, entry, role);
  if (plan.blocked) {
    out(`Role not changed: ${plan.blocked}\n`);
    return { status: 2 };
  }
  if (plan.move) {
    ui.box([`move ${plan.move.from}`, `  -> ${plan.move.to}`], { title: `${entry.name}: ${entry.role} -> ${role}` });
  }
  if (!(await ui.confirm({ message: plan.move ? `Change ${entry.name} to ${role} and move its local copy?` : `Change ${entry.name} to ${role}?` }))) {
    out("No role changed; nothing changed.\n");
    return { status: 0 };
  }
  return { args: { ...args, roleChange: { name, role, move: plan.move } } };
}

/**
 * The "convert" action (D8): make the Primary Repository the Documentation Repo of a
 * team workspace. The repository itself is never moved; the workspace folders and the
 * listed code repositories are created by the sync after the apply, and the usual
 * preview and approvals cover every file change. Without a saved workspace the root is
 * proposed from the parent of repos/ when the repository lies there, else asked.
 */
async function convertToDocumentation(context: RerunContext): Promise<RerunResult> {
  const { args, ui, out, workspace, root } = context;
  if (!convertible(workspace)) {
    out("This repository is already your Documentation Repo; nothing to convert.\n");
    return { status: 0 };
  }
  ui.box([
    "This repository becomes your team's Documentation Repo:",
    "  - Your team gets a workspace folder with repos/, refs/ and worktrees/.",
    "    This repository is not moved; the workspace map records where it is.",
    "  - Tasks, plans, team knowledge and AI helpers stay here. Code",
    "    repositories get no toolkit files; the AI changes them only in",
    "    separate working copies under worktrees/.",
    "  - New team files: team/README.md, the orientation file, workspace.json",
    "    and project.json. Existing files change only after you approve",
    "    each change.",
  ], { title: "Make this the Documentation Repo" });
  const proposed = workspace?.root ?? defaultRoot(root) ?? undefined;
  const workspaceRoot = args.workspaceRoot ?? proposed ??
    await ui.input({ message: "workspace folder (holds repos/, refs/ and worktrees/)" });
  if (!workspaceRoot) return { status: 2 };
  if (!(await ui.confirm({ message: "Make this repository the Documentation Repo of a team workspace?" }))) {
    out("Not converted; nothing changed.\n");
    return { status: 0 };
  }
  const added: RepositoryEntry[] = [];
  const listed = () => [...(workspace?.repositories ?? []), ...added];
  for (let entry = await context.promptRepository(listed, { documentation: true }); entry;
    entry = await context.promptRepository(listed, { documentation: true })) added.push(entry);
  return {
    args: {
      ...args,
      worktreeLocation: "workspace",
      workspaceRoot,
      primaryRole: "documentation",
      convert: true,
      ...(added.length && { addRepositories: [...(args.addRepositories ?? []), ...added] }),
    },
  };
}
