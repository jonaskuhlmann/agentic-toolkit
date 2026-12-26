# agentic-toolkit

`agentic-toolkit` installs portable task workflows (skills) and seven agent roles
into a Git repository for Claude Code CLI, Copilot in VS Code, or Codex CLI. It
also installs a small script that starts each task in its own Git worktree.
Setup starts from a missing or empty folder as well as from an existing
repository, and can set up a team workspace with several repositories.
The package has no dependencies and is not published to the npm registry:
`bunx` installs it straight from this GitHub repository. Apart from fetching the
package, network access is limited to the Git repositories you name (see
[Repositories](#repositories)).

> **Origin:** this framework is extracted from
> [HumanLayer](https://github.com/humanlayer/humanlayer) (Copyright 2025-2026
> QueryTale, Inc. d/b/a HumanLayer, Apache License 2.0). Its task workflow
> (research, plan, implement) and agent roles were taken from there and adapted
> into a standalone, host-independent package. This project is not affiliated
> with or endorsed by HumanLayer. See [License](#license).

## Requirements

- Bun 1.3.3 or newer.
- Git. Creating worktrees needs at least one commit in the repository.
- No other dependencies: the package uses only Bun's built-in `node:` modules.

Automated checks run on Linux only. Windows and macOS, and the runtime behavior
of each host (skill discovery, role delegation), are untested.

## Install from GitHub

`bunx` fetches the package from this repository and runs setup. Pin a release
tag so every run uses the same version:

```text
bunx github:jonaskuhlmann/agentic-toolkit /path/to/project
bunx github:jonaskuhlmann/agentic-toolkit#<tag> /path/to/project
```

Without `#<tag>` bunx uses the default branch. This needs access to github.com.
Tags up to `v1.5.0` run on Node.js 22 with `npx`.

bunx keeps the fetched copy in the system's temporary folder
(`bunx-<uid>-agentic-toolkit@…`) and can start it again after the branch has
moved on, even with `--no-cache`. To be sure of the version, name a new tag or a
commit (`#<sha>`), or delete that folder first.

The path may be missing, an empty folder, a folder without a repository, or a
folder inside a Git repository; without a path setup asks for it. Nothing from
the package is copied into the project except the generated files below; later
task work does not need the package.

## First Setup

Without further flags, setup is interactive. It first prints what it found at
the path (missing, empty folder, folder with files, inside a repository, or an
existing installation) and then walks through these steps; steps that do not
apply are left out:

1. **Host**: `claude-code`, `copilot-vscode` or `codex-cli`.
2. **Mode**: "Team workspace (recommended)" or "Single repository
   (advanced)"; see [Setup Modes](#setup-modes). In workspace mode a box then
   explains the workspace folder: Documentation Repo, source repositories,
   reference repositories and `worktrees/`.
3. **Documentation Repo** (workspace mode without a repository): the URL of
   your team's Documentation Repo to clone, or blank for a new repository;
   then "Is this repository the Documentation Repo?" (Enter: yes), its name
   and branch. In an existing repository, the box and the role question come
   before the workspace root question.
4. **Structure**: a box titled "Folders and repositories to create" lists the
   new folders, new Git repositories and downloads. Nothing is created before
   you confirm `Create these folders and repositories?`.
5. **Settings**: where task working copies go (`Where should task working
   copies go?`), further workspace repositories, and the steps that prepare new
   working copies, detected in the real checkout created in the previous step;
   see [Worktree Bootstrap](#worktree-bootstrap).
6. **Toolkit files**: new files are summarized by area (for example "29 skills,
   7 roles, 4 settings files, 2 scripts"; more than five new files) and
   `Show the details?` lists them on request. Every change of an existing file
   is shown as a diff with before/after SHA-256 hashes and needs its own
   approval; then confirm `Write these toolkit files now?`. Any other answer
   cancels without toolkit writes. Non-interactive runs print every file, as
   before, because their approvals need the hashes.
7. **Finish**: the [first commit](#first-commit) offer for a repository created
   in this run, the workspace sync, and the [next steps](#next-steps).

Cancelling after the structure step leaves its folders and repositories in
place and names them; a rerun reuses every folder and repository that already exists. Setup never runs
bootstrap commands and never creates a worktree. Setup asks no operation
question; `generate` is available only through `--operation generate`.

## Setup Modes

| Mode | Result | Proposed when |
| --- | --- | --- |
| `workspace` (listed first, recommended) | Workspace Root with `repos/`, `refs/`, `worktrees/`; toolkit files in the Primary Repository `repos/<name>/`, which is the Documentation Repo by default | the path lies in `<workspace>/repos/<name>/` |
| `single` (advanced) | toolkit files in one repository, no workspace structure | the path lies in a repository outside `<workspace>/repos/` |

- **Missing or empty path, `single`**: setup creates the folder and runs
  `git init -b main` in it.
- **Missing or empty path, `workspace`**: the path becomes the Workspace Root.
  Setup creates `repos/`, `refs/` and `worktrees/` and places the Primary
  Repository in `repos/<name>/`: a clone of the URL you enter, or a new
  repository (`git init -b main`) when the URL is blank. A new repository
  needs a name; there is no default. The Workspace Root itself never becomes
  a repository on an empty path. To make an existing Documentation Repo the
  root, see [Documentation Repo as Workspace Root](#documentation-repo-as-workspace-root).
- **Folder with files but no repository**: setup asks for the mode as well.
  The preview states that existing files are present; they are never changed.
  In `single` mode `git init` runs beside them.
- **Path inside a repository**: the repository is set up as in 1.0.0. A saved
  worktree location in `.agentic-toolkit/local.json` decides the mode without
  a question.

Only the Primary Repository receives toolkit files and the shared
`.agentic-toolkit/workspace.json`. Further own and reference repositories are
only cloned.

## Repositories

For each repository you enter only the URL. Setup proposes the rest, and you
accept or change each proposal:

- **name**: derived from the URL (`https://git.example/team/product-a.git`
  gives `product-a`);
- **branch**: the remote default branch from `git ls-remote --symref`; `main`
  when that query fails;
- **role**: `own` in a [Documentation Repo](#documentation-repo) workspace,
  `reference` next to an `own` Primary Repository. The role prompt explains
  both: `own` is a source repository that the agent changes in task worktrees;
  `reference` is read-only, and the agent reads it but never changes it.

A spinner runs while the remote is queried or cloned. Remote access is limited
to `git ls-remote`, clone and fetch of URLs you entered or that a committed
`workspace.json` lists, with your own Git credentials. The toolkit never
pushes, resets or deletes.

If the Primary Repository cannot be cloned, stage 1 stops: no toolkit files
are written and the folders already created are named and kept. A further
repository that cannot be cloned is reported; setup completes and exits with
status 1, and `sync` in the [rerun menu](#rerun-menu) retries it.

## Joining a Workspace

To join a teammate's workspace, choose `workspace` mode on a new folder and
enter the Primary Repository's URL. When the clone carries a committed
`.agentic-toolkit/workspace.json`, setup:

- keeps that repository list unchanged and asks no repository questions;
- asks only personal settings (host, bootstrap steps where none are committed);
  in a [Documentation Repo](#documentation-repo) the host and optional skills
  come from the committed `.agentic-toolkit/project.json`, so the host is not
  asked;
- renames the fresh clone when its derived folder name differs from the
  documentation repository the list names, else from its single own repository
  (it stops instead when that folder already exists, or when the list names no
  Primary Repository unambiguously);
- clones every listed repository with `workspace.ts sync` and writes
  the workspace map (`INDEX.md` unless `index_file` names another file).

## First Commit

Only for a repository that this run created with `git init`, setup offers to
commit the toolkit files as the first commit. A box shows the commit message
(`Add agentic-toolkit setup for <host>`) and the committed paths; the commit
needs its own approval (`Create this first commit?`, or `--initial-commit`).
Only toolkit files that are not Git-ignored are committed; other files stay out.
For a cloned or pre-existing repository setup never commits and tells you to
review and commit the files.

## Next Steps

A completed setup prints a numbered "What to do next:" list: the repository to open (and the
workspace map, `INDEX.md` by default), the first commit or a commit hint, a sync retry
after failed clones, the command that opens the host, starting with the
`/create-task` skill (`$create-task` in Codex CLI), and creating a task
worktree.

A Primary Repository created with `git init` has no remote yet, so
`workspace.json` records its local path. After adding a remote, record its URL
for teammates with `--workspace-repo <name>=<URL>:own`; the next steps name
this command.

## Rerun Menu

Running setup again on an installation shows a menu. The installation is found
from the Primary Repository, any subfolder of it, or the Workspace Root (via
`repos/*/.agentic-toolkit/workspace.json`); several candidates lead to a
selection question.

| Action | Effect |
| --- | --- |
| add repository | asks URLs as in [Repositories](#repositories); shows the `workspace.json` diff, then clones after approval |
| remove repository | multi-select; removes only the `workspace.json` entry (approved diff); the clone stays on disk |
| change role | switches a listed repository between `own` and `reference` (not the Primary Repository); see below |
| sync | runs `workspace.ts sync`: clones missing repositories, fast-forwards the others, rewrites the workspace map |
| update toolkit (default) | the update below, with diff approvals |
| change settings | host, the team's optional skills (with `project.json`) and worktree bootstrap steps |
| make this the Documentation Repo | converts the installation to a documentation workspace; shown only when the Primary Repository is not one yet; see [Converting an Installation](#converting-an-installation) |
| exit | changes nothing |

Change role checks the clone first: it must have a clean working tree and no
linked worktrees (`git worktree list`), and the target folder must not exist;
otherwise the action stops, names the reason and changes nothing. After its own
confirmation the clone moves between `refs/<name>/` and `repos/<name>/` once the
`workspace.json` diff is approved, and the workspace map is rewritten. A repository
that becomes `own` gets its worktree bootstrap proposal in the same run. The
flag equivalent is `--workspace-repo NAME=URL:own` (or `:reference`) on a listed
repository; the same checks apply, and a non-interactive run needs
`--authorize` for the move.

A host changed under change settings does not ask per file: setup shows one
summary (counts and the paths to create, update and delete) and applies it
after the single `Write these toolkit files now?` question.
That covers only files the management record owns and that are unchanged since
setup wrote them; a locally modified managed file stops the switch before any
write (as in the update), and a diff of a file the record does not own is still
asked on its own. Folders that the deletions leave empty (for example
`.claude/skills/<name>/` and `.claude/`) are removed; a folder that still holds
any file stays. Every other change keeps its per-file approval. In a
Documentation Repo the summary is followed by the exact diff of the team
settings in `.agentic-toolkit/project.json`, which the same question approves.

A single-repository installation offers only update, change settings and exit.
Any setup flag (for example `--host`, `--authorize`, `--non-interactive`,
`--workspace-repo`, `--remove-workspace-repo`) skips the menu and runs the
update directly, as in 1.0.0; `--workspace-repo` then adds and
`--remove-workspace-repo NAME` removes an entry. The Primary Repository cannot
be removed. An unchanged rerun prints `Nothing to change: <n> managed files
are current.`

## Terminal Interface

On a terminal (standard input and output both TTYs) setup uses a text user
interface built only on `node:readline` and ANSI escape sequences:

- a progress header such as `Step 4/7 · Structure`;
- arrow-key selection (`↑`/`↓`, Enter) and multi-select (Space toggles, `a`
  selects all or none);
- spinners during `git ls-remote`, clones and the workspace sync; the sync
  prints each repository's line as it arrives;
- colored `+`/`-` diff lines and a boxed summary before the structure is created and the first
  commit; the box fits the terminal width and wraps longer lines inside the
  frame (plain output keeps every line whole).

`Ctrl+C` before an approval cancels without writes; after an approval it
cancels and lists what is already done. This also holds while a spinner runs:
the running `git` process or sync script is terminated, the terminal is
restored and setup exits with status 2. With `NO_COLOR` set, keys work and no
color codes are written. Without a TTY (pipes, files, CI) setup falls back to
plain line prompts with the 1.0.0 wording, no progress header and no ANSI
escape sequences. Every step has a flag, so all flows also run with
`--non-interactive`.

## What Setup Writes

| Host | Skills | Roles | In-repository worktrees |
| --- | --- | --- | --- |
| Claude Code CLI | `.claude/skills/<name>/` | `.claude/agents/<name>.md` | `.claude/worktrees/` |
| Copilot in VS Code | `.github/skills/<name>/` | `.github/agents/<name>.agent.md` | `.github/worktrees/` |
| Codex CLI | `.agents/skills/<name>/` | `.codex/agents/<name>.toml` | `.codex/worktrees/` |

Setup installs 29 skills (including `setup-worktree`) and seven roles, 96
generated files per host (Claude Code also gets `use-task`: 30 skills, 97
files); with `--no-worktree` it installs 28 skills (95 files, 96 for Claude
Code). Claude Code role files carry a `model` default (`haiku` or `sonnet`,
except `implementer-agent`, see [Hosts and Limits](#hosts-and-limits)); Copilot
and Codex role files carry none. In addition:

| File | Shared or personal | Content |
| --- | --- | --- |
| `.agentic-toolkit/managed.json` | shared, commit it | `toolkit_version` and the hash of every managed file |
| `.agentic-toolkit/local.json` | personal, Git-ignored | host and worktree location; no host when `project.json` exists |
| `.agentic-toolkit/worktree.json` | shared, commit it | confirmed bootstrap `copy` files and `commands` |
| `.agentic-toolkit/bin/worktree.ts` | shared, commit it | creates a task worktree |
| `.agentic-toolkit/bin/task.ts` | shared, commit it | reads and advances `tasks/<slug>/status.json` and binds code repositories, installed by every setup |
| `.agentic-toolkit/bin/factory/` | shared, commit it | starts Claude Code without a person present, for [`task.ts run`](#unattended-run); installed with `task.ts` |
| `<host-dir>/worktrees/.gitignore` | personal, ignores itself | `*`, only for the `repo` location |
| `.agentic-toolkit/workspace.json` | shared, commit it | repository list, only for the `workspace` location |
| `.agentic-toolkit/bin/workspace.ts` | shared, commit it | workspace sync, lock and status, only for `workspace` |
| `.agentic-toolkit/project.json` | shared, commit it | team settings, only in a [Documentation Repo](#documentation-repo) |
| `.agentic-toolkit/worktree-repos/<name>.json` | shared, commit it | confirmed bootstrap steps of a code repository, only in a [Documentation Repo](#code-worktrees) |
| `team/README.md` | team-owned, commit it | free team area, created once in a [Documentation Repo](#documentation-repo); not recorded in `managed.json` |
| `CLAUDE.md` (Claude Code) or `AGENTS.md` (Copilot in VS Code, Codex CLI) | team-owned, commit it | orientation file of the setup host, created once in a [Documentation Repo](#documentation-repo), or appended to an existing one after an optional approval; not recorded in `managed.json` |

Each script in `.agentic-toolkit/bin/` is an entry file with a folder of modules
beside it (`task/`, `workspace/`, `worktree/`); `shared/` holds the modules they
have in common and `factory/` the modules of the [unattended run](#unattended-run);
both are installed with `task.ts`. Commit these folders with the scripts.

Setup adds `.agentic-toolkit/local.json` to `.gitignore` (shown as a diff for
approval) and checks with `git check-ignore` that it is ignored before writing
it. The shared record holds no personal paths, except the local path of a
Primary Repository without a remote (see [Next Steps](#next-steps)). The file
formats are unchanged since 1.0.0; installations made with 1.0.0 update
without migration.

## Worktree Locations

The location is a personal choice stored in `local.json`; each teammate can
choose differently. Workspace mode always uses `workspace`; single mode offers
the other three.

| Location | Worktree path | Flags |
| --- | --- | --- |
| `repo` (default) | `<host-dir>/worktrees/<slug>` inside the repository | `--worktree-location repo` |
| `home` | `~/.agentic-toolkit/workspaces/<repository>/<slug>` (`%USERPROFILE%` on Windows) | `--worktree-location home` |
| `custom` | `<base>/<repository>/<slug>`, base outside the repository | `--worktree-base PATH` |
| `workspace` | `<workspace>/worktrees/<repository>/<slug>` | `--mode workspace` or `--worktree-location workspace`, see [Team Workspace](#team-workspace) |

For `repo`, setup writes the self-ignoring `<host-dir>/worktrees/.gitignore`
and verifies the exclusion with `git check-ignore`; the root `.gitignore` is
not changed for it, and `git status` in the main checkout does not show the
worktrees.

Known side effect of the `repo` location: tools that do not honor `.gitignore`
(some linters, test runners, compiler include paths, file watchers) see the
worktrees' files as duplicates of the project. If that affects your project,
choose `home` or `custom`.

## Worktree Bootstrap

`.agentic-toolkit/worktree.json` lists the files to copy into a new worktree
and the commands to run there:

```json
{
  "copy": [".env", ".env.local"],
  "commands": ["npm ci"]
}
```

Setup proposes lockfile commands (`bun install`, `npm ci`, `pnpm install`,
`yarn install`, `uv sync`) and untracked top-level `.env*` files, detected in
the checkout after stage 1 (for a cloned Primary Repository, in the clone).
Answer `y` to store them, `e` to edit them, or `n` to store none. Nothing is
stored without your confirmation; a non-interactive run reports detected steps
as unconfirmed and stores empty lists. When nothing is detected, setup asks no
question, prints `no worktree bootstrap steps detected` and stores empty lists;
add steps later with the flags below or change settings, which then asks the
steps directly.

- An existing `worktree.json` is kept without a question and shown in one line.
- `--worktree-copy PATH` and `--worktree-command CMD` set the lists without a
  prompt, also non-interactively. Both are repeatable; each flag replaces only
  its own list and leaves the other unchanged.
- Changing an existing `worktree.json` is a diff you approve like any other
  managed-file change.
- `--no-worktree` skips the location and bootstrap questions and installs none
  of the worktree files or the `setup-worktree` skill; `task.ts` is still
  installed. It cannot be combined with the worktree or workspace flags.

## Create Your First Worktree

From the main checkout of the target:

```text
bun .agentic-toolkit/bin/worktree.ts <slug> --dry-run
bun .agentic-toolkit/bin/worktree.ts <slug>
```

`<slug>` uses lowercase letters, digits and hyphens. A task with a ticket starts
with the ticket ID: the Jira key as written in Jira (`KEY-111-order-export`) or
the GitHub issue number (`32-order-export`). This is then the name of the task
folder and the branch. `/create-task` derives it from the input. The script:

- stops without changes if the worktree path already exists;
- reuses an existing local branch `<slug>` (with the team's `branch_prefix`
  from `project.json` in front, if set), otherwise creates it from the current
  `HEAD` or from `--from <ref>`;
- creates `tasks/<slug>/` in the new worktree when missing;
- copies configured files that are missing in the worktree, never overwriting;
- runs the confirmed commands in the worktree and stops at the first failure.

`--dry-run` prints repository, location, path, branch action, copies and
commands and changes nothing. `--list-stale` prints `git worktree remove`
commands for worktrees whose branch is merged into the default branch; it
removes nothing. The script never deletes or overwrites files. In a
Documentation Repo, pass `--repo <name>` for a code repository; see
[Code Worktrees](#code-worktrees).

## Task Status

Every new task gets `tasks/<slug>/status.json`, and `01-task.md` no longer
carries a `status:` key. It records the state, the responsible person, the
current assignees, the code-repository binding, and a short history of who
changed what and when. Identities are Git user names; no email address is
stored. The skills write the file only through the installed `task.ts`:

```text
bun .agentic-toolkit/bin/task.ts status <slug>                 # print
bun .agentic-toolkit/bin/task.ts status <slug> --init          # create, state captured
bun .agentic-toolkit/bin/task.ts status <slug> --state design  # advance, append history
bun .agentic-toolkit/bin/task.ts bind <slug> <repository>       # bind a code repository
bun .agentic-toolkit/bin/task.ts bind <slug> --branch <branch>  # single repository: bind the task branch
```

| Skill | State it sets |
| --- | --- |
| `create-task` | `captured` (`--init`) |
| `create-research` | `research` |
| `create-design-discussion`, `create-prd` | `design` |
| `create-structure-outline` | `outline` |
| `create-plan` | `plan` |
| `implement-plan`, `implement-outline` | `implementing` |
| `run-acceptance` | `acceptance` |

The states run `captured`, `research`, `design`, `outline`, `plan`,
`implementing`, `acceptance`, `done`, plus `blocked` and `cancelled`. A task
moves forward only: a request for an earlier state keeps the later one. `blocked`
pauses an open task and can resume to any state; `done` and `cancelled` close
it. `--responsible NAME` and `--assignees A,B` change ownership and are used
only on explicit request. A task created before `status.json` existed is read
from the `status:` key of its `01-task.md` and reported as legacy; its
`status.json` is written on the next explicit status change.

Without a Documentation Repo (single repository), `worktree.ts <slug>` records
the task branch itself when `tasks/<slug>/status.json` exists in the new worktree
(`binding.branch` set, `binding.repositories` empty), and `task.ts bind <slug>
--branch <branch>` does the same by hand; a `--dry-run` names the binding. Both
also write the binding into the other checkout's copy of `status.json` when it
exists: the main checkout, or the worktree on the task branch. The main
checkout's copy is then an uncommitted change. The
[sync check](#task-sync-check) blocks an open task whose worktree on that
branch is missing or switched, from the worktree and from the main checkout.

`bind` records the task's code repositories in a
[Documentation Repo](#code-worktrees); `worktree.ts --repo` calls it for you.
All repositories of a task share one branch: the first bind sets it to
`branch_prefix` plus the slug (or `--branch <branch>`), and every later bind
must use the same branch. `--branch <branch> --rebind` changes the branch of
the whole task and is written to the history. Only `own` repositories of
`workspace.json` can be bound, and a `done` or `cancelled` task keeps its
binding.

## Session Names and Task Links

For Claude Code, the installed `task.ts hook` names a session after the skill
call that starts it and records which task the session works on. A skill call
typed at the start of a prompt, such as `/create-plan 47`, gives the session the
name `<task-slug>: <work-step>` (`47-sessions-zuordnen-tasks-auflisten: plan`)
and appends one line to `.agentic-toolkit/sessions.jsonl`. The file is local and
Git-ignored; setup adds its rule to `.gitignore` on every run. Blocks that VS
Code puts around the prompt (`<ide_opened_file>` and the like) are ignored.

| Skill | Step in the name |
| --- | --- |
| `create-task` | `task` |
| `create-research-questions` | `questions` |
| `create-research` | `research` |
| `create-prd` | `prd` |
| `create-design-discussion` | `design` |
| `create-tech-design` | `tech-design` |
| `create-test-plan` | `test-plan` |
| `create-structure-outline` | `outline` |
| `create-plan` | `plan` |
| `implement-plan`, `implement-outline`, `iterate-implementation` | `implement`, with the phase: `implement p2` |
| `run-acceptance` | `acceptance` |
| `review-artifact-comments` | `review` |
| `describe-pr` | `pr` |

An `iterate-*` skill has the step of its `create-*` skill. Other skills change
nothing. What follows the skill names the task:

- a slug (`37-mcp-projekte`) or a path below `tasks/`;
- a number (`47`, `#47`, `KEY-111`), which means only open tasks. When several
  match, or none, Claude is told the candidates and asks, and nothing is
  recorded. Without anything after the skill, or with plain text such as
  `/iterate-plan make it shorter`, the task of the session's last entry counts;
- a project, the name of a folder below `knowledge/projects/`. A project and a
  task of the same name are ambiguous;
- `/create-task #47` is named `47: task`, because the folder does not exist yet.
  The entry counts as the task once exactly one open folder matches the number.

The same step again adds no line. A different task adds a line and tells Claude
to recommend a new session; the work is not held up. The hook never stops a
prompt: any error ends without output and with exit code 0.

### Skills started by Claude, and `/use-task`

A skill that Claude starts in the middle of a sentence ("now run /create-plan 47")
is no typed call. The `PreToolUse` event of the `Skill` tool catches it: the hook
records the link as pending and the next prompt sets the name, because a
`PreToolUse` hook cannot rename a session. A skill started by a subagent
(`agent_id` in the input) is ignored. When Claude has to ask which task is meant,
the hint carries the command to run after the answer. If the session is already
at `implement p2`, a skill call without a phase keeps that phase.

`/use-task <slug|number>` links a free session. Typed, the hook names the session
at once; the skill then runs `task.ts use`, which finds the link and writes
nothing more. Only Claude Code gets this skill, because the other hosts have no
session id.

```text
bun .agentic-toolkit/bin/task.ts use <slug|number> [--step <step>] [--session <id>]

  --step      default: state from status.json (captured: task, implementing: implement)
  --session   default: CLAUDE_CODE_SESSION_ID
```

Several matches, an unknown name, a number such as `37` that fits several open
tasks or a missing session id end with exit code 2 and a message. After
`--resume` the environment variable may hold an old id, which is why the hint of
the hook passes `--session`. A project has no step, so its session is named by
the project alone.

Setup does not change `.claude/settings.json`. Add both hooks to the one of your
project:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          { "type": "command", "command": "bun \"$CLAUDE_PROJECT_DIR/.agentic-toolkit/bin/task.ts\" hook", "timeout": 5 }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Skill",
        "hooks": [
          { "type": "command", "command": "bun \"$CLAUDE_PROJECT_DIR/.agentic-toolkit/bin/task.ts\" hook", "timeout": 5 }
        ]
      }
    ]
  }
}
```

The hook uses `CLAUDE_PROJECT_DIR` to find the main checkout, so a `cd` into
another repository does not misplace the file. Copilot and Codex have no hook.

## Open Tasks and Sessions

`task.ts list` shows every open task, what comes next and which sessions work
on it. It reads only and writes nothing, so it is safe in any folder of the
project:

```text
bun .agentic-toolkit/bin/task.ts list
```

```text
Waiting for you
  37-mcp-projekte                       plan          Approve the plan, then task.ts start
  47-sessions-zuordnen-tasks-auflisten  design        Clear the questions, then /create-structure-outline
    Session "47-sessions-zuordnen-tasks-auflisten: design" (idle)

Running
  deadman-haakon                        implementing  Session "deadman-haakon: implement p2"  [PR #45 merged]

Paused
  40-beispiel                           blocked

Sessions without a task
  werkbank-3b (idle)
```

`done` and `cancelled` tasks are not listed. The group follows from the state
and the sessions linked to the task:

| Group | Condition |
| --- | --- |
| Paused | the state is `blocked` |
| Running | at least one linked session is `busy` |
| Waiting for you | every other open task, with the next action for its step |

The next action by step: `captured` `/create-research`, `research`
`/create-design-discussion`, `design` clear the questions and run
`/create-structure-outline`, `outline` `/create-plan`, `plan` approve the plan
and run `task.ts start`, `implementing` continue with `task.ts start`,
`acceptance` accept it and set the state to `done`.

Sessions come from `claude agents --json`, so only Claude Code sessions that run
now appear, and only those whose folder lies in the project. A session counts
for the task of its last entry in `.agentic-toolkit/sessions.jsonl`
(see [Session Names and Task Links](#session-names-and-task-links)). A session
linked to a project has its own group, **Projects**. A running session with no
link, or linked to a task that is closed, is listed under **Sessions without a
task**.

- **Pull requests.** A task bound to repositories and a branch
  (`task.ts bind`) shows the pull request of that branch at the end of its line:
  `[PR #45 merged]`, `[PR #7 open]`, `[PR #8 draft]`, `[PR #9 closed]` or
  `[no PR]`. With several bound repositories each entry names its repository.
  The list asks `gh pr list` once per repository on `github.com`, for open tasks
  only. If `gh` is missing, not logged in, fails or does not answer within ten
  seconds, the entry reads `[PR unknown]` and the list stays complete. The
  repositories of a workspace may belong to different GitHub accounts: name the
  account in `workspace.json` (see [Repository account](#repository-account)).
- If `claude` is missing, fails or does not answer within ten seconds, the tasks
  are still listed, followed by "Sessions unknown".
- A task whose `status.json` cannot be read is listed with the error; the list
  does not stop.
- If the host is Claude Code and `.claude/settings.json` (or
  `settings.local.json`) holds no `task.ts hook` entry, the list says so and
  points to this README. It never changes the file.

## BA Test Flow

Business analysts (BAs) plan acceptance tests inside the task. In the analysis
phase, once the task has a PRD or a design discussion, `/create-test-plan`
writes `tasks/<slug>/NN-test-plan-<description>.md`: test goals, scope, and
test cases with story, priority, preconditions and steps, each step as
`<action> -> <expected result>`. The plan is the single source of the test
flow and is committed with the other task artifacts. The BA guide is installed
with the skill at `<skills-dir>/create-test-plan/references/ba_guide.md`.

After a peer confirmed the PRD or design discussion, the same skill transfers
the cases to test management (first Zephyr, through the session's Jira MCP
tools). It shows a preview, writes only after the BA confirms it, and records
the case-to-key mapping, the gate and any gaps in the plan's `Zephyr Sync`
section. The team-shared config `.agentic-toolkit/test-management.json` is
proposed by exploring the connected system, confirmed once by a team member
and committed; the toolkit installer does not write it. Each system is
described by an adapter that declares which contract operations it supports.

At acceptance, `/run-acceptance` guides the BA through the synced cases step by
step in chat. Each result, comment and screenshot goes into
`tasks/<slug>/NN-test-run-<run-id>.md` and `tasks/<slug>/evidence/<run-id>/`
right away, and the run is documented as a Test Execution with step results.
A case changed after its transfer is not runnable until it is transferred
again. Operations the system cannot perform are listed under `Gaps` in the run
record and reported. A failed step leads to a bug proposal; only a proposal
the BA confirms creates a Jira bug linked to the story and the execution, and
the BA then continues or aborts the run. A retest is a new run: the skill
suggests the failed and aborted cases of the last run, links the bugs the BA
names as fixed to the new execution, and records the retested run in
`retest_of`. Earlier run records stay unchanged. `run-acceptance` carries its
own copies of the contract and adapter references; a test keeps them
identical.

## Knowledge Skills

Two skills keep a team's knowledge in the
[Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format)
(OKF v0.3), a directory of Markdown files with YAML frontmatter:

| Skill | Use |
| --- | --- |
| `okf-generate` | Knowledge in: finds duplicates, writes or updates a concept, its `index.md` and `log.md` entries, and validates the bundle |
| `okf-consume` | Knowledge out: answers a question from the bundle with its sources, their status and freshness; reads only |

Both read the bundle's own rules first, for example `templates/README.md`, and
these win over the skill. Setup creates no bundle: without one, `okf-generate`
proposes a root and a small tree and waits for approval.

The scripts `scan.py` and `validate.py` need Python 3.9 or later and PyYAML;
setup does not check or install either. Without them the skills read the
`index.md` files and check the rules by hand.

## Who Runs Which Skill

The role scenario guide shows product owners, business analysts, testers and
developers who starts which skill, in which repository, and when the task is
handed over to development. It explains the simple route through a design
discussion and the complex route through research and a PRD, with criteria
for choosing between them. The guide is `docs/role-scenarios.md` in the
toolkit source; it is not part of the installed package.

## Team Workspace

The `workspace` mode keeps a team's own repositories and other products'
repositories side by side in one persistent folder:

```text
<workspace>/
├── INDEX.md                        generated map of the repositories (name set by index_file)
├── repos/<repository>/             own repositories; main checkouts stay on main
├── refs/<repository>/              reference repositories; read-only, fast-forward only
└── worktrees/<repository>/<slug>/  one worktree per task
```

A new workspace from a missing folder, with a new Primary Repository and one
reference repository:

```text
bunx github:jonaskuhlmann/agentic-toolkit /path/to/workspace \
  --mode workspace --primary-name product-a \
  --workspace-repo producer-x=https://git.example/producer-x.git#main:reference
```

An existing repository in `<workspace>/repos/` can be set up the same way with
the repository as path; setup never moves it.

- In workspace mode on a path without a repository, the path is the Workspace
  Root. For a repository path, `--workspace-root PATH` sets the root; it
  defaults to the parent of `repos/`, otherwise setup asks.
- `--workspace-repo NAME=URL[#BRANCH][:documentation|own|reference]` is
  repeatable; branch `main` is the default, and so is the role: `own` in a
  Documentation Repo workspace, `reference` next to an `own` Primary
  Repository. URLs may be
  remote, `file://` or absolute local paths. Interactive first setup asks for
  further repositories by URL (see [Repositories](#repositories)).
- The preview lists the `workspace.json` diff; after approval setup writes the
  files and runs `workspace.ts sync` once, which creates the folders, clones
  the listed repositories and writes the workspace map.
- To add or remove a repository later, use the [rerun menu](#rerun-menu), the
  flags, or a reviewed, committed change of `.agentic-toolkit/workspace.json`.
  Being listed there authorizes cloning. Removing an entry leaves its clone in
  place.

`bun .agentic-toolkit/bin/workspace.ts sync` clones missing repositories and
fast-forwards existing ones; a clone with local changes, on another branch or
diverged is left unchanged and reported. `status` shows path, branch, commit
and ahead/behind for each clone.

To give the whole team the same commits, lock the workspace and commit the
lock file:

```text
bun .agentic-toolkit/bin/workspace.ts sync --lock
git add .agentic-toolkit/workspace.lock.json && git commit -m "Lock workspace"
```

`sync --lock` first syncs as above, then writes
`.agentic-toolkit/workspace.lock.json` with the branch and commit of every other
listed repository (the checkout holding the lock is not listed in it). It
writes nothing when a repository could not be synced or has commits that are
not on `origin/<branch>`, because others could not fetch them; push those
first. A lock with the same commits stays unchanged.

`sync --locked` brings each repository to its locked commit instead of the
branch tip. A missing clone is cloned with its branch starting at the locked
commit (still tracking `origin/<branch>`); an existing clone is fast-forwarded
up to the locked commit, never past it. The script never moves a branch back:
a clone ahead of the lock or diverged from it is reported and left unchanged,
and the run exits with status 1. Repositories added to `workspace.json` after
the lock are synced as usual and marked as not in the lock. A later plain
`sync` fast-forwards to the branch tips again. The lock pins whole
repositories for the team; `tasks/<slug>/refs.lock` (below) pins only the
reference repositories for one task.

With the workspace location, `worktree.ts <slug>` first syncs (a failed sync
creates nothing), then creates the worktree and writes
`tasks/<slug>/refs.lock` with the commit and relative path of every reference
repository; an existing lock stays unchanged. `--no-sync` skips sync and lock.

## Documentation Repo

A team can make its Primary Repository a Documentation Repo: the one place
for the team's skills, settings, task artifacts and free team content. Code
repositories are listed next to it with the role `own` and receive no toolkit
files; they are only cloned.

Repository roles in `.agentic-toolkit/workspace.json`:

- `documentation`: the Documentation Repo. At most one entry, and it is always
  the Primary Repository (the checkout that carries the toolkit files).
- `own`: a team repository. Without a `documentation` entry, the Primary
  Repository is an `own` entry, as in 1.1.0.
- `reference`: another product's repository, read-only for agents.

The Documentation Repo has a fixed layout:

```text
team-docs/
├── .claude/skills/       managed by the installer (the host's skill folder)
├── .agentic-toolkit/     workspace.json, project.json, worktree.json, managed.json,
│                         bin/; local.json holds personal settings and is Git-ignored
├── CLAUDE.md             orientation file, created once (AGENTS.md for Copilot
│                         in VS Code and Codex CLI)
├── tasks/<slug>/         task artifacts, created by the skills
└── team/                 free team content
```

- The installer creates `team/README.md` once, when the repository first
  becomes the Documentation Repo, as a new file in the reviewed preview. It is
  not recorded in `managed.json`: the installer never updates or deletes it,
  and a team that removes it does not get it back.
- The installer creates the setup host's orientation file in the same way,
  when the repository first becomes the Documentation Repo and has no such
  file yet: `CLAUDE.md` for Claude Code, `AGENTS.md` for Copilot in VS Code
  and Codex CLI (see [Hosts and Limits](#hosts-and-limits)). The host loads it
  in every session opened in the Documentation Repo, with or without a skill.
  It holds
  pointers only: the workspace map (`INDEX.md` or `index_file`), `workspace.ts status`, the code
  repositories' own instructions, the search boundary, the rule that another
  task's worktree is out of scope unless the user names it, and the
  `task start` command. Its paths are relative to the Documentation Repo in
  `repos/<name>/`. When the file already exists, setup proposes its
  current content plus an appended orientation section as an optional diff.
  Declining it leaves the file unchanged and setup continues; a rerun does
  not propose it again (see
  [Approvals, Updates and Conflicts](#approvals-updates-and-conflicts)).
  Only the founder's setup host gets the file; a member who joins with
  another host gets none, because the repository is already the
  Documentation Repo.
- `tasks/` is not created by the installer; the task skills create it.
- Task artifacts stay in the Documentation Repo on its listed branch. Code
  changes happen only in `worktrees/<repository>/<slug>/` of a code
  repository; the workspace map states both rules for agents.

The first team member marks the Primary Repository with `--primary-role
documentation`, lists the code repositories, then commits and pushes the
result:

```text
bunx github:jonaskuhlmann/agentic-toolkit /path/to/workspace \
  --mode workspace --primary-repo https://git.example/team-docs.git \
  --primary-role documentation \
  --workspace-repo product-a=https://git.example/product-a.git:own
git -C /path/to/workspace/repos/team-docs add -A
git -C /path/to/workspace/repos/team-docs commit -m "Add agentic-toolkit setup"
git -C /path/to/workspace/repos/team-docs push
```

A second member joins through the Documentation Repo's URL alone, as
described in [Joining a Workspace](#joining-a-workspace), without `--host`:

```text
bunx github:jonaskuhlmann/agentic-toolkit /path/to/workspace \
  --mode workspace --primary-repo https://git.example/team-docs.git
```

Interactive first setup asks "Is this repository the Documentation Repo?"
once for the Primary Repository, right after its URL and before the structure
box; Enter means yes, "no" gives `own`. `--primary-role` answers the question;
without it, non-interactive first workspace setup uses `documentation`.
**Breaking change in 1.3.0:** up to 1.2.x the default was `own`; pass
`--primary-role own` to keep that behavior. The flag applies
only in workspace mode and sets the role of a Primary Repository that
`workspace.json` does not list yet; setup stops instead of changing the role
of a listed one, except for the conversion `own` to `documentation` (see
[Converting an Installation](#converting-an-installation)). Joining takes the role from the committed `workspace.json`:
an interactive run with a Primary Repository URL does not ask the role question
before the clone. After the clone, a committed `workspace.json` decides the
role and nothing is asked; a repository without one is asked then, as a first
setup.

### Documentation Repo as Workspace Root

By default the Workspace Root lies outside every repository. Instead, the
Documentation Repo's own Git root can be the Workspace Root, so a team keeps
one folder: the Documentation Repo with `repos/`, `refs/` and `worktrees/`
inside it.

```text
<doc-repo>/                         Workspace Root and Documentation Repo
├── tasks/<slug>/                   task artifacts (versioned)
├── INDEX.md                        workspace map (Git-ignored; name set by index_file)
├── repos/<repository>/             own repositories (Git-ignored)
├── refs/<repository>/              reference repositories (Git-ignored)
└── worktrees/<repository>/<slug>/  one worktree per task (Git-ignored)
```

```text
bunx github:jonaskuhlmann/agentic-toolkit /path/to/doc-repo --host claude-code \
  --mode workspace --workspace-root /path/to/doc-repo --primary-role documentation \
  --worktree-location workspace --non-interactive --authorize
```

- **Condition.** The layout applies only when the Workspace Root is exactly the
  setup target and the target's role is `documentation`. For an `own`
  repository the root inside the repository stays refused, as does a root in a
  subfolder of any repository.
- **`.gitignore`.** Setup proposes ignore rules for `/repos/`, `/refs/`,
  `/worktrees/` and the workspace map, next to `local.json`, for your
  approval. `sync` checks all rules first and stops without creating anything
  when one is missing, so clones and worktrees never show up in `git status`
  of the Documentation Repo. `worktree.ts` checks the rule for its own
  worktree folder (also with `--no-sync`); the other rules are the job of
  `sync`, which it runs first by default.
- **Tracked paths.** Setup and `sync` refuse, before writing or creating
  anything, when Git tracks the workspace map file or anything below `repos/`,
  `refs/` or `worktrees/`: an ignore rule does not protect tracked files, and
  the map would overwrite your file. For a tracked `INDEX.md` choose another
  name with `--workspace-index-file <NAME>`.
- **Texts.** The workspace map names `tasks/<slug>/` in the root instead of a
  path under `repos/<doc>/`.
- **Limits.** Nothing is moved: switching an existing workspace to this layout
  means moving the clones yourself, then running setup with the new root. An
  old workspace map is left in place and reported, but only when it is a
  toolkit-generated map (recognized by its generated header) that Git does not
  track; `sync` never deletes it.
- **Orientation file.** The orientation file (`CLAUDE.md` or `AGENTS.md`) is
  created only once, with the paths of the separate layout (`../../INDEX.md`,
  `../<repository>/`, `../../worktrees/`). In the root layout, or when
  `index_file` is set, edit it by hand; the installer does not rewrite it, and
  its next steps remind you.
- **`index_file`.** `workspace.json` takes an optional `"index_file"`: a plain
  file name of letters, digits, `.`, `_` and `-` that ends in `.md`, does not
  start with `.` and is not `index.md` or `README.md` (any case), for a
  Documentation Repo that already uses `INDEX.md` for something else. The
  default `INDEX.md` is not a valid value; omit the field instead.
  Set it with `--workspace-index-file NAME`. Without the field the file is
  `INDEX.md` and `workspace.json` keeps its bytes. The orientation file keeps
  its separate-layout paths (see above); adjust the map name there by hand.

### Repository account

A workspace may hold repositories of several GitHub accounts. Each entry of
`workspace.json` takes an optional `"account"`, the GitHub login that owns the
repository (letters, digits, `-` and `_`, at most 39 characters, not starting
with `-` or `_`):

```json
{ "name": "app", "url": "https://github.com/alice/app.git", "branch": "main", "role": "own", "account": "alice" }
```

`task.ts list` uses it for the pull request of a task: it fetches the token with
`gh auth token --user <account>` and gives it, as `GH_TOKEN`, to the one
`gh pr list` call only. If that account is not logged in, the pull request is
unknown; no other account's token is tried, the active account is never
switched, and the token is never printed or stored. Without `account`, `gh`
runs as it is configured. Add the field by hand; it is optional, a
`workspace.json` without it keeps its bytes, and `--workspace-repo`, a role
change or a repeated name keep an existing `account`. The next setup run records
the edited file like any hand edit of a managed file.

### Converting an Installation

A single-repository installation (worktree location `repo`, `home` or
`custom`) or a workspace whose Primary Repository is `own` converts to a
documentation workspace from the rerun menu ("make this the Documentation
Repo"). The action explains the change, proposes the workspace root (the parent
of `repos/` when the repository lies there, otherwise it asks), and asks for
code repositories with the defaults of a Documentation Repo (`own`). The
repository itself is never moved; the workspace map records its path. The usual
preview and approvals follow: new team files (`team/README.md`, the orientation
file, `workspace.json`, `project.json`), the diffs of existing files
(`managed.json`, `.gitignore`) and the workspace folders and clones created by
the sync after the apply. Skill files stay unchanged.

The flag equivalent is `--primary-role documentation` on an existing
installation; it converts instead of stopping, and a non-interactive run needs
`--workspace-root` for a repository outside `<workspace>/repos/`. The reverse
(`documentation` to `own`) is refused.

### Team Settings

The first setup of a Documentation Repo writes the team settings to
`.agentic-toolkit/project.json`. The file is managed like `workspace.json`:
it appears in the reviewed preview, its hash is recorded in `managed.json`,
and the team commits it.

```json
{
  "schema_version": 1,
  "hosts": ["claude-code"],
  "skills": ["setup-worktree"],
  "branch_prefix": ""
}
```

| Setting | Scope | Where | Default |
| --- | --- | --- | --- |
| Repositories, roles, branches | team | `workspace.json` | none |
| Host | team, one per team | `project.json` `hosts` (exactly one entry) | `--host` or the answer at first setup |
| Optional skills | team | `project.json` `skills` (validated against the host's optional skills) | `setup-worktree` |
| Task branch prefix | team | `project.json` `branch_prefix` | empty |
| Worktree bootstrap steps | team | `worktree.json` | none |
| Code repository bootstrap steps | team | `worktree-repos/<name>.json` | none |
| Workspace root, worktree location | personal | `local.json` (Git-ignored) | asked at setup and join |

- A joining member takes the host and the optional skills from
  `project.json`, so the generated skills are byte-identical to the first
  member's. A `--host` or `--include-optional` that differs from the team
  settings stops setup before any toolkit file is written. Join with
  `--primary-repo` to skip the host question: an interactive setup asks the
  host before it asks for the URL, and the team host then replaces that
  answer with a note.
- `local.json` holds no host while `project.json` exists; the installed
  `worktree.ts` reads the host from `project.json` and falls back to
  `local.json` for installations without it.
- Change the host or the optional skills through the rerun menu's change
  settings. The `project.json` diff is shown before it is written, and the
  result is a commit the team reviews like any other change.
- `branch_prefix` is kept as committed; setup does not ask for it. A task's
  branch is `branch_prefix` plus the task slug, for example `feature/` gives
  `feature/order-export`.
- A malformed or invalid `project.json` stops setup and join with the reason.

The toolkit knows every settings file in `.agentic-toolkit/`: `workspace.json`,
`project.json`, `worktree.json`, each `worktree-repos/<name>.json`, the
skill-owned `test-management.json`
(written by `/create-test-plan`, optional), `workspace.lock.json` (written by
`workspace.ts sync --lock`, optional) and the personal `local.json`
(checked only for being Git-ignored). A join and a rerun list each invalid
file and each missing required file under "Settings need attention" and
continue. They also warn when `managed.json` was written by a newer toolkit
than the one running; rewriting the managed files with the older version
then needs an explicit approval.
`bun .agentic-toolkit/bin/workspace.ts status` prints the state of every
settings file and the toolkit version that wrote the managed files.

### Code Worktrees

The Documentation Repo stays on its listed branch and never gets a task
worktree. Code changes happen in a worktree per code repository, created from
the Documentation Repo's checkout for a task that has a `status.json`:

```text
bun .agentic-toolkit/bin/worktree.ts order-export --repo product-a
bun .agentic-toolkit/bin/worktree.ts order-export --repo service-b
```

- `--repo <name>` names an `own` repository of `workspace.json`; without it,
  and for the `documentation` or a `reference` repository, the script stops
  and creates nothing.
- The worktree lies at `worktrees/<name>/<slug>/` on the task's branch:
  `branch_prefix` plus the slug for the first repository, the bound branch for
  every later one. A second repository can join a task at any time.
- The script syncs the workspace first, then records the binding in
  `tasks/<slug>/status.json` with `task.ts bind`.
- The code worktree gets no `tasks/` folder. Task artifacts and `refs.lock`
  stay in the Documentation Repo's `tasks/<slug>/`; the lock's paths are
  relative to the Documentation Repo.
- Each code repository's bootstrap steps live in
  `.agentic-toolkit/worktree-repos/<name>.json` of the Documentation Repo,
  with the same `copy` and `commands` lists as `worktree.json`. Files are
  copied from the code repository's main checkout. A clone exists only after
  the sync, so setup proposes the detected steps right after it, in the same
  run, for repositories cloned or switched to `own` in that run. They are
  stored through one follow-up plan with its own preview and approval, and only
  when confirmed. A later rerun proposes them for other clones; an existing
  file is kept.
- Later code repositories added through the rerun menu or `--workspace-repo`
  are `own` by default, so `worktree.ts <slug> --repo <name>` works at once;
  the next steps name that command for each new source repository.

In a Documentation Repo, `create-plan` gives every plan phase a
`Repositories:` line and a `Verification:` list with one command per code
repository.

### Task Sync Check

Every task skill starts with `bun .agentic-toolkit/bin/task.ts check <slug>`.
You can run it yourself at any time.

| Finding | Level | Offered fix |
| --- | --- | --- |
| Bound worktree missing | blocks (exit 2) | recreate from the local branch, else take over the pushed `origin/<branch>`; never a fresh branch |
| Bound worktree on another branch | blocks (exit 2) | `git switch <branch>` in the worktree, only with a clean tree |
| Base branch moved since the task branch left it | warns (exit 1) | none |
| Code repository's main checkout off its listed branch | warns (exit 1) | none |
| Documentation Repo behind `origin` | warns (exit 1) | none; the line names `git pull --ff-only` |
| Team files on `origin` written by a newer toolkit | warns (exit 1) | none |
| You are not an assignee | warns (exit 1) | none |
| Settings finding (missing or invalid file) | warns (exit 1) | none |

- A skill stops on exit 2 and shows warnings on exit 1.
- The check reads local Git state and `git ls-remote`. It does not fetch.
- `--fix` offers each available fix in a terminal. Its Git commands run only
  after `y`. A run without a terminal never fixes.
- If a bound branch is neither local nor on `origin`, it exists only on the
  machine that created the worktree. The check names the responsible person,
  who must push it.
- A recreated worktree does not run the bootstrap steps.

### Two Kinds of Sessions

A Documentation Repo task runs in two kinds of sessions:

- **Planning and acceptance sessions** run in the Documentation Repo's
  checkout. Task capture, research, design, plan, test plan and
  `/run-acceptance` write to `tasks/<slug>/` there, on any host.
  The Documentation Repo's orientation file (`CLAUDE.md` or `AGENTS.md`)
  orients these sessions even without a skill: it points to the workspace map, the
  code repositories and the search boundary.
- **Implementation sessions** also run in the Documentation Repo's checkout,
  on every host. The code worktrees are attached to the session, never opened
  as the session folder. Open them with the start command from the
  Documentation Repo's checkout; `/create-plan` offers it after the plan:

```text
bun .agentic-toolkit/bin/task.ts start order-export
```

1. The command runs the [Task Sync Check](#task-sync-check). A hard mismatch
   stops it before anything opens.
2. It takes the latest plan, `tasks/<slug>/NN-plan-<name>.md`, or, in a task
   without a plan, the latest structure outline
   `NN-structure-outline-<name>.md`, which `/implement-outline` implements. It
   takes its current phase. That is the first `## Phase N:` section with an unchecked
   box, or the phase given with `--phase N`. A phase is finished when every
   box is checked or its title carries ✅.
3. Every repository on the phase's `Repositories:` line must be bound to the
   task. The start command stops with the `worktree.ts ... --repo` command
   otherwise. It also stops for `Repositories: none` and for a phase without
   the line.
4. It moves the task state to `implementing` and opens the team host from
   `project.json`.

The session opens in the Documentation Repo on every host and the bound code
worktrees are attached:

| Host | Command that opens the session |
| --- | --- |
| Claude Code | `claude '<first prompt>' --add-dir <worktree>... --name '<slug>: implement p<N>' --session-id <id>` |
| Copilot in VS Code | `code . --add <worktree>...`; the first prompt is printed for the chat |
| Codex CLI | `codex '<first prompt>' --add-dir <worktree>...` |

- The skills and the sync check load from the Documentation Repo. The code
  repository's own instructions (`AGENTS.md`, `CLAUDE.md`) do not load there;
  `/implement-plan`, `/implement-outline`, `/iterate-implementation`,
  `/ci-commit` and `/describe-pr` read them in each worktree before the first
  edit and run the plan's `Verification:` commands there.
- The same skills commit code per repository in its worktree and commit
  `tasks/<slug>/` separately in the Documentation Repo. They push nothing.
- That the agent stays inside the attached worktrees is a convention in the
  skill text. The host does not enforce it.
- The first prompt names the plan, the phase, the task folder, the worktrees,
  the branch and the plan's verification commands.
- For Claude Code, `start` names the session `<slug>: implement p<N>`, picks
  the session id itself and appends the link to the task to
  `.agentic-toolkit/sessions.jsonl` before the start, so it works without the
  hook. If the file cannot be written, `start` prints a warning and starts
  anyway. Copilot and Codex get neither a name nor a link.
- `--print` prints the command instead of running it and changes nothing: no
  host starts, the state stays, and nothing is written to `sessions.jsonl`. The
  printed command has `--name` but no `--session-id`. The check and the summary go to stderr,
  and the command goes to stdout.
- If you open a code worktree directly as the session folder, the toolkit
  skills are not available there, because code repositories carry no toolkit
  files. Use the start command instead.
- The start command needs a workspace whose Primary Repository is the
  Documentation Repo. In other workspaces, open the task worktree directly;
  its skills are committed in the repository itself.
- Whether each host edits files and runs commands in an attached worktree
  without a path prompt has not been runtime-tested yet; see
  `docs/host-compatibility.md`. If a host asks for confirmation per edit, that
  is recorded there.

### Unattended Run

`run` implements the open phases of a task while nobody is there (Claude Code
only):

```text
bun .agentic-toolkit/bin/task.ts run order-export [--phase N] [--json]
```

It takes the same document as `start`. Without `--phase` one session implements
every open phase: a phase whose title carries no ✅ and that is not fully checked
off. All worktrees bound to the task are attached, a phase with
`Repositories: none` is left to the skill, and a named repository that is not
bound stops the run before it starts. With `--phase N` it implements that phase
with its worktrees. The session is one Claude Code session with Opus and the
prompt `/implement-plan tasks/<slug>/<plan> all open phases, unattended run`
(`phase <N>` in place of `all open phases` with `--phase`, `/implement-outline`
for an outline). Every session gets the
rules of `factory/unattended.md`: ask nothing, commit on the task branch only,
never push or open a pull request, do not commit the task folder. The session
needs `.claude/factory.settings.json` with a deny list; without it the run
ends as `session_failed`.

The words `unattended run` in the prompt switch on the section "Unattended Run"
of both implement skills. For each phase the `implementer-agent` implements and
the `tester-agent` tests every checkbox, with at most two rounds of correction.
The session then runs the `Verification:` commands and the automated checkboxes
itself. A passed phase gets one commit per repository, a section in
`tasks/<slug>/NN-test-protocol.md` and only then ✅; manual checkboxes stay
unchecked. A phase that does not pass stays open with its changes uncommitted,
and no further phase starts. Without those words the skills wait for you as before.

The run does not start, and ends with exit 2, when the sync check blocks, a
session of an earlier run of the task is still running, the phase named with
`--phase` already carries ✅, no phase is open or one of the worktrees has
uncommitted changes. A running session is named with its PID and the `kill`
command that ends it; this also finds the session a killed script left behind.
It is found on Linux only, through `/proc`: a `claude` process that carries the
mark of an unattended session and a session name `<slug>: …`. A session from
`task.ts start` does not count, and two runs started in the same moment may miss
each other. Otherwise
the state moves to `implementing`, the session is linked to the task in
`sessions.jsonl` and the run ends with one of five outcomes:

| Outcome | Meaning |
| --- | --- |
| `passed` | the skill reports passed, the title of every requested phase carries ✅ and the worktrees are clean |
| `check_failed` | the skill reports failed, or reports passed without ✅ or with uncommitted changes |
| `session_failed` | the session failed, or the skill reports that it is blocked |
| `timeout` | 120 minutes passed without a new ✅, or 30 minutes without any output; the reason names which |
| `quota` | the usage limit resets later than 300 minutes of waiting; the reset time is named if known |

Both limits leave out the wait for quota. The session limit starts again with
every ✅, which the script reads every 15 seconds and once more after the session
ended, so a long plan can run for hours while it makes progress. The result
names the phases that got their ✅ in this run, also when a later one failed.

The exit code is 0 for `passed` and 1 for the other four. With `--json` stdout
holds only the result and the report goes to stderr. The log of each session
lies under `~/.local/state/agentic-toolkit/runs/`, outside every repository,
because it holds the output of the commands the session ran. Its last line names
the longest time without output (`longestSilenceMinutes`).

## Approvals, Updates and Conflicts

- Structure changes (folders, `git init`, clones) need the stage 1 approval.
- New files need only the operation's authorization.
- A change to an existing file needs approval of its exact diff, bound to its
  before/after hashes.
- A managed file you edited locally stops setup with a conflict naming the
  file. Inspect it (`git diff -- <path>`), restore it or move your edits, then
  rerun. An approval never overrides a conflict.
- Files the new version no longer ships are offered for deletion only when
  unchanged, each with its own approval. If such a file is already gone, setup
  drops its entry from `managed.json`. A missing file the toolkit still ships,
  such as a team settings file, stops setup until you restore it.
- An optional diff (the orientation section appended to an existing
  `CLAUDE.md` or `AGENTS.md` in a new Documentation Repo) is shown like any
  other diff, but declining it skips only that file: setup prints, for
  example, `skipped: CLAUDE.md left unchanged; orientation not added` and
  continues. A
  non-interactive run without its `--approve-change` skips it as well and
  prints the exact `--approve-change` value. Pass that value in the same setup
  run: the append is proposed only when the repository first becomes the
  Documentation Repo, so a later rerun does not offer it again.

To update, run setup again from the repository, with the new tag (see
[Install from GitHub](#install-from-github)), and choose `update toolkit` (the
menu default), or pass flags. The preview shows the changed skills, obsolete
files and the `managed.json` diff; one approval round applies all of them.

## Non-Interactive Use

Pass the path, `--host` and `--non-interactive`. Without `--authorize` the run
is a preview and writes nothing; on a path without a repository it stops after
the stage 1 preview. `--authorize` approves stage 1 and stage 2. A path without
a repository also needs `--mode`, and workspace mode needs `--primary-repo` or
`--primary-name`. Bind approvals of changed files to the previewed hashes:

```text
--approve-change PATH=BEFORE_SHA256:AFTER_SHA256   (use - for a missing file)
--approve-delete PATH=SHA256
```

Missing values or approvals stop the run; no defaults are invented. Only an
optional diff without its approval is skipped instead (see
[Approvals, Updates and Conflicts](#approvals-updates-and-conflicts)).
Examples:

```text
# single repository in a new folder, including the first commit
bunx github:jonaskuhlmann/agentic-toolkit /path/to/project --host claude-code \
  --mode single --non-interactive --authorize --initial-commit

# join a workspace through its Primary Repository
bunx github:jonaskuhlmann/agentic-toolkit /path/to/workspace --host claude-code \
  --mode workspace --primary-repo https://git.example/product-a.git \
  --non-interactive --authorize

# remove a repository entry from an installation (the clone stays)
bunx github:jonaskuhlmann/agentic-toolkit /path/to/workspace/repos/product-a \
  --remove-workspace-repo producer-x --non-interactive --authorize
```

Exit status: 0 on success; 1 when setup completed but a repository could not
be synced or the first commit failed; 2 for a preview, a cancel, missing values
or errors.

## Command Reference

```text
agentic-toolkit [target] [--operation setup|generate] [--host HOST]
                [--mode single|workspace] [--primary-repo URL[#BRANCH]]
                [--primary-name NAME] [--primary-role own|documentation]
                [--include-optional SKILL]...
                [--worktree-location repo|home|custom|workspace]
                [--worktree-base PATH] [--workspace-root PATH] [--workspace-index-file NAME]
                [--workspace-repo NAME=URL[#BRANCH][:documentation|own|reference]]...
                [--remove-workspace-repo NAME]...
                [--worktree-copy PATH]... [--worktree-command CMD]... [--no-worktree]
                [--output-dir PATH] [--approve-change PATH=BEFORE:AFTER]...
                [--approve-delete PATH=SHA256]... [--authorize] [--initial-commit]
                [--non-interactive]

bun .agentic-toolkit/bin/worktree.ts <slug> [--repo NAME] [--from <ref>] [--dry-run] [--no-sync] | --list-stale
bun .agentic-toolkit/bin/workspace.ts sync [--lock | --locked] | lock <task-dir> | status
bun .agentic-toolkit/bin/task.ts status <slug> [--init] [--state STATE] [--responsible NAME] [--assignees A,B]
bun .agentic-toolkit/bin/task.ts bind <slug> <repository> [--branch BRANCH] [--rebind]
bun .agentic-toolkit/bin/task.ts check <slug> [--fix]
bun .agentic-toolkit/bin/task.ts start <slug> [--phase N] [--print]
bun .agentic-toolkit/bin/task.ts run <slug> [--phase N] [--json]
bun .agentic-toolkit/bin/task.ts list
```

| Flag | Effect |
| --- | --- |
| `--mode single\|workspace` | setup mode; implied by workspace or worktree flags |
| `--primary-repo URL[#BRANCH]` | clone the Primary Repository; without `#BRANCH` the remote default branch |
| `--primary-name NAME` | name of a new Primary Repository, or replaces the name derived from the URL |
| `--primary-role own\|documentation` | role of the Primary Repository on first workspace setup; `documentation` makes it the [Documentation Repo](#documentation-repo) |
| `--initial-commit` | approves the first commit of a repository created in this run |
| `--workspace-index-file NAME` | sets `index_file` in `workspace.json`, the name of the workspace map (letters, digits, `.`, `_`, `-`, ending in `.md`, not starting with `.`; default `INDEX.md`); needs the `workspace.json` approval |
| `--remove-workspace-repo NAME` | removes a `workspace.json` entry; the clone stays |

`--primary-repo` and `--primary-name` apply only to a path without a Git
repository and cannot be combined with `--mode single`. With `--primary-repo`
and no `--host`, the host is asked after the clone, and only when the clone
carries no `project.json`. Without a target,
setup asks for it. `--operation generate --output-dir PATH` writes the skills
and roles as plain files into a directory outside the target and the package,
without managing them in the target. `--include-optional setup-worktree` is
accepted for compatibility; the worktree skill is part of the default. All
1.5.0 flags are still accepted.

## Hosts and Limits

The generated files follow each host's documented format; see
`docs/host-compatibility.md` and `profiles/<host>/README.md` in the toolkit
source. No host has been runtime-tested. Role tool restrictions are described in
the role text only and are not emitted as host metadata. Claude Code role files
carry a model alias as a default (`haiku` for the search roles, `sonnet` for
analysis, review and testing; `implementer-agent` carries none and uses the
session model); the host configuration can override it,
and whether Claude Code honors it at runtime is untested. Copilot and Codex
role files carry no model setting and use the session model. The session-title
convention is `<task-slug>: <work-step>`; hosts without a verified rename
capability get a manual title suggestion.

The orientation file of a Documentation Repo is the file each host loads
automatically from the repository root without a setting, per its
documentation:

| Host | Orientation file | Runtime status |
| --- | --- | --- |
| Claude Code | `CLAUDE.md` | Tested: headless Claude Code 2.1.330 session with 1.2.4 |
| Copilot in VS Code | `AGENTS.md` (`.github/copilot-instructions.md` also loads by default; `AGENTS.md` is shared with Codex) | Untested in VS Code; the generated file was tested with Copilot CLI 1.0.97 |
| Codex CLI | `AGENTS.md` (an `AGENTS.override.md` in the same folder takes precedence) | Untested |

Sources and dates are in `docs/host-compatibility.md`.

The terminal interface is tested on Linux only, with a virtual terminal and a
pseudo-terminal smoke test through util-linux `script`. Its look in other
terminals, Windows consoles and macOS is untested.

## Release Notes

### Unreleased

- **`task.ts run <slug> [--phase N] [--json]` implements a plan unattended.**
  It starts one Claude Code session with the implement skill for all open phases,
  or for one with `--phase`, and reports `passed`, `check_failed`,
  `session_failed`, `timeout` or `quota`. A session ends after 120 minutes
  without a new ✅ or 30 minutes without output, waits for quota not counted.
  On Linux a run does not start while a session of an earlier run of the task is
  still running.
  Setup now installs `.agentic-toolkit/bin/factory/` with `task.ts`.
- **`implement-plan` and `implement-outline` work without a person.** With
  `unattended run` in the prompt a new role, `tester-agent`, tests what the
  `implementer-agent` built, and the skill commits, writes
  `NN-test-protocol.md` and sets ✅. Without it both skills behave as before.
- **`implementer-agent` uses the session model** instead of `sonnet`, also
  outside `task.ts run`.
- **`task.ts start` and `run` also read structure outlines.** A task without a
  plan opens its latest outline with `/implement-outline`.
- **`task.ts run` ends 2 seconds earlier.** A timer that was no longer needed
  kept it alive after the session had ended.
- **Test runs are no longer repeated.** The `implementer-agent` runs the test
  files of its phase, the main session the whole suite once before the commit.
  `iterate-implementation` runs the test files of the fix, and the whole suite
  after all phases are done. A test is checked with a deliberate fault at most
  once, in a copy outside the worktree, and the `tester-agent` reads the evidence.
- **New skills `okf-generate` and `okf-consume`.** Every setup installs them on
  all hosts: one writes knowledge into an
  [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format)
  bundle, the other answers questions from it. They are modified copies of
  Google's skills and follow the bundle's own rules first. Their scripts need
  Python 3.9 with PyYAML. Setup now installs 30 skills for Claude Code (29 for
  Copilot and Codex). See [Knowledge Skills](#knowledge-skills).
- **`task.ts list` shows the pull request of a task's branch.** A task bound to
  repositories and a branch gets `[PR #45 merged]`, `[PR #7 open]`, `[PR #8
  draft]`, `[PR #9 closed]`, `[no PR]` or `[PR unknown]` at the end of its line,
  from `gh pr list` on `github.com` repositories.
- **New optional `account` field per repository in `workspace.json`.** The
  GitHub login that owns the repository; the list fetches that account's token
  with `gh auth token --user` for the one `gh pr list` call and never switches
  the active account. An existing `workspace.json` without it keeps its bytes.
  See [Repository account](#repository-account).

- **`task.ts list` shows open tasks and sessions.** It groups the open tasks as
  "Waiting for you", "Running" and "Paused", names the next action per step and
  lists the running Claude Code sessions of the project, also those without a
  task. It reads only and writes nothing. See
  [Open Tasks and Sessions](#open-tasks-and-sessions).
- **Sessions are named and linked to their task.** `task.ts hook` is a Claude
  Code hook for `UserPromptSubmit`: a typed skill call of the task flow sets the
  session name `<task-slug>: <work-step>` and records the task in the local
  `.agentic-toolkit/sessions.jsonl`. See
  [Session Names and Task Links](#session-names-and-task-links) for the entry
  to add to `.claude/settings.json`.
- **`/use-task` and skills started by Claude link sessions too.** `task.ts use
  <slug|number>` links a session to a task or project, the new `/use-task`
  skill (Claude Code only) calls it, and a `PreToolUse` entry for the `Skill`
  tool catches skills Claude starts itself. The name follows with the next
  prompt.
- **`task.ts start` names and links its Claude Code session.** The session
  opens as `<task-slug>: implement p<N>` with a session id chosen by `start`,
  and the link to the task is recorded before the start, so it works without
  the hook. `--print` shows `--name` and writes nothing. Copilot and Codex
  commands are unchanged.
- **Setup ignores `.agentic-toolkit/sessions.jsonl`.** Every setup checks the
  rule, so an update proposes it as a `.gitignore` diff that needs approval.
- **Deleted old scripts no longer stop an update.** A managed file that
  the toolkit no longer ships and that is already gone, such as one of the three
  `.mjs` scripts of 1.5.0, is dropped from `managed.json` instead of stopping
  setup. Any other missing managed file still stops it.
- **Setup names old calls.** It lists every line in `CLAUDE.md`, `AGENTS.md` and
  your own skills and agents that still points at a removed `.mjs` script, with
  file and line. It changes none of these files and does not change the exit
  status.
- **The installer is TypeScript.** `bin/` and `lib/` are `.ts` files checked by
  `tsc`, with the same command: `bunx github:jonaskuhlmann/agentic-toolkit`.

### 2.0.0

Breaking changes:

- **Bun instead of Node.js.** The installer and the installed scripts run with
  Bun 1.3.3 or newer. Skills and messages call them with `bun`, and setup
  starts with `bunx` instead of `npx`.
- **No tarball.** The package is installed only from its GitHub repository;
  the packaging script, the tarball and its checksum are gone.
- **Scripts are TypeScript.** `.agentic-toolkit/bin/` now holds `task.ts`,
  `workspace.ts` and `worktree.ts` with one folder of modules each and `shared/`.
  Setup proposes deleting the three `.mjs` files.
- **Update your own files.** Setup never changes `CLAUDE.md`, `AGENTS.md` or your
  own skills. Replace `node .agentic-toolkit/bin/<script>.mjs` there with
  `bun .agentic-toolkit/bin/<script>.ts`.

### 1.5.0

- **Documentation Repo as Workspace Root.** The Documentation Repo's Git root
  can be the Workspace Root (`--workspace-root` equal to the target, role
  `documentation`). Setup proposes the `.gitignore` rules, `sync` checks all of
  them before creating anything (`worktree.mjs` checks the rule for its own
  worktree folder), setup and `sync` refuse tracked map or workspace-folder
  paths, and the workspace map names `tasks/<slug>/` in the root. The
  orientation file is created once with separate-layout paths; edit it by
  hand. The separate layout works as in 1.4.0.
  See [Documentation Repo as Workspace Root](#documentation-repo-as-workspace-root).
- **`index_file`.** Optional field in `workspace.json` and flag
  `--workspace-index-file` set the name of the workspace map (letters, digits,
  `.`, `_`, `-`, ending in `.md`, not starting with `.`). Without it the
  file stays `INDEX.md` and existing `workspace.json` files are unchanged.
  After a rename, `sync` reports any old toolkit-generated map that Git does
  not track and leaves it in place.
- **Workspace lock.** `workspace.mjs sync --lock` records the branch and commit
  of every other listed repository in `.agentic-toolkit/workspace.lock.json`;
  `sync --locked` brings each clone to its locked commit, fast-forward only,
  never past the lock.

### 1.4.0

First public release under the Apache License 2.0, installable from GitHub
(`npx github:jonaskuhlmann/agentic-toolkit#v1.4.0`). Breaking change:

- **Renamed skills.** `create-tdd` is now `create-tech-design` and
  `iterate-tdd` is now `iterate-tech-design`, as in HumanLayer. An update
  proposes the new skills and the deletion of the old ones for approval.
  Task documents keep the `NN-tdd-*.md` name and `type: design-tdd`, so
  existing tasks keep working.

Other changes:

- **Agent tool limits (Claude Code).** Each role gets the tool list of its
  HumanLayer original, so the read-only research roles can no longer edit
  files with the Edit or Write tools. Copilot and Codex roles are unchanged.
- **`describe-pr` CI watch.** For a verified PR you allowed it to check, the
  skill checks for merge conflicts and watches CI until it passes. Commits,
  pushes and reruns still need separate permission.
- **Origin and license.** README and NOTICE credit HumanLayer, the project the
  toolkit is extracted from.

### 1.3.0

Documentation Repo first: first workspace setup explains the repository kinds
and makes the Documentation Repo the default. Breaking changes:

- **Default primary role.** On first workspace setup the Primary Repository is
  the Documentation Repo by default (`documentation`; up to 1.2.x: `own`). Pass
  `--primary-role own` for the old behavior.
- **Setup wording.** The setup transcript uses plain language; prompts, hints,
  the structure box and the next steps have new text. Scripts that match the
  old output must be updated. In interactive runs with more than five new
  files, setup shows a summary by area and asks "Show the details?"
  (non-interactive runs print the full preview). Diffs of existing files and
  their per-file approval are unchanged.
- **`--workspace-repo NAME=URL` without a role** gives `own` in a
  documentation workspace.
- **`task.mjs start`** opens every host in the Documentation Repo and attaches
  the bound code worktrees; the "full" and "fallback" split is removed.
- **Interactive join** asks no role question; the committed `workspace.json`
  decides.

New:

- Rerun actions "change role" for a listed repository and "make this the
  Documentation Repo" (conversion of a single-repository or `own`-primary
  installation).
- Hotfix: `worktree.mjs` records the branch binding for single-repository
  worktrees, in the worktree and in the main checkout's copy of `status.json`,
  and `task.mjs check` verifies that worktree from both.

## Maintainers

From the root of the source repository:

```text
bun run test
```

It runs every `node:test` file with Bun in a process of its own, at most 8 at a
time; `TEST_JOBS` sets another number, and paths after the command run only
these files. Releasing to a customer is a separate,
explicitly approved step. Checks and their limits are listed in
`docs/verification.md`.

`cd typecheck && bun install --frozen-lockfile && bun run check` typechecks
`bin`, `core/bin` and `lib` in strict mode, as CI does on every pull request. In
`core/bin`, `task.ts`, `workspace.ts` and `worktree.ts` are the entry files,
each with its modules in the folder of the same name, and `shared/` imports from
none of those folders. `factory/` starts Claude Code without a person present
(`session.ts`, with the rules in `unattended.md`) and ships with `task.ts`. In `lib`, `setup/` holds the steps of the setup flow (`run.ts` starts them)
and `state/` holds the records, approvals and writes of `managed.json`. No
script in `bin/`, `lib/` or `core/bin/` may have more than 500 lines.

To release for installs from GitHub, set `version` in `package.json`, commit,
and push a matching tag (`git tag v<version> && git push origin v<version>`).
`package.json` keeps `"private": true`, which stops an accidental publish to the
npm registry but does not affect installs from Git.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See
[NOTICE](NOTICE).

The toolkit is extracted from [HumanLayer](https://github.com/humanlayer/humanlayer),
Copyright 2025-2026 QueryTale, Inc. d/b/a HumanLayer, also licensed under the
Apache License, Version 2.0. The workflows and agent roles were modified:
restructured as portable skills, extended and generated for several hosts. The
attribution from HumanLayer's NOTICE is kept in [NOTICE](NOTICE).
