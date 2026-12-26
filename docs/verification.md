# Verification

Run every check from the `toolkit/` directory. They need Bun 1.3.3 or later and
Git, and the tests need no network: remotes in the tests are local bare repositories, and the
`bunx` run uses an isolated cache and an unreachable registry address.

```text
bun run test
```

`test/run-files.mjs` starts every test file in a process of its own, at most 8 at
a time (`TEST_JOBS`). A file that fails, crashes or ends before its tests have run
makes the run fail; its name and output are printed.

The typecheck runs `tsc` in strict mode over `bin`, `core/bin` and `lib`, in CI
on every pull request. Its dependencies are pinned in `typecheck/`, apart from the package, so
installing them needs the registry once.

```text
cd typecheck && bun install --frozen-lockfile && bun run check
```

The suites under `test/` cover:

- `generate.test.mjs`: generated skills and roles for all three hosts against
  `test/fixtures/baseline-manifest.json`, the SHA-256 of every file the former
  Python CLI generated at revision `9c865d9`. Only the `SKILL.md` of the skills
  in `EXPECTED_DEVIATIONS` may differ, and each listed one must differ; the two
  removed `describe-pr` walkthrough assets are named in `REMOVED_FILES`.
  Skills added after the baseline are named in `ADDED_SKILLS`; they must be
  registered in every profile, have no baseline files, and are added to the
  expected file set from `core/skills`. The baseline counts are 72 files for
  the default selection and 73 with `setup-worktree` (the CLI default); the
  expected counts add the files of the added skills, of the reference files in
  `ADDED_REFERENCES` and of the roles in `ADDED_ROLES`. The Claude Code roles in
  `EXPECTED_ROLE_DEVIATIONS` differ from the baseline only by their added
  `model` line; without it they match byte for byte. Every other file,
  including all references and the Copilot and Codex roles, stays
  byte-identical. The model tiers are checked as well: the tier vocabulary
  `fast` and `standard`, the tier each core role declares, rejection of
  unknown metadata keys and tiers, `model_tiers` only in the Claude Code
  profile, rejection of partial, extra-key, empty or non-string maps, and no
  `model` line for a role without a tier. Tool access likewise: the tool group
  vocabulary, rejection of unknown, duplicate or empty groups, `tool_names`
  only in the Claude Code profile, each role's Claude Code `tools` line equal to
  its HumanLayer original, and no `tools` line for Copilot and Codex. Renamed
  skills (`create-tdd` to `create-tech-design`, `iterate-tdd` to
  `iterate-tech-design`) are compared under their new paths. Also determinism and rejection of
  unknown hosts, unknown optional skills and output directories inside the
  target or toolkit.
- `test-flow-skills.test.mjs`: the BA test flow skills are registered as
  default skills in every host profile, their frontmatter `name` matches the
  folder, their reference links resolve and every reference file is linked,
  and the test plan template keeps the sections and case keys that later
  steps parse. Every test-management adapter declares each contract
  operation exactly once with an availability of `available`, `unavailable`
  or `unverified`, the config template is valid JSON with exactly the keys
  the contract documents, and the skill names the required transfer
  operations and the `Zephyr Sync` line format. The test run template keeps
  its frontmatter keys (including `retest_of`), sections, results table
  columns and `Bugs` item format, `run-acceptance` names the run operations
  and `create_and_link_bug`, the `Zephyr Sync` line format it parses, the
  evidence path, the `Bugs` statuses it writes and the retest fields, and its
  copies of the shared
  test-management references are byte-identical to those of
  `create-test-plan`.
- `managed-state.test.mjs` and `cli.test.mjs`: preview, operation
  authorization, hash-bound diff and deletion approval, local-edit conflicts,
  unsafe paths, malformed or symlinked records, ignore verification of
  `local.json`, readable output, and one-round toolkit updates. A managed file
  that is no longer shipped and already gone leaves the record; one that is
  still shipped and missing stops setup, also when this setup does not write it
  (team settings with a personal worktree location, `--no-worktree`).
- `preview.test.mjs`: unified-diff hunk order against recorded fixtures.
- `worktree-config.test.mjs` and `worktree-script.test.mjs`: the four worktree
  locations, bootstrap detection and confirmation, `--worktree-copy`,
  `--worktree-command`, `--no-worktree`, and the installed `worktree.ts`
  (branch reuse, path-exists stop, no overwrite, `--dry-run`, `--from`, task
  directory, `--list-stale`).
