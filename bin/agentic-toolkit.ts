#!/usr/bin/env bun
// agentic-toolkit command-line entry point (replaces the removed Python CLI).
// setup manages generated files in a target Git working tree; generate writes
// ordinary files into a separate output directory.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { runGeneration } from "../lib/generate.ts";
import { checkIgnore, commitPaths, findGitRoot, isTracked } from "../lib/git.ts";
import { MODES, StructureError, describeStep, executeStructure, isComplete, planStructure } from "../lib/structure-plan.ts";
import { TargetError, describeTarget, detectTarget } from "../lib/target-state.ts";
import { buildInstallPlan } from "../lib/install-plan.ts";
import { JoinError, describeJoin, joinedWorkspace, listedPrimaryName } from "../lib/join.ts";
import { renderNextSteps } from "../lib/next-steps.ts";
import { ACTION_STEPS, RerunError, chooseAction, convertible, describeRemoval, installedWorkspace, prepareAction, removeRepositories, settingsHeader } from "../lib/rerun.ts";
import { approval, parseApprovals, parseDeletionApprovals } from "../lib/state/approvals.ts";
import { ManagedConflict, ManagedStateError } from "../lib/state/errors.ts";
import { LOCAL_PATH, RECORD_PATH, resolveDestination } from "../lib/state/paths.ts";
import { loadLocalPreferences, serializePreferences } from "../lib/state/preferences.ts";
import { loadRecord, saveRecord, sha256 } from "../lib/state/record.ts";
import { writeBytes } from "../lib/state/write-bytes.ts";
import { applyDeletion, applyWrite as applyManagedWrite } from "../lib/state/writes.ts";
import { previewWrite, summarizeNewFiles } from "../lib/preview.ts";
import { runProcess } from "../lib/process.ts";
import { PROJECT_CONFIG_PATH, projectFor, projectOutputs, readProject } from "../lib/project-config.ts";
import { ProfileError, TOOLKIT_ROOT, expandHome, isWithin, listHosts, loadProfile, resolveLoose } from "../lib/profiles.ts";
import {
  WORKTREE_CONFIG_PATH,
  WORKTREE_IGNORE_CONTENT,
  WORKTREE_LOCATIONS,
  WORKTREE_SKILL,
  describeBootstrap,
  detectBootstrap,
  readBootstrap,
  readRepoBootstraps,
  repoBootstrapOutputs,
  repoBootstrapPath,
  resolveLocation,
  validateBootstrap,
  worktreeIgnorePath,
  worktreeOutputs,
} from "../lib/worktree-config.ts";
import {
  PRIMARY_ROLES,
  ROLE_EXPLANATIONS,
  WORKSPACE_CONFIG_PATH,
  WORKSPACE_SCRIPT_PATH,
  defaultRoot,
  deriveName,
  describeWorkspace,
  documentationEntry,
  mergeRepositories,
  normalizeUrl,
  parseRepositoryFlag,
  planFolders,
  planRepositories,
  proposeBranch,
  proposeRepository,
  readWorkspace,
  repositoryPath,
  roleChangePlan,
  selfRepository,
  targetRepository,
  taskOutputs,
  teamWrites,
  validateRepositories,
  workspaceOutputs,
} from "../lib/workspace-config.ts";
import { CancelledError, UiError, createUi } from "../lib/ui/index.ts";
import { DEFAULT_INDEX_FILE, indexFileProblem, trackedRootLayoutMessage, trackedRootLayoutPaths, validBranch, validIndexFile, validName, validUrl } from "../core/bin/workspace.ts";

const USAGE = `usage: agentic-toolkit [target] [--operation setup|generate] [--host HOST]
                       [--mode single|workspace] [--primary-repo URL[#BRANCH]] [--primary-name NAME]
                       [--primary-role own|documentation]
                       [--include-optional SKILL]...
                       [--worktree-location repo|home|custom|workspace]
                       [--worktree-base PATH] [--workspace-root PATH]
                       [--workspace-repo NAME=URL[#BRANCH][:documentation|own|reference]]...
                       [--remove-workspace-repo NAME]...
                       [--workspace-index-file NAME.md]
                       [--worktree-copy PATH]...
                       [--worktree-command CMD]... [--no-worktree]
                       [--output-dir PATH] [--approve-change PATH=BEFORE:AFTER]...
                       [--approve-delete PATH=SHA256]... [--authorize] [--initial-commit]
                       [--non-interactive]

Preview or manage portable agent skills in a Git working tree. A missing,
empty or non-repository target is first given its structure (stage 1):
--mode single runs git init in the target; --mode workspace creates the
Workspace Root with repos/, refs/, worktrees/ and the Primary Repository in
repos/<name>/ (cloned from --primary-repo, else git init with --primary-name).
A cloned Primary Repository with a committed workspace.json joins that
workspace. --primary-role documentation lists the Primary Repository as the
team's Documentation Repo on first workspace setup (default documentation); code
repositories listed next to it receive no toolkit files. Its first setup writes
the team settings (host, optional skills) to .agentic-toolkit/project.json; a
joining member takes them from there, and a differing --host stops. Change them
through the settings menu. --initial-commit
approves committing the toolkit files as the first commit of a repository that
setup created with git init.
An existing installation (target in the Primary Repository or a Workspace Root)
opens a menu: add, remove or sync repositories, update the toolkit, change
settings. Flags select the update without the menu; --workspace-repo adds and
--remove-workspace-repo removes a workspace.json entry (the clone stays).
--workspace-index-file names the generated workspace map (default INDEX.md): letters,
digits, '.', '_' or '-', ending in .md, not starting with '.', not index.md or README.md.
`;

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
};

export class UsageError extends Error {}

export class CliError extends Error {}

