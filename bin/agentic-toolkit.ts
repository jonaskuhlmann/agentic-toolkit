#!/usr/bin/env bun
// agentic-toolkit command-line entry point (replaces the removed Python CLI).
// setup manages generated files in a target Git working tree; generate writes
// ordinary files into a separate output directory.
import { errorMessage } from "../core/bin/shared/errors.ts";
import { JoinError } from "../lib/join.ts";
import { ProfileError } from "../lib/profiles.ts";
import { parseCliArgs } from "../lib/setup/args.ts";
import type { CliArgs } from "../lib/setup/args.ts";
import { CliError } from "../lib/setup/errors.ts";
import { run } from "../lib/setup/run.ts";
import { ManagedStateError } from "../lib/state/errors.ts";
import { TargetError } from "../lib/target-state.ts";
import { CancelledError, UiError, createUi } from "../lib/ui/index.ts";

export { CliError, parseCliArgs, run };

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

/** A thrown value with a truthy code property, such as a Node system error. */
function hasCode(error: unknown): error is { code: unknown; message?: unknown } {
  return typeof error === "object" && error !== null && "code" in error && Boolean(error.code);
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let args: CliArgs;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    process.stderr.write(`${USAGE}agentic-toolkit: error: ${errorMessage(error)}\n`);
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
      error instanceof TargetError || error instanceof JoinError) {
      process.stderr.write(`agentic-toolkit: ${error.message}\n`);
      return 2;
    }
    if (hasCode(error)) {
      process.stderr.write(`agentic-toolkit: ${error.message}\n`);
      return 2;
    }
    throw error;
  } finally {
    ui.close();
  }
}

if (import.meta.main) process.exitCode = await main();
