---
name: configure-workspaces
description: Inspect a repository and propose, review, validate, and apply existing toolkit workspace preferences through the external CLI.
---

# Configure Workspaces

## Purpose

This skill reads the project, proposes a concise workspace configuration, writes the approved files, and validates them.

The existing toolkit separates shared management state and personal preferences:

- `.agentic-toolkit/managed.json` - versioned file ownership and output hashes, produced only by the external CLI
- `.agentic-toolkit/local.json` - personal `host`, `worktree_location` (`repo`,
    `home`, `custom` with its `worktree_base`, or `workspace` with its
    `workspace_root`), Git-ignored
- `.agentic-toolkit/worktree.json` - shared, confirmed worktree bootstrap steps
    (`copy` files and `commands`), written only by the CLI
- `.agentic-toolkit/workspace.json` - shared team workspace repository list, only
    for the `workspace` location, written only by the CLI or a reviewed change

Configuration alone never creates worktrees, switches branches, copies local
files, runs setup commands, or starts sessions. Do not introduce a second config
schema, merge policy, multi-repo orchestrator, or automatic task UI.

Use plain, brief language. State each point as one human speaking to another.

## Steps to follow

<step index=0>

### Step 0: Select the repository

Check the current directory and home directory:

```text
Bash(pwd)
Bash(printf '%s\n' "$HOME")
Bash(git rev-parse --show-toplevel)
```

If `git rev-parse` succeeds, use that repository root as the working directory. State the path in one short sentence.

If the current directory is the home directory and it is not inside a Git repository, ask one question:

```text
Which repository should I configure? Send its path.
```

Use the same question when the current directory is not a Git repository. After the user gives a path, confirm it with `git -C <path> rev-parse --show-toplevel` and use the returned root.

</step>

<step index=1>

### Step 1: Read the project

Read any existing workspace config files:

```text
Read(.agentic-toolkit/managed.json)
Read(.agentic-toolkit/local.json)
Read(.agentic-toolkit/worktree.json)
Read(.agentic-toolkit/workspace.json)
```

Run all file reads and commands from the selected repository root.

Check for coordination-repo signals (Claude config, additional sibling repos):

```text
Read(.claude/settings.json)
Bash(ls -la ../)
Read(package.json)
Read(Makefile)
Read(README.md)
Bash(git remote -v)
```

Use existing toolkit settings as the starting point. Infer proposals from the
repository and the user's request; do not dump secrets, credential-bearing remote
URLs, or unrelated sibling/personal paths into task artifacts or shared output.
Inspect only relevant sibling metadata with permission, not sibling contents by default.

</step>

<step index=2>

### Step 2: Build the proposal

Infer a complete proposal from project files and existing toolkit settings.

- Use the selected repository as the only target for this operation. Related
    sibling repositories are inspection context, not implicitly authorized targets.
- Identify exactly one active Git root, operation (`setup` or `generate`), and host
    (`claude-code`, `copilot-vscode`, or `codex-cli`); ask about ambiguous selection.
- Use the saved `worktree_location`; if missing, propose the CLI default `repo`
    and ask. Never invent a path template or a hidden host default. Show the
    candidate layout without creating it: `repo` is
    `<host-dir>/worktrees/<task-slug>` (`.claude`, `.github` or `.codex`), `home`
    is `~/.agentic-toolkit/workspaces/<repository-name>/<task-slug>`, `custom` is
    `<worktree_base>/<repository-name>/<task-slug>` with a base outside the
    target, and `workspace` is `<workspace_root>/worktrees/<repository-name>/<task-slug>`.
- Inspect available refs and remotes for a later explicitly requested worktree;
    do not assume `origin/main`, fetch, or switch branches. Ask about ambiguous refs.
- Infer useful bootstrap commands from scripts, package-manager files, Makefile,
    and README. Keep the existing `worktree.json` unless the user asks to change
    it; a change goes through the CLI flags `--worktree-command CMD` (repeatable),
    which store confirmed commands that `worktree.mjs` later runs in new worktrees.