- `workspace-config.test.mjs` and `workspace-script.test.mjs`: team workspace
  setup, repository validation, clone and fast-forward sync, stops on dirty,
  other-branch or diverged clones, `refs.lock` and `status`. The workspace
  lock: `sync --lock` records every other repository and rewrites only on new
  commits, refuses commits not on `origin`; `sync --locked` clones a missing
  repository at the locked commit with its branch tracking `origin`,
  fast-forwards up to the lock and never past it, leaves a clone ahead of the
  lock unchanged (exit 1), reports a locked commit missing from `origin` and a
  branch mismatch, syncs repositories missing from the lock, ignores unlisted
  lock entries, stops without a valid lock, and `status` lists the lock file.
  The optional `account` per repository: validation of the login, a
  `workspace.json` without it keeping its bytes, merge, replace and role change
  keeping it, and a hand-added `account` surviving the next setup without a
  conflict.
- `target-state.test.mjs`: classification of the setup path (missing, empty
  folder, folder with files, inside a repository, installation from the
  Primary Repository, a subfolder or a Workspace Root with one or several
  candidates).
- `structure.test.mjs`: the structure step for both modes: folders, `git init -b main` in
  `repos/<name>/` or in the target, no repository at the Workspace Root, cancel
  without writes, mandatory Primary Repository name, non-empty folders kept
  unchanged, a repository target that proposes `single`, the clone of the
  Primary Repository and an unreachable Primary Repository URL (AC-01–AC-03,
  AC-06–AC-08, AC-15).
- `run-files.test.mjs`: the runner itself, with a red, a crashing, an early ending
  and a missing file.
- `e2e-flow.test.mjs`: the flow after stage 1: bootstrap detection in the
  cloned checkout, the remote default branch and `--primary-repo URL#BRANCH`,
  the first commit (only for repositories created in the run; one commit after
  which `worktree.ts` works), further repositories without toolkit files, a
  failing further repository with exit status 1, the URL-only repository loop
  with the `main` fallback, and the next steps (AC-04, AC-05, AC-09–AC-11,
  AC-15, AC-16).
- `join.test.mjs`: joining through the Primary Repository URL, cloning every
  listed repository and writing only personal settings and `INDEX.md`, the
  rename of a fresh clone to the single listed own repository, and the stops
  when that folder is taken or no own entry matches (AC-12).
- `rerun.test.mjs`: the rerun menu from the Primary Repository, a subfolder and
  the Workspace Root, the selection between several candidates, add and remove
  with `workspace.json` diffs (clones stay), sync, settings, a host switch with
  one summary confirmation (emptied folders removed, user files kept, a locally
  modified managed file stops it), exit, the reduced
  menu of a single-repository installation, flags that skip the menu, and the
  progress header (AC-13, AC-14). A rerun on an installation without `model`
  lines updates every unmodified Claude Code role to its mapped model, and a
  locally edited role stops it with a conflict.
- `compat.test.mjs`: targets set up by the 1.5.0 installer, extracted from the
  tag `v1.5.0` with `git archive` into a temporary directory, update without
  migration and keep `workspace.json` and `local.json`; every 1.5.0 flag is
  accepted. A deleted old `.mjs` script no longer stops the update, and setup
  names the lines that still call it without changing a file or the exit status.
  It needs the local tag `v1.5.0` and fails without it.
- `old-calls.test.mjs`: the notice for old calls in `CLAUDE.md`, `AGENTS.md`
  and the team's own skills and agents: file and line, `node` calls apart from
  plain mentions, no hit in files listed in `managed.json`, and no write.
- `ui.test.mjs`: the prompt layer on a virtual terminal (arrow keys, shortcut
  keys, multi-select with Space, text input, Ctrl+C restoring raw mode and the
  cursor, `NO_COLOR`), boxes clamped to the terminal width without losing
  characters, spinner cancellation and terminated child processes, the plain
  fallback without a TTY, and pseudo-terminal tests of the CLI (AC-19, AC-20 in
  part).
- `package.test.mjs`: package identity (`private`, `Apache-2.0`, Bun `>=1.3.3`,
  the `test` script, no dependencies and the entry `bin/agentic-toolkit.ts`).
- `factory-parts.test.mjs` and `factory-session.test.mjs`: `runSession`, the
  only place that starts Claude without a person present. Arguments and the
  environment allow list, ports per slot, a missing or broken deny list stops
  the start, turns and denials from the output, quota results and waiting that
  does not count against the time limit, and the end of all processes of a
  session, detached ones included (Linux only), also when the calling process
  gets SIGINT, SIGTERM or SIGHUP, exits or breaks, and the removal of the
  Docker Compose project of a session, played with a stand-in for docker. SIGKILL of the caller is not
  covered: Claude then runs on without a time limit. A stand-in plays the output of
  Claude Code; no network, no quota.
