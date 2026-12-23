// The Primary Repository of a new workspace.
import { existsSync, realpathSync, renameSync } from "node:fs";
import { basename, join } from "node:path";

import type { Out } from "../../core/bin/shared/output.ts";
import { validBranch, validName, validUrl } from "../../core/bin/workspace.ts";
import type { Role } from "../../core/bin/workspace/config.ts";
import { JoinError, listedPrimaryName } from "../join.ts";
import type { TargetState } from "../target-state.ts";
import type { BranchProposal } from "../workspace-config.ts";
import type { Ui } from "../ui/index.ts";
import { WORKSPACE_CONFIG_PATH, deriveName, documentationEntry, normalizeUrl, readWorkspace } from "../workspace-config.ts";
import type { CliArgs } from "./args.ts";
import { CliError } from "./errors.ts";
import { askPrimaryRole, probeBranch, promptBranch } from "./prompts.ts";

/** The Primary Repository of a new workspace; a derived name may still be replaced by the one workspace.json lists. */
export type PrimaryEntry = { name: string; url?: string; branch?: string; role?: Role; derived: boolean };

/** Ask a Primary Repository name until a valid one is given (AC-03). */
async function promptPrimaryName(ui: Ui, out: Out, proposed: string | null): Promise<string> {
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
export async function resolvePrimary(state: TargetState, args: CliArgs, ui: Ui, out: Out): Promise<PrimaryEntry> {
  const checkUrl = (value: string) => {
    const url = normalizeUrl(value);
    if (!validUrl(url)) throw new CliError(`invalid Primary Repository URL: ${value}`);
    return url;
  };
  let url: string | undefined;
  let branch: string | undefined;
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
  let proposal: BranchProposal | null = null;
  if (url !== undefined && branch === undefined) proposal = await probeBranch(url, ui);
  const existing = "repositories" in state && state.repositories.length === 1 ? basename(state.repositories[0]) : null;
  const proposed = url ? deriveName(url) : existing;
  let name: string;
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
 * Join with a derived name (R9): when the clone made in this run is named unlike the
 * single own repository its committed workspace.json lists, rename the fresh clone to
 * that name instead of stopping. Returns the new path, or null when nothing was
 * renamed (names match, no list, zero or several own entries). A taken folder stops.
 */
export function adoptListedName(root: string, workspaceRoot: string, out: Out): string | null {
  const listed = listedPrimaryName(root, workspaceRoot);
  if (!listed) return null;
  const listedWorkspace = readWorkspace(root);
  const role = listedWorkspace && documentationEntry(listedWorkspace.repositories) ? "documentation" : "own";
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