- Identify useful local files by name only, including `.env`, `.env.local`,
    `.env.development.local`, and host-local settings. Do not read or copy secrets
    or save globs. A file the user confirms goes through `--worktree-copy PATH`
    (repeatable, relative path); `worktree.mjs` copies it only when missing.
    Each flag replaces only its own list.
- Keep personal values only in Git-ignored `.agentic-toolkit/local.json`.

For related repositories:

- Inspect and configure each explicitly selected Git root separately using the
    existing CLI; stop if the request requires coordinated automatic creation.
- A team workspace with own and read-only reference repositories is the
    `workspace` location; propose it through the CLI flags `--worktree-location
    workspace`, `--workspace-root PATH` and `--workspace-repo
    NAME=URL[#BRANCH][:own|reference]`, never by editing `workspace.json` yourself.
- There is no cross-repo primary/session-launch field or automatic loading of
    sibling skills, instruction files, Claude settings, or MCP configuration.
- Inspect the active target's applicable rules; central policy in another repo
    does not implicitly govern the selected target. Ask about actual dependencies.

The first response after project inspection must show the complete proposed
`.agentic-toolkit/local.json` as a fenced `json` block (private review only). Show
the complete no-write CLI preview (command in Step 4; ask for the toolkit
package file path if unknown) and all affected shared/generated files, without putting
personal settings in the shared record. For existing files, show exact diffs and
before/after fingerprints, including local preferences and `.gitignore`. End with
one short line:

```text
Tell me what to change, or approve this config.
```

When the user gives feedback, update and print the complete proposed JSON again.

</step>

<step index=3>

### Step 3: Validate the proposal

Validate the proposed config before asking for approval.

**For a selected repository, local.json looks like (illustrative values only):**

```json
{
    "host": "copilot-vscode",
    "worktree_location": "repo",
    "worktree_base": null
}
```

**For a separately selected related repository, local.json may instead be:**

```json
{
    "host": "claude-code",
    "worktree_location": "custom",
    "worktree_base": "/external/worktrees"
}
```

These are separate target operations, not a multi-repo configuration or a merge.
Shared `.agentic-toolkit/managed.json` is derived from actual CLI output, never a
handwritten proposal with personal paths. Its schema is `schema_version`,
`toolkit_version` and `files`, with `profile_id` and `output_sha256` for each managed destination.

**Config rules to follow:**

- Exactly one selected target Git root per CLI operation; do not add `repos`,
    `primary`, path/branch templates, `sourceRef`, `setupCommand`, or `copyGlobs` keys.
- `host` must identify an enabled profile. A `custom` `worktree_base` must
    resolve outside the target working tree; verify the complete candidate layout
    too. A `workspace_root` is absolute.
- CLI setup saves only the existing personal keys; there is no defaults/shared/
    local/per-repo merge or `$patch` deletion mechanism. Do not invent one.
- Shared hashes identify managed files, not personal configuration or approval.
- Existing-file diffs need exact approval; locally modified managed files stop
    for manual resolution. No automatic merging, silent restoration, or deletion.
- Obsolete unchanged managed files need their own explicit deletion approval.
- No `disabled` field is needed: not requesting a worktree leaves it uncreated.
    `--no-worktree` installs no worktree files and asks no worktree questions.

**Validate the generated config:**

```text
Bash(git remote -v)
```

For each explicitly selected target (separate operations):

- Check the directory exists: `Bash(ls -la <selected-repo>)`
- Check it's a git repo: `Bash(git -C <selected-repo> rev-parse --git-dir)`
- If a later worktree proposal uses a remote-tracking ref, verify the remote and commit locally; ask if unavailable. No network fetch is implied.

If a bootstrap command is proposed, state what it does in one sentence. Do not run
it; setup only stores it after confirmation. Verify `.agentic-toolkit/local.json` is untracked and
effectively ignored before saving preferences; show any exact `.gitignore` diff
for approval. Validate JSON and external paths before seeking write approval.

</step>

