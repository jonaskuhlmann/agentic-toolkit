---
name: setup-worktree
description: Only use when the user explicitly invokes this skill by name.
---

# Setup Worktree

## steps to follow

<step index=0>

### Step 0: Check if worktree setup should be skipped

First, confirm explicit worktree-creation permission for this task. Saving a
location, approving a plan, or configuring the workspace is not that permission.
Read Git-ignored `.agentic-toolkit/local.json` for the configured
`worktree_location` (`repo`, `home`, `custom` with its `worktree_base`, or
`workspace` with its `workspace_root`) and shared `.agentic-toolkit/worktree.json`
for the confirmed bootstrap steps; do not introduce HumanLayer workspace files or
a `disabled` setting.

<condition if="the user wants only configuration or to remain in the current working tree">
Stop without branch switching or worktree creation.

**Output this final answer instead of proceeding:**

<output_example>
You chose to remain in the current working tree. No worktree was created and no branch was checked out or switched.

After outline approval and explicit phase authorization, create a new session with the following command:

```text
/implement-outline
```

If you really do want to create a worktree anyway, let me know and I can still help with that.
</output_example>

**Do NOT proceed to Step 1 unless the user explicitly confirms they want to create a worktree anyway.**
</condition>

Next, check if you're already in a git worktree:

```text
Bash(git rev-parse --git-dir)
```

<condition if="output contains '.git/worktrees/'">
You are already inside a worktree. Creating another worktree from here is probably not what the user wants.

**Output this final answer instead of proceeding:**

<output_example>
You're already in a worktree at `[current directory]`.

After outline approval and phase authorization, start implementation in a new session with the following command:

```text
/implement-outline
```

If you really do want to create a new worktree from here, let me know and I can still help with that.
</output_example>

**Do NOT proceed to Step 1 unless the user explicitly confirms they want to create a worktree anyway.**
</condition>

</step>

<step index=1>

### Step 1 Get required information

1. Figure out what task you're working on - you should have the slug to tasks/TASKSLUG already

1a. once you have a task dir, list it with `ls -La` and read the numbered `NN-task.md` (or a legacy ticket.md/task.md) and the outline if present:

```text
Read(tasks/TASKSLUG/NN-task.md)   # or legacy ticket.md/task.md
Read(tasks/TASKSLUG/...outline...md)
```

</step>

<step index=2 only_if="local preferences are missing or incomplete">

First, inspect a legacy script for existing preferences; do not execute it:

```text
Read(scripts/create_worktree.sh)
```

If no location is configured, ask the user to choose one rather than inventing
a default. Have it saved through the approved toolkit setup, which asks for the
location unless run with `--no-worktree`; setup stores `host`, `worktree_location`,
and its `worktree_base` or `workspace_root` in Git-ignored
`.agentic-toolkit/local.json`. Setup detects lockfiles and `.env*` files, proposes
copy and command steps, and stores only the steps the user confirms in shared
`.agentic-toolkit/worktree.json`. An existing `worktree.json` is kept without a
question; to change it, the user reruns setup with `--worktree-copy PATH` or
`--worktree-command CMD` (each repeatable, each replacing only its own list).
Setup never runs these commands and never creates a worktree.

| Location | Worktree path |
| --- | --- |
| `repo` (default) | `<host-dir>/worktrees/<task-slug>`, with `.claude`, `.github`, or `.codex` as host directory |
| `home` | `~/.agentic-toolkit/workspaces/<repository-name>/<task-slug>` |
| `custom` | `<worktree_base>/<repository-name>/<task-slug>` |
| `workspace` | `<workspace_root>/worktrees/<repository-name>/<task-slug>` |

The `repo` location is Git-ignored by a local, self-ignoring
`<host-dir>/worktrees/.gitignore`. Tools that ignore `.gitignore` (some linters,
test runners, compiler includes, or watchers) may see duplicate files there;
choose `home` or `custom` if that affects the project.

The `workspace` location keeps the team's own repositories in
`<workspace_root>/repos/`, read-only reference repositories in
`<workspace_root>/refs/`, task worktrees in `<workspace_root>/worktrees/`, and a
generated map in the workspace root (named by `index_file` in `workspace.json`,
default `INDEX.md`). Setup lists the repositories in the
shared, committed `.agentic-toolkit/workspace.json`; being listed there authorizes
cloning. Agents never edit `workspace.json` or write into `refs/`. To add a
repository, the user extends that list (or reruns setup with `--workspace-repo`);
the next `node .agentic-toolkit/bin/workspace.mjs sync` or task start clones it.

If the script exists, inspect its branch, path, source-ref, copy, and setup
conventions as evidence. Propose only compatible location and bootstrap values;
do not import execution hooks or copy globs. Confirm the user's starting ref.

For related repos, each explicitly selected target needs its own preflight and
authorization. There is no `repos[]` orchestration or implicit primary repo.
For configuration review, invoke the generated `configure-workspaces` skill;
neither skill introduces new config fields. Stop for unsupported policy decisions.

</step>

<step index=3>

Create only the explicitly requested worktree with the installed script at the
configured location. The repository name is the selected repository basename;
the layouts above are fixed, not a configurable template.

<step index=3.1>

Resolve the active Git root; confirm the task slug and the starting ref (the
current `HEAD` unless the user names another ref). Inspect branch/worktree/status
without stashing or overwriting local changes. Preview with the dry run, which
changes nothing:

```text
node .agentic-toolkit/bin/worktree.mjs <task-slug> [--from <starting-ref>] --dry-run
```

Show repository, location, resulting path, branch action (reuse an existing
branch or create it from the starting ref and commit), task directory, copies,
and commands before creation. Recheck them just before the authorized operation;
stale input requires a new preview and permission. Never silently overwrite or
switch branches.

