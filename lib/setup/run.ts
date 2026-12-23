// One CLI operation: new setup, maintenance menu or generate.
import { realpathSync } from "node:fs";
import { basename } from "node:path";

import { runGeneration } from "../generate.ts";
import { findGitRoot } from "../git.ts";
import { JoinError, describeJoin, joinedWorkspace } from "../join.ts";
import type { JoinedWorkspace } from "../join.ts";
import { TOOLKIT_ROOT, expandHome, isWithin, listHosts, loadProfile, resolveLoose } from "../profiles.ts";
import { PROJECT_CONFIG_PATH, readProject } from "../project-config.ts";
import { ACTION_STEPS, chooseAction, convertible, installedWorkspace, prepareAction, settingsHeader } from "../rerun.ts";
import type { InstalledWorkspace } from "../rerun.ts";
import { ManagedStateError } from "../state/errors.ts";
import { loadLocalPreferences } from "../state/preferences.ts";
import type { Preferences } from "../state/preferences.ts";
import { applyWrite as applyManagedWrite } from "../state/writes.ts";
import { describeTarget, detectTarget } from "../target-state.ts";
import type { TargetState } from "../target-state.ts";
import { CancelledError } from "../ui/index.ts";
import type { Ui } from "../ui/index.ts";
import { WORKSPACE_SCRIPT_PATH, documentationEntry, readWorkspace } from "../workspace-config.ts";
import { WORKTREE_SKILL, describeBootstrap, detectBootstrap } from "../worktree-config.ts";
import { runSetup } from "./apply-setup.ts";
import type { SetupIo } from "./apply-setup.ts";
import type { CliArgs, SetupArgs } from "./args.ts";
import { askBootstrap, editBootstrap, isEmptyBootstrap } from "./bootstrap.ts";
import { CliError } from "./errors.ts";
import { runWorkspaceSync } from "./follow-up.ts";
import { flagMode, resolveMode } from "./mode.ts";
import { applyTeamSettings } from "./preferences.ts";
import { adoptListedName, resolvePrimary } from "./primary.ts";
import type { PrimaryEntry } from "./primary.ts";
import { DEFERRED_HOST_STEPS, SETUP_STEPS, createProgress } from "./progress.ts";
import { promptRepository, showWorkspaceIntro, valueOr } from "./prompts.ts";
import { runStructure } from "./structure.ts";

function checkOverlap(path: string): void {
  if (isWithin(path, TOOLKIT_ROOT) || isWithin(TOOLKIT_ROOT, path)) {
    throw new CliError("target and external toolkit source trees must not overlap");
  }
}

/** A target that holds an installation. */
type InstallationState = Extract<TargetState, { kind: "installation" }>;

/** The repository root of an installation found at a Workspace Root (several → question). */
async function installationRoot(state: InstallationState, args: CliArgs, ui: Ui): Promise<string> {
  if (state.candidates === undefined) return state.root;
  if (state.root) return state.root;
  if (args.nonInteractive) {
    throw new CliError(`several Primary Repositories in ${state.workspaceRoot}/repos: pass one of them as target (${state.candidates.join(", ")})`);
  }
  return ui.select({ message: "Primary Repository", choices: state.candidates, unsupported: "Primary Repository" });
}