- `session-hook.test.mjs`: the installed `task.ts hook` as a process with the
  hook input on stdin. Name and entry for a slug, a unique number and a path;
  IDE blocks before or behind the call; an ambiguous number or a closed task
  asks and writes nothing; two steps, the same step again, another task and
  another session; `/create-task #47`, projects and a project and task of the
  same name; a question that only mentions a skill; a broken line, an
  unreadable file and invalid input with exit 0; calls from a subfolder, from
  `repos/<name>/` and from a linked worktree; the `.gitignore` rule in new and
  existing installations and a second setup run without changes. `PreToolUse`
  for the `Skill` tool: a pending entry whose name the next prompt sets, one
  entry for both events, subagent calls ignored; a typed `/use-task 47` and the
  following `task.ts use` writing once; `use --step --session`; `use` without a
  session id, with an ambiguous number or an unknown slug ending with exit 2.
- `task-list.test.mjs`: the installed `task.ts list` as a process with a stand-in
  for `claude agents --json` on the PATH (no real claude). The three groups with
  `done` and `cancelled` left out, `busy` as running and `waiting` or `idle` as
  waiting for you, the next action per step, a session counted only for the task
  of its last entry, sessions without a task and of other folders, a project
  group, garbage in the output, a failing, missing, non-JSON or timed-out
  `claude` ("Sessions unknown", tasks still listed), the missing-hook note and
  its absence for other hosts, a broken `status.json`, arguments rejected, and
  the workspace byte for byte the same after the call. Pull requests with a
  complete stand-in for `gh` (no network, no real `gh`, no token): merged, open,
  draft, closed and no PR, the exact `gh pr list` arguments, the token of the
  repository's account in `GH_TOKEN` and no `gh auth switch`, one token fetch per
  account and call, no `GH_TOKEN` and no token fetch without an account, an
  account that is not logged in, a failing or timed-out `gh` ("PR unknown", the
  list complete), repositories outside `github.com` and a repository missing
  from `workspace.json`, done tasks not asked, and no token in any output.
- `script-size.test.mjs`: no script in `bin/`, `lib/` or `core/bin/` has more
  than 500 lines, without exceptions.
- `bunx-setup.test.mjs`: `bunx agentic-toolkit@file:<folder>` setup in a fresh
  Git repository writes `managed.json` with `toolkit_version`; from a missing
  path in workspace mode with flags only, it previews stage 1 without writes,
  then creates the Workspace Root, the Primary Repository with its first commit
  and `INDEX.md`, with plain output and no ANSI codes (AC-22).

Release 1.3.0 changes behavior that earlier checks pinned: the default primary
role, the setup transcript wording, the `--workspace-repo` default role, the
`task.ts start` session location and the join role question. The tests
assert the new behavior; the breaking changes are listed in the README under
Release Notes.

Markdown changes are checked with the repository's markdownlint diagnostics, and
`git diff --check` must be clean.

The pseudo-terminal smoke test runs the CLI through util-linux
`script -qec` and drives it with key sequences: arrow-key host selection under
`NO_COLOR` (no color codes), `Ctrl+C` before approval (no writes, cursor
restored), and `Ctrl+C` while a spinner runs: during the default-branch query
and during the workspace sync, with a `git` wrapper on `PATH` that hangs, the
CLI exits with status 2, names what is done, and the hanging process is
terminated. The sync test also sees a repository line before the sync ends. It runs on Linux only and is skipped with a visible reason when
util-linux `script` is missing. It checks behavior, not the look in a real
terminal emulator. Interactive flows beyond it are covered by the virtual
terminal and by piped plain-text runs. Still manual: a full interactive run
with `bunx` against a missing path in a real terminal, and a join run on
a second folder.

`test/live/session.mjs` runs `runSession` with a real Claude Code and a real
deny list in a throwaway folder. It uses quota and a login, so it is started by
hand and never in CI. Its head comment lists the options. It shows that the
denials take effect, that a push to the own branch arrives while a push to
`main` and a forced push are denied, that normal work still succeeds, and that
the time limit and an interrupted caller leave no process behind. The pushes go
to a local bare repository.

These checks establish file formats, local CLI behavior and the delivery path on
Linux. They do not prove native host discovery, role delegation or runtime
execution, and Windows and macOS are untested. See
[host compatibility](host-compatibility.md) for per-host evidence and limits.