<step index=4>

### Step 4: Write the approved config

After approval of the concrete proposal and exact existing-file diffs, recheck
the target, branch, status, current bytes/fingerprints, ignore state, and selected
operation. Changed inputs invalidate approval: refresh the preview and ask again.

Use the existing external CLI; do not hand-edit management records or ask the
user to edit JSON by hand. Ask for the directory that holds the toolkit package
file if unknown; do not copy its engine into the target. Run `npx` from that
directory with the relative `./` file name, because `npx` treats an absolute
`.tgz` path as a command. An illustrative no-write preview is:

```text
cd /path/to/package-directory
npx --yes ./agentic-toolkit-<version>.tgz /selected/repo --operation setup --host copilot-vscode --worktree-location repo --non-interactive
```

The preview exits without writes unless authorized; approval-required exit status
is not successful setup. Review all proposed writes/deletions and conflicts. Apply
only the reviewed operation with `--authorize` plus the CLI's exact hash-bound
`--approve-change PATH=BEFORE:AFTER` and, when explicitly approved,
`--approve-delete PATH=SHA256` values, or its interactive exact-diff prompts.
Never reuse stale approvals or approve a local-edit conflict as an overwrite.

After the CLI saves preferences, verify effective Git ignore and untracked status:

```bash
git check-ignore -q -- .agentic-toolkit/local.json
git ls-files --error-unmatch -- .agentic-toolkit/local.json
```

The first must succeed; the second must fail because preferences are untracked.
Preserve unrelated `.gitignore` rules. If ignore/tracking checks or any write fails,
report actual partial state and stop; never claim completion or leak preferences.

</step>

<step index=5>

### Step 5: Confirm and summarize

Give a short summary:

- Files actually written or deleted, with authorized scope
- Selected repository and host, not an invented multi-repo count
- Worktree location and candidate layout (only in private review, not shared artifacts)
- Confirmed bootstrap commands, if any, explicitly not executed by setup
- Confirmed copy files, if any, explicitly not copied by setup
- Actual CLI, JSON, ignore, conflict, and reference validation results

Explain the next steps:

```text
The approved toolkit configuration is ready only if the CLI and validation passed.

You can:
1. Continue using the current working tree and its tasks/<task-slug>/ directory.
2. Separately request the optional setup-worktree skill with a task and starting ref.

Saving this configuration did not create worktrees, copy files, run setup commands,
switch branches, or start a session. If any capability requires new configuration
policy beyond the existing schema, stop and present that concrete decision.
```

If the user is on a team, identify the shared management/generated files that may
be included in a separately authorized selective commit. Never stage personal
`.agentic-toolkit/local.json`; configuration does not authorize staging or commit.

</step>

## Key concepts for this skill

### Template variables

The existing local preferences have no template-variable parser. Use the actual
selected worktree location and its layout from Step 2; do not store unresolved
templates.

### Repo precedence rules

The CLI reuses the saved `host` and worktree location unless explicitly supplied
values are selected. There is no shared/local `repos[]` merge, added repository entry,
or `$patch` removal. Each target and its exact diffs need separate authorization.

### Local-file transfer semantics

There is no additive `copyGlobs` merge. A proposal may name useful local files;
only files the user confirms are stored in `worktree.json`, and `worktree.mjs`
copies them into a new worktree only when missing there. Configuration itself
copies nothing; do not propose credentials without explicit privacy review.

### Primary repo

The selected active Git root is the target and task-storage root, not a default
launch target for sibling sessions. No automatic cross-repo instruction/settings
loading is provided; inspect applicable rules for each authorized target.

### Coordination repos

A coordination repo may contain task management and references to sibling code
repos. Inspect those relationships, but do not assume permission for sibling
changes or create a multi-repo configuration system. Ask for a decision if needed.

### Optional setup

No `disabled` field is introduced. Worktree creation is separately requested;
saved preferences alone do nothing. Stop rather than invent configuration policy
if the requested behavior cannot be expressed with the existing CLI/settings.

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