export function parseCliArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) {
    throw new UsageError(`unrecognized arguments: ${positionals.slice(1).join(" ")}`);
  }
  if (values.operation !== undefined && !["setup", "generate"].includes(values.operation)) {
    throw new UsageError(`argument --operation: invalid choice: '${values.operation}' (choose from 'setup', 'generate')`);
  }
  const location = values["worktree-location"];
  if (location !== undefined && !WORKTREE_LOCATIONS.includes(location)) {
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
  if (mode !== undefined && !MODES.includes(mode)) {
    throw new UsageError(`argument --mode: invalid choice: '${mode}' (choose from 'single', 'workspace')`);
  }
  const primaryRole = values["primary-role"];
  if (primaryRole !== undefined && !PRIMARY_ROLES.includes(primaryRole)) {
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
    operation: values.operation,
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

/** Return a given value; fail without interaction; otherwise ask. */
async function valueOr(value, label, nonInteractive, ask) {
  if (value) return value;
  if (nonInteractive) throw new CliError(`missing required value: ${label}`);
  return ask();
}

/** Ignore rules of the root layout, each with a path probe that the rule must ignore. */
const rootLayoutIgnores = (indexFile) => [
  { probe: "repos/x", rule: "/repos/" },
  { probe: "refs/x", rule: "/refs/" },
  { probe: "worktrees/x", rule: "/worktrees/" },
  { probe: indexFile, rule: `/${indexFile}` },
];

/**
 * Return new .gitignore bytes that ignore local settings (and, in the root layout, the
 * workspace folders and the index), or null when everything is already ignored.
 */
function ensureIgnores(root, { local = true, rootLayout = false, indexFile = DEFAULT_INDEX_FILE } = {}) {
  if (local && isTracked(root, LOCAL_PATH)) {
    throw new CliError("local settings path is tracked; refusing to write personal preferences");
  }
  if (rootLayout) {
    const tracked = trackedRootLayoutPaths(root, indexFile);
    if (tracked.length) throw new CliError(trackedRootLayoutMessage(tracked, indexFile).replace(/\. Nothing was created$/, ". Nothing was written"));
  }
  const wanted = [];
  if (local && !checkIgnore(root, LOCAL_PATH, { noIndex: true })) wanted.push({ rule: LOCAL_PATH, local: true });
  if (rootLayout) {
    for (const item of rootLayoutIgnores(indexFile)) if (!checkIgnore(root, item.probe, { noIndex: true })) wanted.push(item);
  }
  if (!wanted.length) return null;
  const ignorePath = join(root, ".gitignore");
  if (existsSync(ignorePath) && lstatSync(ignorePath).isSymbolicLink()) {
    throw new CliError(".gitignore is a symlink; refusing to modify it");
  }
  const current = existsSync(ignorePath) ? readFileSync(ignorePath) : Buffer.alloc(0);
  const lines = current.toString("latin1").split(/\r\n|\r|\n/);
  for (const item of wanted) {
    if (lines.includes(item.rule)) {
      throw new CliError(item.local
        ? ".gitignore contains a rule that does not effectively ignore local settings"
        : `.gitignore contains ${item.rule}, which does not effectively ignore it (a later negation?)`);
    }
  }
  const last = current.length ? current[current.length - 1] : null;
  const separator = last === null || last === 0x0a || last === 0x0d ? "" : "\n";
  return Buffer.concat([current, Buffer.from(`${separator}${wanted.map((item) => item.rule).join("\n")}\n`, "ascii")]);
}

/** True when the workspace root is the target itself (root layout). */
function sameDirectory(left, right) {
  return resolveLoose(left) === resolveLoose(right);
}

const NO_BOOTSTRAP = Object.freeze({ copy: [], commands: [] });

/**
 * Resolve the bootstrap steps stored in shared .agentic-toolkit/worktree.json.
 * --worktree-copy / --worktree-command each replace only their own list; an absent
 * flag keeps the existing list, or stores none on first setup (detected steps are
 * never stored unconfirmed). Without flags an existing configuration is kept
 * without a question; only first setup asks to confirm the detected proposal.
 */
async function confirmBootstrap(root, args, ui, out) {
  // Steps confirmed in the rerun menu's "change settings" replace the stored ones.
  if (args.bootstrapOverride) return args.bootstrapOverride;
  const existing = readBootstrap(root);
  if (args.worktreeCopy.length || args.worktreeCommand.length) {
    const base = existing ?? NO_BOOTSTRAP;
    const given = validateBootstrap({
      copy: args.worktreeCopy.length ? [...new Set(args.worktreeCopy)] : base.copy,
      commands: args.worktreeCommand.length ? args.worktreeCommand : base.commands,
    });
    out(`Worktree bootstrap steps (from --worktree-copy / --worktree-command):\n${describeBootstrap(given)}`);
    return given;
  }
  if (existing) {
    const list = (items) => (items.length ? items.join(", ") : "none");
    out(`Worktree bootstrap: keeping ${WORKTREE_CONFIG_PATH} (copy: ${list(existing.copy)}; commands: ${list(existing.commands)})\n`);
    return existing;
  }
  const proposal = detectBootstrap(root);
  if (isEmptyBootstrap(proposal)) {
    // Nothing to confirm: no question, nothing stored.
    out("Worktree bootstrap: no worktree bootstrap steps detected; none stored " +
      "(add them later with --worktree-copy / --worktree-command or the settings menu)\n");
    return NO_BOOTSTRAP;
  }
  out(`Worktree bootstrap proposal (detected in the repository):\n${describeBootstrap(proposal)}`);
  if (args.nonInteractive) {
    if (proposal.copy.length || proposal.commands.length) {
      out("Detected steps are not stored without confirmation; confirm them interactively or pass --worktree-copy / --worktree-command.\n");
    }
    return NO_BOOTSTRAP;
  }
  return askBootstrap(proposal, ui, out);
}

const isEmptyBootstrap = (config) => !config.copy.length && !config.commands.length;

/**
 * Bootstrap steps of each own (code) repository of a documentation workspace, stored
 * in the documentation repository as worktree-repos/<name>.json. An existing file is
 * kept without a question. Without one, steps detected in the repository's clone are
 * proposed like the Primary Repository's (a clone appears only after the sync, so the
 * follow-up after the sync proposes the steps of repositories added in the same run);
 * nothing is stored unconfirmed. Files of repositories no longer listed as own are left out. With
 * `only`, just those repositories are looked at (the follow-up after a sync).
 * @returns {Promise<Map<string, {copy: string[], commands: string[]}>>}
 */
async function confirmRepoBootstraps(root, workspace, args, ui, out, only = null) {
  const existing = readRepoBootstraps(root);
  const configs = new Map();
  const list = (items) => (items.length ? items.join(", ") : "none");
  for (const entry of workspace.repositories.filter((item) => item.role === "own" && (!only || only.includes(item.name)))) {
    const path = repoBootstrapPath(entry.name);
    if (existing.has(entry.name)) {
      const kept = existing.get(entry.name);
      out(`Worktree bootstrap for ${entry.name}: keeping ${path} (copy: ${list(kept.copy)}; commands: ${list(kept.commands)})\n`);
      configs.set(entry.name, kept);
      continue;
    }
    const clone = repositoryPath(workspace.root, entry);
    if (!existsSync(clone)) continue;
    const proposal = detectBootstrap(clone);
    if (isEmptyBootstrap(proposal)) continue;
    out(`Worktree bootstrap proposal for ${entry.name} (detected in ${clone}):\n${describeBootstrap(proposal)}`);
    if (args.nonInteractive) {
      out(`Detected steps are not stored without confirmation; confirm them in an interactive run, or write ${path}.\n`);
      continue;
    }
    const confirmed = await askBootstrap(proposal, ui, out);
    if (!isEmptyBootstrap(confirmed)) configs.set(entry.name, confirmed);
  }
  return configs;
}

/** Ask to store, edit or drop the proposed bootstrap steps; returns the confirmed steps. */
async function askBootstrap(proposal, ui, out) {
  const answer = await ui.select({
    message: "Prepare new working copies with these steps?",
    choices: [
      { value: "yes", key: "y", label: "yes, use these steps" },
      { value: "edit", key: "e", label: "edit the steps" },
      { value: "no", key: "n", label: "no, prepare nothing" },
    ],
    initial: "yes",
    plain: "Prepare new working copies with these steps? [y]es / [e]dit / [n]o, prepare nothing: ",
    fallback: "no",
  });
  if (answer === "yes") return proposal;
  if (answer !== "edit") return NO_BOOTSTRAP;
  return editBootstrap(ui, out);
}

/** Ask the bootstrap steps one by one; returns the confirmed steps. */
async function editBootstrap(ui, out) {
  const copy = [...new Set((await ui.input({ message: "files to copy, comma-separated", optional: true, hint: "blank for none" }))
    .split(",").map((item) => item.trim()).filter(Boolean))];
  const commands = await ui.editList({ message: (index) => `command ${index} to run in new worktrees` });
  const confirmed = validateBootstrap({ copy, commands });
  out(`Confirmed bootstrap steps:\n${describeBootstrap(confirmed)}`);
  return confirmed;
}

const LOCATION_HINTS = {
  repo: "inside the repository, in a folder Git ignores",
  home: "in a folder under your home directory",
  custom: "in a folder you choose",
  workspace: "in the worktrees/ folder of your team workspace",
};

/** Ask the personal worktree location; single mode offers no workspace location (R1). */
async function promptLocation(ui, nonInteractive, mode) {
  if (nonInteractive) return "repo";
  const locations = mode === "single" ? WORKTREE_LOCATIONS.filter((value) => value !== "workspace") : WORKTREE_LOCATIONS;
  return ui.select({
    message: "Where should task working copies go?",
    choices: locations.map((value) => ({ value, hint: LOCATION_HINTS[value] })),
    initial: "repo",
  });
}

/**
 * Resolve location, base and bootstrap steps for optional setup-worktree; null without it.
 * The location and base are personal (local.json); bootstrap steps are shared.
 */
async function worktreeSettings(root, profile, preferences, args, ui, out, mode) {
  if (!args.includeOptional.includes(WORKTREE_SKILL)) return null;
  const workspaceFlags = args.workspaceRoot !== undefined || args.workspaceRepo.length > 0 ||
    Boolean(args.removeWorkspaceRepo?.length) || Boolean(args.addRepositories?.length) || args.primaryRole !== undefined ||
    args.workspaceIndexFile !== undefined;
  // An explicit single mode leaves a saved workspace location behind.
  const saved = mode === "single" && preferences.worktree_location === "workspace" ? undefined : preferences.worktree_location;
  const location = args.worktreeLocation
    ?? (args.worktreeBase ? "custom" : workspaceFlags ? "workspace" : saved)
    ?? (await promptLocation(ui, args.nonInteractive, mode));
  let base = null;
  let workspace = null;
  if (location === "workspace") {
    workspace = await workspaceSettings(root, preferences, args, ui, out);
    base = workspace.root;
  } else if (location === "custom") {
    const saved = preferences.worktree_location === "custom" ? preferences.worktree_base : undefined;
    const given = await valueOr(args.worktreeBase || saved, "custom worktree base", args.nonInteractive,
      () => ui.input({ message: "custom worktree base" }));
    base = resolveLoose(expandHome(given));
    if (isWithin(base, root)) throw new CliError("custom worktree base must be outside the target working tree");
  } else if (args.worktreeBase) {
    throw new CliError("--worktree-base applies only to --worktree-location custom");
  }
  const self = workspace ? selfRepository(workspace.repositories, root, workspace.root) : undefined;
  const repository = self?.name;
  const directory = resolveLocation({ root, worktreesDir: profile.worktreesDir, location, base, repository });
  const rootLayout = Boolean(workspace) && sameDirectory(workspace.root, root);
  if (location !== "repo" && !rootLayout && isWithin(resolveLoose(directory), root)) {
    throw new CliError(`worktree location ${location} resolves inside the target working tree: ${directory}`);
  }
  // The documentation repository never gets a task worktree; only its code repositories do.
  out(self?.role === "documentation"
    ? `Worktree location: workspace (${join(workspace.root, "worktrees")}/<repository>/<slug>; ` +
      `code repositories only: worktree.ts <slug> --repo <repository>)\n`
    : `Worktree location: ${location} (${directory}/<slug>)\n`);
  if (workspace) out(describeWorkspace(workspace.root, root, workspace.repositories, workspace.indexFile));
  const bootstrap = await confirmBootstrap(root, args, ui, out);
  // Another location keeps an existing shared workspace.json and its script as they
  // are, so a teammate's personal location choice never proposes deleting them.
  const kept = workspace ? null : readWorkspace(root);
  // The code repositories' bootstrap steps belong to a documentation workspace; another
  // location keeps existing files unchanged for the same reason.
  const documentation = self?.role === "documentation";
  const repoBootstraps = workspace
    ? (documentation ? await confirmRepoBootstraps(root, workspace, args, ui, out) : new Map())
    : readRepoBootstraps(root);
  return {
    location, base, directory, bootstrap, repoBootstraps,
    workspace: workspace ?? (kept && { kept: true, repositories: kept.repositories, indexFile: kept.index_file }),
  };
}

/**
 * Query the remote default branch of url behind a spinner (R7, R18); the proposal
 * falls back to main when git ls-remote fails or the remote is empty.
 */
async function probeBranch(url, ui) {
  const progress = ui.spinner(`querying the default branch of ${url}`);
  // Ctrl+C terminates git ls-remote and cancels like a prompt (R18).
  const proposal = progress.run
    ? await progress.run((signal) => proposeBranch(url, { signal }))
    : await proposeBranch(url);
  if (proposal.source === "remote") progress.stop(`default branch of ${url}: ${proposal.branch}`);
  else if (proposal.source === "empty") progress.stop(`${url} has no commits yet; proposing ${proposal.branch}`);
  else progress.stop(`git ls-remote failed for ${url}; proposing ${proposal.branch}`, { ok: false });
  return proposal;
}

/** Ask a repository name until a valid, unused one is given. */
async function promptName(ui, out, message, { initial, taken = () => false } = {}) {
  for (;;) {
    const name = await ui.input({ message, initial: initial ?? undefined, optional: true, hint: "required" });
    if (!name) out("A repository name is required.\n");
    else if (!validName(name)) out(`Invalid repository name: ${name} (letters, digits, '.', '_' or '-'; starting with a letter or digit).\n`);
    else if (taken(name)) out(`The name ${name} is already listed; choose another.\n`);
    else return name;
  }
}

/** Ask a branch name until a valid one is given. */
async function promptBranch(ui, out, message, initial) {
  for (;;) {
    const branch = await ui.input({ message, initial });
    if (validBranch(branch)) return branch;
    out(`Invalid branch name: ${branch}\n`);
  }
}

const PROPOSAL_CHOICES = [
  { value: "accept", key: "a", label: "accept" },
  { value: "name", key: "n", label: "change name" },
  { value: "branch", key: "b", label: "change branch" },
  { value: "role", key: "r", label: "change role" },
];

/**
 * Ask for one more repository by URL only (R7); null when the URL is left blank.
 * Name (from the URL), branch (remote default, else main) and role (own in a
 * documentation workspace, else reference) are proposals the user accepts or changes.
 */
async function promptRepository(ui, out, taken, { documentation = false } = {}) {
  let url;
  for (;;) {
    const answer = await ui.input({ message: "add a workspace repository: URL", optional: true });
    if (!answer) return null;
    url = normalizeUrl(answer);
    if (validUrl(url)) break;
    out(`Invalid repository URL: ${answer} (remote URL, file:// URL or local path).\n`);
  }
  const { branch } = await probeBranch(url, ui);
  const entry = proposeRepository(url, branch, { documentation });
  if (!entry.name || taken(entry.name)) {
    if (entry.name) out(`The name ${entry.name} is already listed; choose another.\n`);
    entry.name = await promptName(ui, out, `name for ${url}`, { taken });
  }
  for (;;) {
    out(`proposed: ${entry.name} (${entry.role}, ${entry.branch}) ${entry.url}\n`);
    out(`  ${entry.role}: ${ROLE_EXPLANATIONS[entry.role]}\n`);
    const choice = await ui.select({
      message: `${entry.name}: accept or change`,
      choices: PROPOSAL_CHOICES,
      initial: "accept",
      plain: `${entry.name}: [a]ccept / change [n]ame, [b]ranch or [r]ole (Enter accepts): `,
      unsupported: "choice",
    });
    if (choice === "accept") break;
    if (choice === "name") entry.name = await promptName(ui, out, `${entry.name} name`, { initial: entry.name, taken });
    else if (choice === "branch") entry.branch = await promptBranch(ui, out, `${entry.name} branch`, entry.branch);
    else {
      entry.role = await ui.select({
        message: `${entry.name} role`,
        choices: ["own", "reference"].map((value) => ({ value, hint: ROLE_EXPLANATIONS[value] })),
        initial: entry.role,
        unsupported: "repository role",
      });
    }
  }
  return validateRepositories({ repositories: [entry] }).repositories[0];
}

/**
 * Resolve the workspace root (personal) and the repository list (shared workspace.json).
 * The list starts with an existing workspace.json, else the target as own repository;
 * --workspace-repo replaces or adds entries. Interactive first setup asks for more.
 * An existing list without flags is kept without a question.
 */
async function workspaceSettings(root, preferences, args, ui, out) {
  const saved = preferences.worktree_location === "workspace" ? preferences.workspace_root : undefined;
  const given = args.workspaceRoot || saved;
  const proposed = defaultRoot(root);
  const existing = readWorkspace(root);
  // First workspace setup in an existing repository: the introduction and the role
  // question come before the workspace root question (D3).
  let askedRole = args.assumedPrimaryRole;
  if (!existing && !args.nonInteractive && !args.introShown && !args.convert) showWorkspaceIntro(ui);
  if (!existing && !args.primaryRole && askedRole === undefined) askedRole = await askPrimaryRole(existing, args, ui);
  const answer = given || (args.nonInteractive
    ? proposed
    : await ui.input({ message: "workspace root", initial: proposed ?? undefined }));
  if (!answer) throw new CliError("missing required value: workspace root (pass --workspace-root)");
  const workspaceRoot = resolveLoose(expandHome(answer));
  // The workspace root may be the target itself when the target is the Documentation Repo
  // (root layout); any other root inside the target stays an error, also for own repositories.
  const rootLayout = sameDirectory(workspaceRoot, root);
  if (rootLayout) {
    const documentationRole = existing
      ? Boolean(documentationEntry(existing.repositories)) || (Boolean(args.convert) && args.primaryRole === "documentation")
      : (args.primaryRole ?? askedRole) === "documentation";
    if (!documentationRole) {
      throw new CliError("workspace root must be outside the target working tree (the root may be the target itself only for a Documentation Repo)");
    }
  } else if (isWithin(workspaceRoot, root)) {
    throw new CliError("workspace root must be outside the target working tree");
  }
  const listedSelf = existing ? selfRepository(existing.repositories, root, workspaceRoot) : null;
  // The conversion (D8) turns an own Primary Repository into the documentation one; the
  // other direction stays unsupported.
  const converting = Boolean(args.convert) && args.primaryRole === "documentation" && listedSelf?.role === "own";
  if (args.primaryRole && listedSelf && listedSelf.role !== args.primaryRole && !converting) {
    throw new CliError(
      `--primary-role ${args.primaryRole}: ${WORKSPACE_CONFIG_PATH} lists this repository (${listedSelf.name}) as ${listedSelf.role}; ` +
      "setup does not change the role of a listed Primary Repository",
    );
  }
  // Repositories added without a role are source repositories in a documentation workspace (D4).
  const inDocumentationWorkspace = existing && !converting
    ? Boolean(documentationEntry(existing.repositories)) : (args.primaryRole ?? askedRole) === "documentation";
  const additions = [...args.workspaceRepo.map((value) => parseRepositoryFlag(value, undefined, { documentation: inDocumentationWorkspace })), ...(args.addRepositories ?? [])];
  const listedRoot = existing?.repositories ?? [];
  if (converting) additions.push({ ...listedSelf, role: "documentation" });
  if (args.roleChange) {
    const entry = listedRoot.find((item) => item.name === args.roleChange.name);
    if (!entry) throw new CliError(`change role: ${args.roleChange.name} is not listed in ${WORKSPACE_CONFIG_PATH}`);
    additions.push({ ...entry, role: args.roleChange.role });
  }
  const roleMoves = await planRoleMoves(workspaceRoot, listedRoot, additions, root, args, ui, out);
  const removals = args.removeWorkspaceRepo ?? [];
  let repositories;
  const indexFile = args.workspaceIndexFile ?? existing?.index_file;
  if (existing && !additions.length && !removals.length) {
    out(`Workspace repositories: keeping ${WORKSPACE_CONFIG_PATH} (${existing.repositories.map((entry) => `${entry.name}: ${entry.role}`).join(", ")})\n`);
    repositories = existing.repositories;
  } else {
    let base = existing ? existing.repositories : [];
    if (removals.length) {
      let removal;
      try {
        removal = removeRepositories(base, removals, { root, workspaceRoot });
      } catch (error) {
        if (error instanceof RerunError) throw new CliError(error.message);
        throw error;
      }
      base = removal.repositories;
      out(describeRemoval(removal.removed));
    }
    repositories = mergeRepositories(base, additions);
    if (!selfRepository(repositories, root, workspaceRoot)) {
      const role = args.primaryRole ?? askedRole ?? (await askPrimaryRole(existing, args, ui));
      repositories = mergeRepositories([targetRepository(root, role), ...repositories], []);
    }
    if (!existing && !additions.length && !args.nonInteractive && !args.convert) {
      out(`Workspace repositories so far:\n${repositories.map((entry) => `  ${entry.role}: ${entry.name} ${entry.url} #${entry.branch}\n`).join("")}`);
      const taken = (name) => repositories.some((item) => item.name.toLowerCase() === name.toLowerCase());
      const documentationRepo = repositories.some((item) => item.role === "documentation");
      const ask = () => promptRepository(ui, out, taken, { documentation: documentationRepo });
      for (let entry = await ask(); entry; entry = await ask()) {
        repositories = mergeRepositories(repositories, [entry]);
      }
    }
  }
  const self = selfRepository(repositories, root, workspaceRoot);
  if (!self) {
    throw new CliError(`${WORKSPACE_CONFIG_PATH} lists no own repository for this target (${root}); add it with --workspace-repo NAME=URL:own`);
  }
  const documentation = documentationEntry(repositories);
  if (documentation && documentation !== self) {
    throw new CliError(
      `${WORKSPACE_CONFIG_PATH} lists ${documentation.name} as the documentation repository, but this target is ${self.name}; ` +
      "the documentation repository is always the Primary Repository (run setup in its checkout)",
    );
  }
  return { root: workspaceRoot, repositories, indexFile, previous: existing, roleMoves };
}

/**
 * Role changes among the additions (the rerun action "change role" or --workspace-repo
 * NAME=URL:ROLE replacing a listed entry): the clone moves between repos/ and refs/ only
 * when it is clean and has no linked worktrees (D6). The menu action confirmed the move
 * already; otherwise it needs --authorize, or an interactive yes.
 * @returns {Promise<{name: string, from: string, to: string}[]>} clones to move after the apply
 */
async function planRoleMoves(workspaceRoot, listed, additions, root, args, ui, out) {
  const moves = [];
  for (const addition of additions) {
    const current = listed.find((entry) => entry.name === addition.name);
    if (!current || current.role === addition.role) continue;
    if (current.role === "documentation" || addition.role === "documentation") continue;
    if (selfRepository([current], root, workspaceRoot)) continue;
    const plan = roleChangePlan(workspaceRoot, current, addition.role);
    if (plan.blocked) throw new CliError(`role of ${current.name} not changed: ${plan.blocked}`);
    if (!plan.move) continue;
    const approved = args.authorize || Boolean(args.roleChange);
    if (!approved) {
      if (args.nonInteractive) {
        throw new CliError(`moving the clone of ${current.name} (${current.role} -> ${addition.role}) needs approval; pass --authorize`);
      }
      ui.box([`move ${plan.move.from}`, `  -> ${plan.move.to}`], { title: `${current.name}: ${current.role} -> ${addition.role}` });
      if (!(await ui.confirm({ message: `Move the clone of ${current.name} to ${addition.role}?` }))) {
        throw new CliError(`role of ${current.name} not changed: the clone move was declined`);
      }
    }
    out(`Role of ${current.name}: ${current.role} -> ${addition.role}; the clone moves after the apply (${plan.move.from} -> ${plan.move.to})\n`);
    moves.push({ name: current.name, ...plan.move });
  }
  return moves;
}

const WORKSPACE_INTRO = join(TOOLKIT_ROOT, "lib", "templates", "workspace-intro.txt");

/** The introduction box shown once on interactive first workspace setup. */
function showWorkspaceIntro(ui) {
  ui.box(readFileSync(WORKSPACE_INTRO, "utf8").trimEnd().split("\n"), { title: "Your team workspace" });
}

/**
 * The Primary Repository role on first workspace setup when no flag gives it: the
 * Documentation Repo by default (Enter, and without interaction); "no" gives own.
 * An existing committed workspace.json keeps own: the role then comes from its list.
 */
async function askPrimaryRole(existing, args, ui) {
  if (existing) return "own";
  if (args.nonInteractive) return "documentation";
  return ui.select({
    message: "Is this repository the Documentation Repo?",
    choices: [
      { value: "documentation", key: "y", label: "yes", hint: "holds tasks, plans, team knowledge and AI helpers; your code repositories get no toolkit files" },
      { value: "own", key: "n", label: "no", hint: "this is a code repository you work on" },
    ],
    initial: "documentation",
    plain: "Is this repository the Documentation Repo? [Y/n] ",
    unsupported: "answer",
  });
}

/**
 * The personal preferences after setup. With shared team settings (project.json) the
 * host is a team value and is no longer stored in local.json.
 */
function updatedPreferencesFor(preferences, host, worktree, shared = false) {
  const personalHost = shared ? {} : { host };
  if (worktree?.location === "workspace") {
    return { ...personalHost, worktree_location: worktree.location, worktree_base: null, workspace_root: worktree.base };
  }
  if (worktree) return { ...personalHost, worktree_location: worktree.location, worktree_base: worktree.base };
  const kept = Object.fromEntries(Object.entries(preferences).filter(([key]) => key !== "host"));
  return { ...personalHost, ...kept };
}

/**
 * Apply the committed team settings (project.json) to the setup arguments: the host
 * and the optional skills come from there. A --host or --include-optional that
 * differs stops before any write; only the settings menu changes them (hostSwitch,
 * teamSkills), and project.json is then rewritten through the reviewed diff.
 * @returns {object} arguments with host and includeOptional fixed, or args unchanged without project.json
 */
function applyTeamSettings(project, args) {
  if (!project) return args;
  const [teamHost] = project.hosts;
  if (args.host && args.host !== teamHost && !args.hostSwitch) {
    throw new CliError(
      `--host ${args.host}: ${PROJECT_CONFIG_PATH} sets the team host ${teamHost}; ` +
      "omit --host to use it, or change the team host through the settings menu (rerun setup, change settings)",
    );
  }
  const host = args.hostSwitch ? args.host : teamHost;
  if (args.teamSkills) return { ...args, host };
  const extra = (args.includeOptionalGiven ?? []).filter((name) => !project.skills.includes(name));
  if (extra.length || (args.noWorktree && project.skills.includes(WORKTREE_SKILL))) {
    const given = extra.length ? `--include-optional ${extra.join(", ")}` : "--no-worktree";
    throw new CliError(
      `${given}: ${PROJECT_CONFIG_PATH} sets the team's optional skills (${project.skills.join(", ") || "none"}); ` +
      "change them through the settings menu (rerun setup, change settings)",
    );
  }
  return { ...args, host, includeOptional: [...project.skills] };
}

function samePreferences(left, right) {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/** Hash-bound approval of one reviewed write. */
function writeApproval(plan, write) {
  return approval(plan.operation, write.destination, write.before === null ? null : sha256(write.before), sha256(write.content));
}

/** Show one pending diff and ask its approval; declining an optional diff skips only that file. */
async function askWriteApproval(plan, write, approvals, ui, out) {
  previewWrite(out, write.destination, write.content, write.before, write.optional ? "optional existing-file review" : "existing-file review", { colorize: ui.diff });
  const message = write.optional
    ? `Approve this exact diff for ${write.destination}? (No leaves it unchanged; setup continues.)`
    : `Approve this exact diff for ${write.destination}?`;
  if (await ui.confirm({ message })) {
    approvals.set(write.destination, writeApproval(plan, write));
  }
}

/**
 * Host switch from the settings menu: approve the resulting managed-file changes
 * together instead of one question per file. Covered are diffs of files the record
 * owns (unchanged since setup wrote them; locally modified ones already stopped the
 * plan as a conflict), deletions of such files and the record itself. A diff of a
 * file the record does not own (a user file) is still shown and asked one by one.
 * The single "Write these toolkit files now?" question that follows approves the summary.
 */
async function approveHostSwitch(root, plan, approvals, deletionApprovals, ui, out) {
  const record = loadRecord(root);
  const owned = (write) => write.destination === RECORD_PATH || record.has(write.destination);
  for (const write of plan.reviewWrites) {
    if (owned(write)) approvals.set(write.destination, writeApproval(plan, write));
  }
  for (const pending of plan.reviewDeletions) deletionApprovals.set(pending.destination, pending);
  for (const write of plan.reviewWrites) {
    if (!owned(write)) await askWriteApproval(plan, write, approvals, ui, out);
  }
}

/** Counts and paths of what applying the plan changes (host switch summary). */
function summarizePlan(plan) {
  const groups = [
    ["create", plan.writes.filter((write) => write.action === "create").map((write) => write.destination)],
    ["update", plan.writes.filter((write) => write.action === "update" || write.action === "adopt").map((write) => write.destination)],
    ["delete", plan.deletions.map((deletion) => deletion.destination)],
  ];
  const unchanged = plan.writes.filter((write) => write.action === "unchanged").length;
  const counts = groups.map(([label, paths]) => `${paths.length} to ${label}`).join(", ");
  return [
    `Host switch: ${counts}, ${unchanged} unchanged (managed files approved together; one confirmation below)\n`,
    ...groups.flatMap(([label, paths]) => paths.sort().map((path) => `  ${label}: ${path}\n`)),
  ].join("");
}

/**
 * Remove the folders that the given deletions left empty, deepest first, up to but
 * excluding root. Each folder contained a deleted file, so it was not empty before;
 * a folder with any remaining entry (a user file) stays (rmdir never removes content).
 * @returns {string[]} removed folders, target-relative
 */
function removeEmptiedFolders(root, destinations) {
  const folders = new Set();
  for (const destination of destinations) {
    const parts = destination.split("/");
    for (let depth = parts.length - 1; depth > 0; depth -= 1) folders.add(parts.slice(0, depth).join("/"));
  }
  const removed = [];
  for (const folder of [...folders].sort((a, b) => b.split("/").length - a.split("/").length || (a < b ? -1 : 1))) {
    try {
      const path = resolveDestination(root, folder);
      if (!lstatSync(path).isDirectory() || readdirSync(path).length) continue;
      rmdirSync(path);
      removed.push(folder);
    } catch {
      // gone, not a folder or not removable: leave it
    }
  }
  return removed;
}

/**
 * Show each pending diff or deletion once, directly followed by its approval question.
 * File diffs and deletions come first and the management record last: its proposed
 * diff already assumes every listed change is approved, so one round completes setup.
 */
async function requestInteractiveApprovals(plan, approvals, deletionApprovals, ui, out) {
  const askWrite = (write) => askWriteApproval(plan, write, approvals, ui, out);
  for (const write of plan.reviewWrites) {
    if (write.destination !== RECORD_PATH) await askWrite(write);
  }
  for (const pending of plan.reviewDeletions) {
    out(`proposed deletion: ${pending.destination} (sha256=${pending.before})\n`);
    if (await ui.confirm({ message: "Approve deletion of this exact managed file?" })) {
      deletionApprovals.set(pending.destination, pending);
    }
  }
  for (const write of plan.reviewWrites) {
    if (write.destination === RECORD_PATH) await askWrite(write);
  }
}

/** A few new files are listed as before; more than this many are summarized by area. */
const SUMMARY_THRESHOLD = 5;

/**
 * Interactive runs without --authorize summarize the new files by area and offer their list (D13). Returns
 * true when the new files are summarized only, so the preview leaves them out.
 */
async function summarizeNewFilesFor(plan, args, ui, out) {
  if (args.nonInteractive || args.authorize) return false;
  const created = plan.writes.filter((write) => write.action === "create");
  if (created.length <= SUMMARY_THRESHOLD) return false;
  out(`New files: ${summarizeNewFiles(created)}\n`);
  return !(await ui.confirm({ message: "Show the details?", initial: false }));
}

/**
 * Print the plan. When the items needing review are asked about interactively
 * right after, list them here without their diff so each diff appears once.
 */
function previewPlan(plan, out, { reviewFollows = false, colorize, hideNew = false } = {}) {
  for (const write of plan.writes) {
    if (hideNew && write.action === "create") continue;
    previewWrite(out, write.destination, write.content, write.before, write.action, { colorize });
  }
  for (const write of plan.reviewWrites) {
    const label = write.optional ? "optional, approval required" : "approval required";
    if (reviewFollows) out(`${label}: ${write.destination} (diff shown for review below)\n`);
    else previewWrite(out, write.destination, write.content, write.before, label, { colorize });
  }
  if (!reviewFollows) {
    for (const deletion of plan.reviewDeletions) out(`proposed deletion: ${deletion.destination} (sha256=${deletion.before})\n`);
  }
  for (const deletion of plan.deletions) out(`approved deletion: ${deletion.destination} (sha256=${sha256(deletion.before)})\n`);
}

/**
 * Name each optional write left out for lack of approval. Without a terminal, also name
 * the approval that adds it: it must be given in this run, because the optional writes
 * of a new Documentation Repo are proposed only once.
 */
function reportSkipped(plan, out, nonInteractive) {
  for (const write of plan.skipped ?? []) {
    out(`skipped: ${write.destination} left unchanged${write.note ? `; ${write.note}` : ""}\n`);
    if (!nonInteractive) continue;
    const before = write.before === null ? "-" : sha256(write.before);
    out(
      `  to apply it, pass --approve-change ${write.destination}=${before}:${sha256(write.content)} ` +
      "in this setup run; later reruns do not propose it again\n",
    );
  }
}

/** True when applying the plan would change no file and no preference. */
function isNoOp(plan, preferencesChanged) {
  return !preferencesChanged && !plan.pending.length && !plan.reviewWrites.length && !plan.reviewDeletions.length &&
    !plan.deletions.length && plan.writes.every((write) => write.action === "unchanged");
}

const CONFLICT_RESOLUTIONS = [
  [/^local changes conflict with the proposed update: (.+)$/, (path) => [
    `inspect the local change:     git diff -- ${path}`,
    `revert it (committed file):   git restore -- ${path}`,
    "or move your edits out of this managed file",
  ]],
  [/^managed file is missing; refusing to recreate without resolution: (.+)$/, (path) => [
    `restore it (committed file):  git restore -- ${path}`,
  ]],
  [/^modified obsolete file requires manual resolution: (.+)$/, (path) => [
    `inspect the local change:     git diff -- ${path}`,
    `revert it (committed file):   git restore -- ${path}   (setup then proposes its deletion)`,
    "or keep your copy outside this managed path",
  ]],
];

/** Explain how to resolve a conflict stop; the message names the file. */
function conflictStop(error, root) {
  let steps = ["inspect the named file"];
  for (const [pattern, resolution] of CONFLICT_RESOLUTIONS) {
    const match = pattern.exec(error.message);
    if (match) {
      steps = resolution(match[1]);
      break;
    }
  }
  return new CliError([
    error.message,
    "  Resolve it, then rerun setup:",
    ...steps.map((step) => `    ${step}`),
    "  --approve-change cannot override a conflict.",
    `  Setup stopped before writes; nothing changed in ${root}.`,
  ].join("\n"));
}

/** Apply an approved plan; the management record is written last. */
function applyPlan(root, plan, applyWrite, out) {
  const stateWrite = plan.writes.find((write) => write.destination === RECORD_PATH);
  const applied = [];
  const removed = [];
  try {
    for (const write of plan.writes) {
      if (write === stateWrite) continue;
      if (applyWrite(root, write) !== "unchanged") applied.push(write.destination);
    }
    for (const deletion of plan.deletions) {
      applyDeletion(root, deletion);
      removed.push(deletion.destination);
    }
    if (stateWrite) applyWrite(root, stateWrite);
  } catch (error) {
    removeEmptiedFolders(root, removed);
    try {
      const partial = loadRecord(root);
      for (const destination of applied) {
        const entry = plan.proposedRecord.get(destination);
        const path = resolveDestination(root, destination);
        if (entry && existsSync(path) && lstatSync(path).isFile()) {
          partial.set(destination, { profile_id: entry.profile_id, output_sha256: sha256(readFileSync(path)) });
        }
      }
      for (const destination of removed) partial.delete(destination);
      saveRecord(root, partial);
    } catch (recordError) {
      out(`partial operation: management state recovery also failed: ${recordError.message}\n`);
    }
    out(`partial operation: applied=${JSON.stringify(applied)}; removed=${JSON.stringify(removed)}; failed=${error.message}\n`);
    throw new CliError("operation stopped after a write failure; inspect the reported partial state");
  }
  const folders = removeEmptiedFolders(root, removed);
  if (folders.length) {
    const tops = [...new Set(folders.map((folder) => `${folder.split("/")[0]}/`))].sort();
    out(`removed ${folders.length} folder${folders.length === 1 ? "" : "s"} left empty by the deletions (under ${tops.join(", ")})\n`);
  }
}

function savePreferences(root, preferences) {
  if (!checkIgnore(root, LOCAL_PATH) || isTracked(root, LOCAL_PATH)) {
    throw new CliError("local settings are not effectively Git-ignored; preferences were not saved");
  }
  const path = resolveDestination(root, LOCAL_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeBytes(path, existsSync(path) ? readFileSync(path) : null, serializePreferences(preferences));
}

function buildPlanOrStop(root, profile, options) {
  try {
    return buildInstallPlan(root, profile, "setup", options);
  } catch (error) {
    if (error instanceof ManagedConflict) throw conflictStop(error, root);
    throw error;
  }
}

async function runSetup(root, profile, preferences, args, {
  ui, out, applyWrite, mode, structure = [], initialized = false, primaryEntry = null, progress = null,
}) {
  progress?.enter("Settings");
  const worktree = await worktreeSettings(root, profile, preferences, args, ui, out, mode);
  const project = readProject(root);
  const self = worktree?.location === "workspace" ? selfRepository(worktree.workspace.repositories, root, worktree.base) : null;
  // Team settings are written for a Documentation Repo and kept wherever they exist.
  const shared = Boolean(project) || self?.role === "documentation";
  const updatedPreferences = updatedPreferencesFor(preferences, profile.profileId, worktree, shared);
  const preferencesChanged = !samePreferences(preferences, updatedPreferences);
  const rootLayout = worktree?.location === "workspace" && sameDirectory(worktree.base, root);
  const ignoreContent = preferencesChanged || rootLayout ? ensureIgnores(root, { local: preferencesChanged, rootLayout, indexFile: worktree?.workspace?.indexFile ?? DEFAULT_INDEX_FILE }) : null;
  const approvals = parseApprovals(args.approveChange, "setup");
  const deletionApprovals = parseDeletionApprovals(args.approveDelete, "setup");
  // Every setup installs the task status script; every task skill records its state.
  const extraOutputs = taskOutputs();
  if (worktree) for (const [path, content] of worktreeOutputs(worktree.bootstrap)) extraOutputs.set(path, content);
  if (worktree) for (const [path, content] of repoBootstrapOutputs(worktree.repoBootstraps)) extraOutputs.set(path, content);
  if (worktree?.workspace) {
    for (const [path, content] of workspaceOutputs({ indexFile: worktree.workspace.indexFile, repositories: worktree.workspace.repositories })) extraOutputs.set(path, content);
  }
  if (shared) {
    for (const [path, content] of projectOutputs(projectFor(profile.profileId, args.includeOptional, project))) extraOutputs.set(path, content);
  }
  const worktreeIgnore = worktree?.location === "repo" ? worktreeIgnorePath(profile) : null;
  const localWrites = worktreeIgnore ? new Map([[worktreeIgnore, WORKTREE_IGNORE_CONTENT]]) : new Map();
  if (worktree?.location === "workspace") {
    // A new Documentation Repo gets its free team area and orientation file once; neither is recorded.
    for (const [path, content] of teamWrites(root, self, worktree.workspace.previous, profile.profileId)) localWrites.set(path, content);
  }
  const planOptions = () => ({
    approvals, deletionApprovals, ignoreContent, includeOptional: args.includeOptional, extraOutputs, localWrites,
  });
  let plan = buildPlanOrStop(root, profile, planOptions());
  if (isNoOp(plan, preferencesChanged)) {
    out(`Nothing to change: ${plan.proposedRecord.size} managed files are current.\n`);
    if (worktree?.location === "workspace") workspaceHint(root, worktree, out);
    return 0;
  }
  const reviewFollows = !args.nonInteractive && (plan.reviewWrites.length > 0 || plan.reviewDeletions.length > 0);
  // A host switch from the settings menu approves its managed changes together.
  const hostSwitch = Boolean(args.hostSwitch) && !args.nonInteractive;
  progress?.enter("Toolkit files");
  if (hostSwitch) {
    if (reviewFollows) {
      await approveHostSwitch(root, plan, approvals, deletionApprovals, ui, out);
      plan = buildPlanOrStop(root, profile, planOptions());
    }
    out(summarizePlan(plan));
    // The team settings change is committed for everyone: show its exact diff.
    const team = plan.writes.find((write) => write.destination === PROJECT_CONFIG_PATH && write.action !== "unchanged");
    if (team) previewWrite(out, team.destination, team.content, team.before, `team settings ${team.action}`, { colorize: ui.diff });
  } else {
    const hideNew = await summarizeNewFilesFor(plan, args, ui, out);
    previewPlan(plan, out, { reviewFollows, colorize: ui.diff, hideNew });
    if (reviewFollows) {
      await requestInteractiveApprovals(plan, approvals, deletionApprovals, ui, out);
      plan = buildPlanOrStop(root, profile, planOptions());
    }
  }
  reportSkipped(plan, out, args.nonInteractive);
  for (const pending of plan.pending) out(`approval or resolution required: ${pending}\n`);
  if (plan.pending.length) {
    out("Operation stopped before writes; resolve the listed items and rerun.\n");
    return 2;
  }
  if (!args.authorize && (args.nonInteractive || !(await ui.confirm({ message: "Write these toolkit files now?" })))) {
    out(structure.length
      ? `Cancelled; no toolkit files written. The folders and repositories created before stay (${structure.join("; ")}); rerun setup to continue.\n`
      : "Cancelled; no target files written.\n");
    return 2;
  }
  // Clones of repositories whose role changed move between repos/ and refs/ (D6); the
  // sync below rewrites the workspace map.
  const movedToOwn = [];
  const sourcesToClone = worktree?.location === "workspace" && self?.role === "documentation"
    ? worktree.workspace.repositories
      .filter((entry) => entry.role === "own" && entry !== self && !existsSync(repositoryPath(worktree.base, entry))).map((entry) => entry.name)
    : [];
  applyPlan(root, plan, applyWrite, out);
  for (const move of worktree?.workspace?.roleMoves ?? []) {
    try {
      renameSync(move.from, move.to);
    } catch (error) {
      throw new CliError(`${WORKSPACE_CONFIG_PATH} lists the new role of ${move.name}, but its clone could not be moved (${error.message}); move ${move.from} to ${move.to} by hand`);
    }
    out(`moved: ${move.from} -> ${move.to}\n`);
    if (move.to.startsWith(join(worktree.base, "repos"))) movedToOwn.push(move.name);
  }
  if (preferencesChanged) savePreferences(root, updatedPreferences);
  if (worktreeIgnore && !checkIgnore(root, `${worktreeIgnore.slice(0, -".gitignore".length)}x`)) {
    throw new CliError(`in-repository worktree directory is not Git-ignored: ${worktreeIgnore}`);
  }
  progress?.enter("Finish");
  out(`Setup complete for ${root}; runtime behavior in ${profile.profileId} was not tested.\n`);
  const written = plan.writes.filter((write) => write.action !== "unchanged").map((write) => write.destination);
  let commit = null;
  if (initialized && written.length) {
    try {
      commit = await offerInitialCommit(root, plan, profile, args, ui, out);
    } catch (error) {
      // Cancelling after the stage 2 approval names what is already done (R18).
      if (error instanceof CancelledError) error.done = [...structure, `toolkit files written to ${root} (not committed)`];
      throw error;
    }
  }
  let failures = 0;
  if (worktree?.location === "workspace") {
    try {
      failures = await runWorkspaceSync(root, out, ui);
    } catch (error) {
      // Ctrl+C during the sync (R18): the applied setup stays; name it and the rerun.
      if (error instanceof CancelledError) {
        error.done = [
          ...structure,
          `toolkit files written to ${root} (${commit?.commit ? `committed: ${commit.commit}` : "not committed"})`,
          `workspace sync interrupted (finished clones stay); rerun: bun ${WORKSPACE_SCRIPT_PATH} sync`,
        ];
      }
      throw error;
    }
  }
  let followUp = [];
  if (worktree?.location === "workspace" && self?.role === "documentation") {
    followUp = await followUpBootstraps({
      root, profile, worktree, args, ui, out, applyWrite, planOptions, candidates: [...sourcesToClone, ...movedToOwn],
    });
    written.push(...followUp);
  }
  const workspaceRoot = worktree?.location === "workspace" ? worktree.base : null;
  out(renderNextSteps({
    root,
    host: profile.profileId,
    workspaceRoot,
    indexFile: worktree?.workspace?.indexFile,
    commit,
    uncommitted: (!commit?.commit && written.some((path) => path !== LOCAL_PATH)) || followUp.length > 0,
    newSources: worktree?.location === "workspace" && self?.role === "documentation"
      ? [...new Set([...sourcesToClone, ...movedToOwn])].filter((name) => worktree.workspace.repositories.some((entry) => entry.name === name && entry.role === "own"))
      : [],
    worktree: Boolean(worktree),
    localUrl: Boolean(initialized && primaryEntry && self && !primaryEntry.url && self.url === root),
    primaryName: self?.name ?? null,
    primaryRole: self?.role ?? "own",
    failures,
  }));
  return failures || commit?.failed ? 1 : 0;
}

/**
 * Bootstrap steps of source repositories whose clone appeared in this run (cloned by the
 * sync or moved to repos/): proposed after the sync, stored through one follow-up plan
 * that contains only these files and gets the usual preview and approval. Repositories
 * with a stored file are skipped; nothing is stored unconfirmed.
 * @returns {Promise<string[]>} destinations written
 */
async function followUpBootstraps({ root, profile, worktree, args, ui, out, applyWrite, planOptions, candidates }) {
  const stored = readRepoBootstraps(root);
  const names = candidates.filter((name) => !stored.has(name)
    && worktree.workspace.repositories.some((entry) => entry.name === name && entry.role === "own"));
  if (!names.length) return [];
  const added = await confirmRepoBootstraps(root, worktree.workspace, args, ui, out, names);
  if (!added.size) return [];
  const options = planOptions();
  const extraOutputs = new Map(options.extraOutputs);
  for (const [path, content] of repoBootstrapOutputs(added)) extraOutputs.set(path, content);
  const followOptions = { ...options, extraOutputs, ignoreContent: null, localWrites: new Map() };
  let plan = buildPlanOrStop(root, profile, followOptions);
  if (isNoOp(plan, false)) return [];
  const reviewFollows = !args.nonInteractive && (plan.reviewWrites.length > 0 || plan.reviewDeletions.length > 0);
  const changedOf = (value) => ({ ...value, writes: value.writes.filter((write) => write.action !== "unchanged") });
  const hideNew = await summarizeNewFilesFor(changedOf(plan), args, ui, out);
  previewPlan(changedOf(plan), out, { reviewFollows, colorize: ui.diff, hideNew });
  if (reviewFollows) {
    await requestInteractiveApprovals(plan, followOptions.approvals, followOptions.deletionApprovals, ui, out);
    plan = buildPlanOrStop(root, profile, followOptions);
  }
  const changed = changedOf(plan);
  if (plan.pending.length) {
    for (const pending of plan.pending) out(`approval or resolution required: ${pending}\n`);
    out("Bootstrap steps not stored; resolve the listed items and rerun.\n");
    return [];
  }
  if (!args.authorize && (args.nonInteractive || !(await ui.confirm({ message: "Write these toolkit files now?" })))) {
    out("Bootstrap steps not stored.\n");
    return [];
  }
  applyPlan(root, plan, applyWrite, out);
  return changed.writes.map((write) => write.destination);
}

/** Commit message of the first-commit offer (R11). */
function initialCommitMessage(profile) {
  return `Add agentic-toolkit setup for ${profile.profileId}`;
}

/**
 * Offer committing the written toolkit files as the first commit of a repository
 * that this run created with git init (R11). The commit is limited to the toolkit
 * paths that are not Git-ignored; it needs its own approval (--initial-commit or
 * an interactive yes). Returns the commit, a failure, or null when declined.
 */
async function offerInitialCommit(root, plan, profile, args, ui, out) {
  const paths = [...new Set(plan.writes.map((write) => write.destination))]
    .filter((path) => existsSync(resolveDestination(root, path)) && !checkIgnore(root, path))
    .sort();
  if (!paths.length) return null;
  const message = initialCommitMessage(profile);
  const tops = [...new Set(paths.map((path) => (path.includes("/") ? `${path.split("/")[0]}/` : path)))];
  ui.box([
    `git commit -m "${message}"`,
    `${paths.length} toolkit files: ${tops.join(", ")}`,
    "other files in the repository are not committed",
  ], { title: "First commit" });
  const approved = args.initialCommit ||
    (!args.nonInteractive && await ui.confirm({ message: "Create this first commit?" }));
  if (!approved) {
    out(args.nonInteractive ? "First commit not created (pass --initial-commit to approve it).\n" : "First commit not created.\n");
    return null;
  }
  const result = commitPaths(root, paths, message);
  if (result.status !== 0) {
    out(`First commit failed: ${result.detail}\n`);
    return { failed: result.detail };
  }
  out(`First commit created: ${result.commit}\n`);
  return { commit: result.commit, message };
}

/** After an unchanged rerun, name a pending workspace sync instead of running it. */
function workspaceHint(root, worktree, out) {
  const pending = planFolders(worktree.base).length ||
    planRepositories(worktree.base, root, worktree.workspace.repositories).some(({ action }) => action === "clone");
  if (pending) out(`Workspace folders or clones are missing; run: bun ${WORKSPACE_SCRIPT_PATH} sync\n`);
}

/**
 * Run the installed workspace script once after an approved workspace setup: it creates
 * the folders, clones the listed repositories, fast-forwards existing clones and writes
 * INDEX.md. Returns nonzero when a repository could not be synced. On a terminal a
 * spinner runs and the script's lines appear as they arrive; plain output prints them
 * when the script ends. Ctrl+C terminates the script and throws CancelledError (R18).
 */
async function runWorkspaceSync(root, out, ui) {
  out(`Workspace sync: bun ${WORKSPACE_SCRIPT_PATH} sync\n`);
  const command = [join(root, ...WORKSPACE_SCRIPT_PATH.split("/")), "sync"];
  const sync = (signal, onOutput) => runProcess(process.execPath, command, { cwd: root, signal, onStdout: onOutput, onStderr: onOutput });
  let result;
  if (ui?.tty) {
    const progress = ui.spinner("syncing the workspace");
    let partial = "";
    const onOutput = (chunk) => {
      partial += chunk;
      const end = partial.lastIndexOf("\n");
      if (end < 0) return;
      progress.log(partial.slice(0, end + 1));
      partial = partial.slice(end + 1);
    };
    result = await progress.run((signal) => sync(signal, onOutput));
    if (partial) progress.log(`${partial}\n`);
    const ok = !result.error && result.status === 0;
    progress.stop(ok ? "workspace sync finished" : "workspace sync did not complete", { ok });
  } else {
    result = await (ui?.interruptible ?? ((work) => work()))((signal) => sync(signal));
    if (result.stdout) out(result.stdout);
    if (result.stderr) out(result.stderr);
  }
  if (result.error || result.status !== 0) {
    out(`Setup files were applied, but the workspace sync did not complete; resolve the reported repositories and rerun: bun ${WORKSPACE_SCRIPT_PATH} sync\n`);
    return 1;
  }
  return 0;
}

function checkOverlap(path) {
  if (isWithin(path, TOOLKIT_ROOT) || isWithin(TOOLKIT_ROOT, path)) {
    throw new CliError("target and external toolkit source trees must not overlap");
  }
}

const MODE_HINTS = {
  workspace: "recommended: one folder for your whole team with a Documentation Repo, source code and read-only references",
  single: "advanced: the toolkit lives in this one repository only",
};
/** Mode choices in display order: the team workspace first (D2). */
const MODE_CHOICES = ["workspace", "single"];
const MODE_LABELS = { workspace: "Team workspace (recommended)", single: "Single repository (advanced)" };

/** The mode a flag fixes or implies; undefined when no flag decides it. */
function flagMode(args) {
  if (args.mode) return args.mode;
  const workspace = args.worktreeLocation === "workspace" || args.workspaceRoot !== undefined || args.workspaceRepo.length > 0 ||
    args.removeWorkspaceRepo?.length > 0 || args.workspaceIndexFile !== undefined ||
    args.primaryRepo !== undefined || args.primaryName !== undefined || args.primaryRole !== undefined;
  if (workspace) return "workspace";
  if (args.noWorktree || args.worktreeBase !== undefined || args.worktreeLocation !== undefined) return "single";
  return undefined;
}

/**
 * Resolve the mode (R1). A repository target keeps a saved location without a
 * question and proposes single, or workspace when it lies in <workspace>/repos/;
 * a target without a repository needs an answer (R4: also for a non-empty folder).
 */
async function resolveMode(state, root, args, preferences, ui) {
  const fixed = flagMode(args);
  if (fixed) return fixed;
  const repository = Boolean(root);
  if (repository && preferences.worktree_location) return preferences.worktree_location === "workspace" ? "workspace" : "single";
  if (args.nonInteractive) {
    if (repository) return "single";
    throw new CliError("missing required value: mode (pass --mode single|workspace)");
  }
  const initial = repository
    ? (state.workspaceRoot ? "workspace" : "single")
    : (state.repositories?.length ? "workspace" : undefined);
  return ui.select({
    message: "How do you want to set up?",
    choices: MODE_CHOICES.map((value) => ({ value, label: MODE_LABELS[value], hint: MODE_HINTS[value] })),
    initial,
    unsupported: "mode",
  });
}

/** Ask a Primary Repository name until a valid one is given (AC-03). */
async function promptPrimaryName(ui, out, proposed) {
  for (;;) {
    const name = await ui.input({ message: "Primary Repository name", initial: proposed ?? undefined, optional: true, hint: "required" });
    if (!name) out("A name is required for the Primary Repository.\n");
    else if (!validName(name)) out(`Invalid repository name: ${name} (letters, digits, '.', '_' or '-'; starting with a letter or digit).\n`);
    else return name;
  }
}

/**
 * Resolve the Primary Repository for a workspace without a repository (R5): a URL
 * is cloned to repos/<name>/ with the name derived from it; without a URL the
 * repository is created with git init and its name is mandatory. A URL's branch
 * is the --primary-repo #BRANCH suffix, else the remote default branch (R7); an
 * empty remote is cloned without --branch.
 */
async function resolvePrimary(state, args, ui, out) {
  const checkUrl = (value) => {
    const url = normalizeUrl(value);
    if (!validUrl(url)) throw new CliError(`invalid Primary Repository URL: ${value}`);
    return url;
  };
  let url;
  let branch;
  if (args.primaryRepo !== undefined) {
    const hash = args.primaryRepo.lastIndexOf("#");
    url = checkUrl(hash > 0 ? args.primaryRepo.slice(0, hash) : args.primaryRepo);
    if (hash > 0) {
      branch = args.primaryRepo.slice(hash + 1);
      if (!validBranch(branch)) throw new CliError(`invalid --primary-repo branch: ${branch}`);
    }
  }
  if (url === undefined && args.primaryName === undefined) {
    if (args.nonInteractive) {
      throw new CliError("missing required value: Primary Repository name (pass --primary-name NAME for a new repository or --primary-repo URL)");
    }
    const answer = await ui.input({ message: "URL of your team's Documentation Repo", optional: true, hint: "blank creates a new repository with git init" });
    if (answer) url = checkUrl(answer);
  }
  // The role comes right after the URL: the Documentation Repo by default (D1). With a URL
  // an interactive run does not ask before the clone: a committed workspace.json decides the
  // role after it (join); a repository without one is asked then (first setup).
  const role = args.primaryRole ?? (url !== undefined && !args.nonInteractive ? undefined : await askPrimaryRole(null, args, ui));
  let proposal = null;
  if (url !== undefined && branch === undefined) proposal = await probeBranch(url, ui);
  const existing = state.repositories?.length === 1 ? basename(state.repositories[0]) : null;
  const proposed = url ? deriveName(url) : existing;
  let name;
  if (args.primaryName !== undefined) {
    if (!validName(args.primaryName)) throw new CliError(`invalid --primary-name: ${args.primaryName}`);
    name = args.primaryName;
  } else if (args.nonInteractive) {
    if (!proposed) throw new CliError("missing required value: Primary Repository name (pass --primary-name NAME)");
    name = proposed;
  } else {
    name = await promptPrimaryName(ui, out, proposed);
  }
  if (url !== undefined && proposal) {
    // An empty remote has no branch to check out; git clone then leaves it unborn.
    branch = proposal.source === "empty" ? undefined : proposal.branch;
    if (!args.nonInteractive && branch) branch = await promptBranch(ui, out, "Primary Repository branch", branch);
  }
  // A derived name may be replaced by the name the committed workspace.json lists (join).
  return { name, url, branch, role, derived: args.primaryName === undefined && Boolean(url) && name === proposed };
}

/**
 * Stage 1 (R10): preview the structure, ask for approval, execute. Returns the
 * Primary Repository root, the executed steps and whether this run created the
 * repository with git init, or null when not approved.
 */
async function runStructure(state, mode, primary, args, ui, out) {
  let planned;
  try {
    planned = planStructure({ mode, target: state.target, primary });
  } catch (error) {
    if (error instanceof StructureError) throw new CliError(error.message);
    throw error;
  }
  const { steps, root } = planned;
  if (isComplete(steps)) {
    out(`Folders and repositories: already in place (${root})\n`);
    return { root, completed: [], initialized: false, cloned: false };
  }
  const lines = steps.map(describeStep);
  if (state.kind === "folder") lines.push(`existing files in ${state.target} stay unchanged`);
  ui.box(lines, { title: "Folders and repositories to create" });
  if (!args.authorize && (args.nonInteractive || !(await ui.confirm({ message: "Create these folders and repositories?" })))) {
    out(args.nonInteractive
      ? "Creating folders and repositories requires approval: rerun with --authorize. Nothing created.\n"
      : "Cancelled; nothing created.\n");
    return null;
  }
  try {
    const completed = await executeStructure(steps, { spinner: ui.spinner, out });
    // The first-commit offer (R11) applies only to a repository this run created.
    const initialized = steps.some((step) => step.kind === "init" && !step.present && step.path === root);
    const cloned = steps.some((step) => step.kind === "clone" && !step.present && step.path === root);
    return { root, completed, initialized, cloned };
  } catch (error) {
    if (!(error instanceof StructureError)) throw error;
    throw new CliError([
      error.message,
      "  No toolkit files were written.",
      error.completed.length ? `  Created and kept: ${error.completed.join("; ")}` : "  Nothing was created.",
      "  Fix the cause and rerun setup; the existing structure is reused.",
    ].join("\n"));
  }
}

/** The repository root of an installation found at a Workspace Root (several → question). */
async function installationRoot(state, args, ui) {
  if (state.root) return state.root;
  if (args.nonInteractive) {
    throw new CliError(`several Primary Repositories in ${state.workspaceRoot}/repos: pass one of them as target (${state.candidates.join(", ")})`);
  }
  return ui.select({ message: "Primary Repository", choices: state.candidates, unsupported: "Primary Repository" });
}

/**
 * Run one CLI operation.
 * @param {ReturnType<typeof parseCliArgs>} args
 * @param {object} io
 * @param {ReturnType<typeof createUi>} io.ui prompt layer (TUI or plain)
 * @param {(text: string) => void} [io.out]
 * @param {typeof applyManagedWrite} [io.applyWrite] write hook (tests inject failures)
 */
export async function run(args, { ui, out = ui.out, applyWrite = applyManagedWrite }) {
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
  checkOverlap(state.root ?? state.target);
  if (state.kind !== "repo" && !(state.kind === "installation" && !state.candidates)) out(`${describeTarget(state)}\n`);
  let root = state.kind === "installation" ? await installationRoot(state, args, ui) : state.root;
  if (root && (args.primaryRepo !== undefined || args.primaryName !== undefined)) {
    throw new CliError("--primary-repo and --primary-name apply only to a target without a Git repository");
  }
  const preferences = root ? loadLocalPreferences(root) : {};
  if (state.kind === "installation") return runInstallation(state, root, preferences, args, { ui, out, applyWrite });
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
  let host;
  if (!deferHost) {
    progress.enter("Host");
    host = await valueOr(setupArgs.host || preferences.host, "host", args.nonInteractive, askHost);
    loadProfile(host);
  }
  progress.enter("Mode");
  const mode = await resolveMode(state, root, args, preferences, ui);
  if (mode === "single") progress.skip("Documentation Repo");
  let structure = [];
  let initialized = false;
  let primaryEntry = null;
  if (!root) {
    let primary;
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
    if (mode === "workspace") {
      const workspaceRoot = realpathSync(state.target);
      setupArgs = { ...setupArgs, worktreeLocation: "workspace", workspaceRoot, assumedPrimaryRole: primary.role, introShown: true };
      primaryEntry = primary;
      if (primary.url) {
        // Joining (R9): the cloned Primary Repository brings the committed repository list.
        let joined;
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
 * Join with a derived name (R9): when the clone made in this run is named unlike the
 * single own repository its committed workspace.json lists, rename the fresh clone to
 * that name instead of stopping. Returns the new path, or null when nothing was
 * renamed (names match, no list, zero or several own entries). A taken folder stops.
 */
function adoptListedName(root, workspaceRoot, out) {
  const listed = listedPrimaryName(root, workspaceRoot);
  if (!listed) return null;
  const role = documentationEntry(readWorkspace(root).repositories) ? "documentation" : "own";
  const destination = join(workspaceRoot, "repos", listed);
  if (existsSync(destination)) {
    throw new JoinError(
      `${WORKSPACE_CONFIG_PATH} in ${root} lists the ${role} repository as ${listed}, but ${destination} already exists; ` +
      "move that folder or rerun setup with the Primary Repository name listed there",
    );
  }
  renameSync(root, destination);
  out(`Renamed the fresh clone ${root} to ${destination}: ${WORKSPACE_CONFIG_PATH} lists the ${role} repository as ${listed}\n`);
  return realpathSync(destination);
}

/** Progress labels of a setup on a target without an installation (R18). */
const SETUP_STEPS = ["Host", "Mode", "Documentation Repo", "Structure", "Settings", "Toolkit files", "Finish"];
/** A clone from --primary-repo asks the host after stage 1 (a joined project.json may decide it). */
const DEFERRED_HOST_STEPS = ["Mode", "Documentation Repo", "Structure", "Host", "Settings", "Toolkit files", "Finish"];

/**
 * Progress header over a list of step labels (R18; ui.step prints only on a
 * terminal). Labels that do not apply are skipped before they are reached, so the
 * total stays exact; entering a label that is not listed prints nothing.
 */
function createProgress(ui, labels) {
  const steps = [...labels];
  return {
    skip(...names) {
      for (const name of names) {
        const index = steps.indexOf(name);
        if (index >= 0) steps.splice(index, 1);
      }
    },
    enter(label) {
      const index = steps.indexOf(label);
      if (index >= 0) ui.step?.(index + 1, steps.length, label);
    },
  };
}

/**
 * Rerun on an existing installation (R12): the maintenance menu, or the update path
 * when flags decide (1.0.0 behavior). Menu actions reuse the setup building blocks.
 */
async function runInstallation(state, root, preferences, args, { ui, out, applyWrite }) {
  let workspace;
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
  const finalArgs = mode === "workspace" && !setupArgs.worktreeLocation ? { ...setupArgs, worktreeLocation: "workspace" } : setupArgs;
  return runSetup(root, profile, preferences, finalArgs, { ui, out, applyWrite, mode, progress });
}

async function runGenerate(root, args, { ui, out }) {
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

export async function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    process.stderr.write(`${USAGE}agentic-toolkit: error: ${error.message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const ui = createUi();
  try {
    return await run(args, { ui });
  } catch (error) {
    // A cancel names what earlier approvals already changed: the stage 1 structure,
    // and after stage 2 also the written toolkit files (R18).
    if (error instanceof CancelledError) {
      const done = error.done?.length
        ? `; already done: ${error.done.join("; ")}`
        : error.completed?.length
          ? `; no toolkit files written; the folders and repositories created before stay (${error.completed.join("; ")}); rerun setup to continue`
          : "; no target files written";
      process.stderr.write(`agentic-toolkit: ${error.message}${done}\n`);
      return 2;
    }
    if (error instanceof CliError || error instanceof UiError || error instanceof ProfileError || error instanceof ManagedStateError ||
      error instanceof TargetError || error instanceof JoinError || error?.code) {
      process.stderr.write(`agentic-toolkit: ${error.message}\n`);
      return 2;
    }
    throw error;
  } finally {
    ui.close();
  }
}

const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (import.meta.url === pathToFileURL(invokedPath).href) {
  process.exitCode = await main();
}