/** Run one CLI operation. */
export async function run(args: CliArgs, { ui, out = ui.out, applyWrite = applyManagedWrite }: SetupIo): Promise<number> {
  const target = await valueOr(args.target, "target directory", args.nonInteractive,
    () => ui.input({ message: "target directory" }));
  // The interactive flow is setup; generate stays available through --operation generate (R16).
  const operation = args.operation ?? "setup";
  if (operation === "generate") {
    const root = findGitRoot(target);
    checkOverlap(root);
    return runGenerate(root, args, { ui, out });
  }
  const state = detectTarget(target);
  const stateRoot = "root" in state ? state.root : undefined;
  checkOverlap(stateRoot ?? state.target);
  if (state.kind !== "repo" && !(state.kind === "installation" && !state.candidates)) out(`${describeTarget(state)}\n`);
  const installed = state.kind === "installation" ? { state, root: await installationRoot(state, args, ui) } : null;
  let root = installed?.root ?? stateRoot;
  if (root && (args.primaryRepo !== undefined || args.primaryName !== undefined)) {
    throw new CliError("--primary-repo and --primary-name apply only to a target without a Git repository");
  }
  const preferences = root ? loadLocalPreferences(root) : {};
  if (installed) return runInstallation(installed.state, installed.root, preferences, args, { ui, out, applyWrite });
  // A Primary Repository cloned from --primary-repo may bring committed team settings
  // (project.json) that decide the host: then the host is asked only after stage 1.
  const deferHost = !root && !args.host && args.primaryRepo !== undefined;
  const progress = createProgress(ui, deferHost ? DEFERRED_HOST_STEPS : SETUP_STEPS);
  let project = root ? readProject(root) : null;
  if (args.host || preferences.host || project) progress.skip("Host");
  if (flagMode(args) || (root && (preferences.worktree_location || args.nonInteractive))) progress.skip("Mode");
  if (root) progress.skip("Documentation Repo", "Structure");
  let setupArgs = applyTeamSettings(project, args);
  const askHost = () => ui.select({ message: "host", choices: listHosts(), initial: "copilot-vscode" });
  let host: string | undefined;
  if (!deferHost) {
    progress.enter("Host");
    host = await valueOr(setupArgs.host || preferences.host, "host", args.nonInteractive, askHost);
    loadProfile(host);
  }
  progress.enter("Mode");
  const mode = await resolveMode(state, root, args, preferences, ui);
  if (mode === "single") progress.skip("Documentation Repo");
  let structure: string[] = [];
  let initialized = false;
  let primaryEntry: PrimaryEntry | null = null;
  if (!root) {
    let primary: PrimaryEntry | undefined;
    if (mode === "workspace") {
      if (args.workspaceRoot !== undefined && resolveLoose(expandHome(args.workspaceRoot)) !== state.target) {
        throw new CliError(`in workspace mode the target is the Workspace Root; --workspace-root must be ${state.target} or omitted`);
      }
      progress.enter("Documentation Repo");
      if (!args.nonInteractive) showWorkspaceIntro(ui);
      primary = await resolvePrimary(state, args, ui, out);
    }
    progress.enter("Structure");
    const result = await runStructure(state, mode, primary, args, ui, out);
    if (!result) return 2;
    root = findGitRoot(result.root);
    structure = result.completed;
    initialized = result.initialized;
    // primary is set exactly when the mode is workspace.
    if (primary) {
      const workspaceRoot = realpathSync(state.target);
      setupArgs = { ...setupArgs, worktreeLocation: "workspace", workspaceRoot, assumedPrimaryRole: primary.role, introShown: true };
      primaryEntry = primary;
      if (primary.url) {
        // Joining (R9): the cloned Primary Repository brings the committed repository list.
        let joined: JoinedWorkspace | null;
        try {
          if (result.cloned && primary.derived) {
            const adopted = adoptListedName(root, workspaceRoot, out);
            if (adopted) {
              structure.push(`renamed ${root} to ${adopted}`);
              root = adopted;
              primaryEntry = { ...primary, name: basename(adopted) };
            }
          }
          joined = joinedWorkspace(root, workspaceRoot);
        } catch (error) {
          if (error instanceof JoinError || error instanceof ManagedStateError) {
            throw new CliError(`${error.message}\n  The folders and repositories created before stay; no toolkit files were written.`);
          }
          throw error;
        }
        if (joined) out(describeJoin(joined));
        project = joined?.project ?? null;
        if (project) progress.skip("Host");
      }
    }
    try {
      if (project) {
        // A host answered before the clone gives way to the committed team host.
        if (host && !args.host && host !== project.hosts[0]) {
          out(`Host: ${PROJECT_CONFIG_PATH} sets the team host ${project.hosts[0]}; it replaces the answer ${host}\n`);
        }
        setupArgs = applyTeamSettings(project, setupArgs);
        host = setupArgs.host;
      } else if (deferHost) {
        progress.enter("Host");
        host = await valueOr(undefined, "host", args.nonInteractive, askHost);
      }
    } catch (error) {
      if (error instanceof CliError) {
        throw new CliError(`${error.message}\n  The folders and repositories created before stay; no toolkit files were written.`);
      }
      if (error instanceof CancelledError) error.completed = structure;
      throw error;
    }
  } else if (mode === "workspace" && !setupArgs.worktreeLocation) {
    setupArgs = { ...setupArgs, worktreeLocation: "workspace" };
  }
  if (host === undefined) throw new CliError("missing required value: host");
  const profile = loadProfile(host);
  try {
    return await runSetup(root, profile, preferences, setupArgs, { ui, out, applyWrite, mode, structure, initialized, primaryEntry, progress });
  } catch (error) {
    // Cancelling after stage 1 keeps its structure; name it (R18).
    if (error instanceof CancelledError && structure.length) error.completed = structure;
    throw error;
  }
}

