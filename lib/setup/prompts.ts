// Questions shared by several setup steps.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Out } from "../../core/bin/shared/output.ts";
import { validBranch, validName, validUrl } from "../../core/bin/workspace.ts";
import type { RepositoryEntry, Role, WorkspaceConfig } from "../../core/bin/workspace/config.ts";
import { TOOLKIT_ROOT } from "../profiles.ts";
import type { Ui } from "../ui/index.ts";
import type { Choice } from "../ui/prompts.ts";
import { ROLE_EXPLANATIONS, normalizeUrl, proposeBranch, proposeRepository, validateRepositories } from "../workspace-config.ts";
import type { BranchProposal, SourceRole } from "../workspace-config.ts";
import type { CliArgs } from "./args.ts";
import { CliError } from "./errors.ts";

/** Return a given value; fail without interaction; otherwise ask. */
export async function valueOr(
  value: string | undefined,
  label: string,
  nonInteractive: boolean,
  ask: () => Promise<string>,
): Promise<string> {
  if (value) return value;
  if (nonInteractive) throw new CliError(`missing required value: ${label}`);
  return ask();
}

/**
 * Query the remote default branch of url behind a spinner (R7, R18); the proposal
 * falls back to main when git ls-remote fails or the remote is empty.
 */
export async function probeBranch(url: string, ui: Ui): Promise<BranchProposal> {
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
async function promptName(
  ui: Ui,
  out: Out,
  message: string,
  { initial, taken = () => false }: { initial?: string; taken?: (name: string) => boolean } = {},
): Promise<string> {
  for (;;) {
    const name = await ui.input({ message, initial: initial ?? undefined, optional: true, hint: "required" });
    if (!name) out("A repository name is required.\n");
    else if (!validName(name)) out(`Invalid repository name: ${name} (letters, digits, '.', '_' or '-'; starting with a letter or digit).\n`);
    else if (taken(name)) out(`The name ${name} is already listed; choose another.\n`);
    else return name;
  }
}

/** Ask a branch name until a valid one is given. */
export async function promptBranch(ui: Ui, out: Out, message: string, initial: string): Promise<string> {
  for (;;) {
    const branch = await ui.input({ message, initial });
    if (validBranch(branch)) return branch;
    out(`Invalid branch name: ${branch}\n`);
  }
}

const SOURCE_ROLES: SourceRole[] = ["own", "reference"];

const PROPOSAL_CHOICES: Choice<"accept" | "name" | "branch" | "role">[] = [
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
export async function promptRepository(
  ui: Ui,
  out: Out,
  taken: (name: string) => boolean,
  { documentation = false }: { documentation?: boolean } = {},
): Promise<RepositoryEntry | null> {
  let url: string;
  for (;;) {
    const answer = await ui.input({ message: "add a workspace repository: URL", optional: true });
    if (!answer) return null;
    url = normalizeUrl(answer);
    if (validUrl(url)) break;
    out(`Invalid repository URL: ${answer} (remote URL, file:// URL or local path).\n`);
  }
  const { branch } = await probeBranch(url, ui);
  const proposed = proposeRepository(url, branch, { documentation });
  let name = proposed.name;
  if (!name || taken(name)) {
    if (name) out(`The name ${name} is already listed; choose another.\n`);
    name = await promptName(ui, out, `name for ${url}`, { taken });
  }
  const entry = { ...proposed, name };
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
        choices: SOURCE_ROLES.map((value) => ({ value, hint: ROLE_EXPLANATIONS[value] })),
        initial: entry.role,
        unsupported: "repository role",
      });
    }
  }
  return validateRepositories({ repositories: [entry] }).repositories[0];
}

const WORKSPACE_INTRO = join(TOOLKIT_ROOT, "lib", "templates", "workspace-intro.txt");

/** The introduction box shown once on interactive first workspace setup. */
export function showWorkspaceIntro(ui: Ui): void {
  ui.box(readFileSync(WORKSPACE_INTRO, "utf8").trimEnd().split("\n"), { title: "Your team workspace" });
}

/**
 * The Primary Repository role on first workspace setup when no flag gives it: the
 * Documentation Repo by default (Enter, and without interaction); "no" gives own.
 * An existing committed workspace.json keeps own: the role then comes from its list.
 */
export async function askPrimaryRole(existing: WorkspaceConfig | null, args: Pick<CliArgs, "nonInteractive">, ui: Ui): Promise<Role> {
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