With explicit authorization, run the same command without `--dry-run`:

```text
node .agentic-toolkit/bin/worktree.mjs <task-slug> [--from <starting-ref>]
```

The script stops without changes when the path exists. It reuses an existing
branch (`git worktree add <path> <task-slug>`) and otherwise creates it
(`git worktree add -b <task-slug> <path> <starting-ref>`). It creates
`tasks/<task-slug>/` when missing, copies configured files that are missing in
the worktree, and runs the confirmed commands there. It never deletes or
overwrites files.

Without a Documentation Repo, the script also records the task binding: when
`tasks/<task-slug>/status.json` exists in the new worktree, it sets
`binding.branch` to the task branch (repositories stay empty), so the task sync
check of the task skills can verify this worktree. The main checkout's own copy of
`status.json`, when present, gets the same binding as an uncommitted change, so
the check also blocks from there. The dry run names that binding. Without
a `status.json` the script only prints the `task.mjs status <task-slug> --init` and
`task.mjs bind <task-slug> --branch <task-branch>` next steps. Name the recorded
binding, or the missing one, in the result.

For the `workspace` location the script first syncs the workspace with the user's
own Git credentials: it clones missing listed repositories and fast-forwards
existing clones. A dirty clone, another branch or a diverged clone stops the start
before any branch or worktree is created. After creating the worktree it writes
`tasks/<task-slug>/refs.lock` with the commit of every reference repository and
its path relative to the worktree root; an existing lock stays unchanged.
`--no-sync` skips sync and lock. `node .agentic-toolkit/bin/workspace.mjs status`
shows each clone's path, branch and commit. The `--list-stale` option of the
worktree script prints `git worktree remove` commands for worktrees whose branch
is merged into the default branch; it removes nothing, and no listed command runs
without the user's explicit request.

Verify the resulting Git root and branch, then store task files at
`<worktree>/tasks/<task-slug>/` on its implementation branch. If task artifacts
are absent, ask before transferring/recreating them; do not write into the primary
checkout instead. No external toolkit engine is required for ordinary execution.

</step>
<step index=3.2>

The script copies only the files listed in `.agentic-toolkit/worktree.json`,
which the user confirmed during setup. Review any other proposed local-file
transfers separately. Do not copy `.env` files, host credentials, or other local
secrets implicitly. Name exact sources and destinations and require explicit
permission before any other transfer. Preserve their
directory structure only for individually approved non-secret files (for example,
a reviewed host-local settings file to the same relative path). Existing files
retain exact-diff, conflict, and deletion protections. Verify Git ignore and
untracked status independently in each worktree before saving personal values;
shared management state must not contain the personal location or base.

Only after that per-file permission, inspect and copy each approved file:

```bash
ls -la [REPO_ROOT]/[approved-file]
mkdir -p [WORKTREE_FULL_PATH]/[parent-dir]
cp [approved-file] [WORKTREE_FULL_PATH]/[same-relative-path]
```

</step>
<step index=3.3>

The script runs only the commands confirmed in `.agentic-toolkit/worktree.json`,
in the new worktree and without further prompting; show them in the preview.
Inspect any other proposed setup command and explain its purpose.
Do not run repository or legacy-script setup commands implicitly. A separately
requested execution needs its own command/scope review and authorization in the
verified new root.
Only after that authorization, run it in the new worktree directory:

```text
cd [WORKTREE_FULL_PATH] && [authorized-setup-command]
```

Report which copies and commands the script performed, skipped, or failed, and
which other steps were not requested and were not performed.

</step>

If there are any error messages or failures, report the error to the user and work with the user to complete the setup

do not proceed to step 4 until the requested worktree is verified and any separately authorized setup is complete; optional copies/commands may remain unrequested

</step>

<step index=4>

**Only output this if the worktree(s) were successfully created.**

If you encountered an error in Step 3, do NOT output this section.

<output_example>
Worktree for <task-slug> has been created and verified; task binding: [recorded branch, or not recorded and why]. You can start implementation by running

```text
use the implement-outline skill for task tasks/<task-slug> within its approved outline phase scope
```

in the [WORKTREE_FULL_PATH] directory

The location is saved through the toolkit setup in Git-ignored
`.agentic-toolkit/local.json`, not shared state; bootstrap steps are in shared
`.agentic-toolkit/worktree.json`. Copies/setup commands: [actual performed,
skipped, or failed steps]. No commit/publication is implied.

</output_example>

</step>

## Retained Local Boundaries

Store task artifacts at `tasks/<task-slug>/` in the active target Git working-tree
root, as ordinary files on the implementation branch. List hidden entries too;
if task identity or document selection is ambiguous, ask before reading or writing.
Use the next chronological number for new numbered artifacts; update iterations in place.

Use the exact available host names for the generated specialized roles and native
delegation tools. Preserve any role selection and foreground/parallel sequencing
above. If native delegation is unavailable, disclose inline/shared-context work
and perform the same specialized steps. Never claim independence on fallback;
stop if required independent review is unavailable. Use an available verified
host library-research capability only when needed; do not claim absent tools.

Document precedence describes resolved content, not authorization by timestamp.
Unconfirmed or changed scope requires explicit review; no artifact, recommendation,
or successful check approves implementation. Execute only approved scope. Commit
and publication each require separate explicit authorization. Worktrees are optional:
create one only on explicit request at the configured worktree location and with
applicable permissions; if the optional skill is absent, continue in the current
working tree.
Keep progress, actual verification, blockers, and resume state in the plan/chat;
do not require separate portable phase-result documents. Suggest the session name
`<task-slug>: <work-step>` manually unless host rename capability and success are
verified. Existing target files retain exact-diff approval, local-edit conflict,
and explicit deletion protections; source instructions do not bypass the CLI.