/**
 * Rerun on an existing installation (R12): the maintenance menu, or the update path
 * when flags decide (1.0.0 behavior). Menu actions reuse the setup building blocks.
 */
async function runInstallation(
  state: InstallationState,
  root: string,
  preferences: Preferences,
  args: CliArgs,
  { ui, out, applyWrite }: Required<SetupIo>,
): Promise<number> {
  let workspace: InstalledWorkspace | null;
  try {
    workspace = installedWorkspace(root, preferences);
  } catch (error) {
    if (!(error instanceof ManagedStateError)) throw error;
    workspace = null;
  }
  const project = readProject(root);
  out(settingsHeader(root));
  const action = await chooseAction({ args, ui, workspace });
  const progress = createProgress(ui, ACTION_STEPS[action]);
  const prepared = await prepareAction(action, {
    args,
    ui,
    out,
    workspace,
    root,
    host: project?.hosts[0] ?? preferences.host,
    project,
    progress,
    hosts: listHosts,
    optionalSkills: (host) => loadProfile(host).optionalSkills.map(([name]) => name).filter((name) => name !== WORKTREE_SKILL),
    promptRepository: (listed, options = {}) => promptRepository(ui, out,
      (name) => [{ name: basename(root) }, ...listed()].some((entry) => entry.name.toLowerCase() === name.toLowerCase()),
      { documentation: options.documentation ?? Boolean(workspace && documentationEntry(workspace.repositories)) }),
    askBootstrap: async () => {
      if (!args.includeOptional.includes(WORKTREE_SKILL)) return null;
      if (!(await ui.confirm({ message: "Change the worktree bootstrap steps?" }))) return null;
      const proposal = detectBootstrap(root);
      if (isEmptyBootstrap(proposal)) {
        // Nothing detected: go straight to entering the steps (blank answers store none).
        out("No worktree bootstrap steps detected; enter them below.\n");
        return editBootstrap(ui, out);
      }
      out(`Worktree bootstrap proposal (detected in the repository):\n${describeBootstrap(proposal)}`);
      return askBootstrap(proposal, ui, out);
    },
    sync: async () => {
      try {
        return await runWorkspaceSync(root, out, ui);
      } catch (error) {
        if (error instanceof CancelledError) {
          error.done = [`workspace sync interrupted (finished clones stay); rerun: bun ${WORKSPACE_SCRIPT_PATH} sync`];
        }
        throw error;
      }
    },
  });
  if ("status" in prepared) return prepared.status;
  let setupArgs = applyTeamSettings(project, prepared.args);
  // --primary-role documentation on an installation that is not a Documentation Repo yet
  // is the conversion (D8); the worktree workflow belongs to the workspace.
  if (action === "update" && setupArgs.primaryRole === "documentation" && !setupArgs.convert && convertible(readWorkspace(root))) {
    setupArgs = { ...setupArgs, convert: true };
  }
  if (setupArgs.convert && !setupArgs.includeOptional.includes(WORKTREE_SKILL)) {
    setupArgs = { ...setupArgs, includeOptional: [...setupArgs.includeOptional, WORKTREE_SKILL] };
  }
  const host = await valueOr(setupArgs.host || preferences.host, "host", setupArgs.nonInteractive,
    () => ui.select({ message: "host", choices: listHosts(), initial: "copilot-vscode" }));
  const profile = loadProfile(host);
  const mode = await resolveMode(state, root, setupArgs, preferences, ui);
  const finalArgs: SetupArgs = mode === "workspace" && !setupArgs.worktreeLocation ? { ...setupArgs, worktreeLocation: "workspace" } : setupArgs;
  return runSetup(root, profile, preferences, finalArgs, { ui, out, applyWrite, mode, progress });
}

async function runGenerate(root: string, args: CliArgs, { ui, out }: Pick<Required<SetupIo>, "ui" | "out">): Promise<number> {
  const preferences = loadLocalPreferences(root);
  // Generation writes elsewhere; the team host is only its default.
  const host = await valueOr(args.host || readProject(root)?.hosts[0] || preferences.host, "host", args.nonInteractive,
    () => ui.select({ message: "host", choices: listHosts(), initial: "copilot-vscode" }));
  const profile = loadProfile(host);
  const outputDir = await valueOr(args.outputDir, "separate output directory", args.nonInteractive,
    () => ui.input({ message: "separate output directory" }));
  return runGeneration({
    root,
    profile,
    outputDir,
    includeOptional: args.includeOptional,
    approveChange: args.approveChange,
    authorize: args.authorize,
    nonInteractive: args.nonInteractive,
    out,
    confirm: () => ui.confirm({ message: "Write these toolkit files now?" }),
  });
}
