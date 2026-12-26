# Host Compatibility

The profiles below were checked against official documentation retrieved
read-only on 9 November 2026. This is format and destination evidence, not proof
that a host discovers, delegates, or executes generated content.

| Host | Skill destination and metadata | Role destination and metadata | In-repository worktrees | Runtime status |
| --- | --- | --- | --- | --- |
| Claude Code CLI | `.claude/skills/<name>/SKILL.md`; `name` and `description` frontmatter | `.claude/agents/<name>.md`; `name`, `description`, and `model` frontmatter | `.claude/worktrees/<slug>` | Untested |
| Copilot in VS Code | `.github/skills/<name>/SKILL.md`; `name` and `description` frontmatter | `.github/agents/<name>.agent.md`; custom-agent YAML frontmatter | `.github/worktrees/<slug>` | Untested |
| Codex CLI | `.agents/skills/<name>/SKILL.md`; `name` and `description` frontmatter | `.codex/agents/<name>.toml`; `name`, `description`, `developer_instructions` | `.codex/worktrees/<slug>` | Untested |

The worktree directory comes from `worktrees_dir` in each profile and is used
only for the `repo` worktree location; it is a toolkit convention, not a host
feature. Whether a host lists, indexes or ignores files in it is untested.

## Orientation File of a Documentation Repo

The installer writes one orientation file into a new Documentation Repo (see
the toolkit README, "Documentation Repo"). It is the file the setup host loads
automatically from the repository root without a setting. Verified on 23
November 2026 against the official documentation:

| Host | Orientation file | Basis | Runtime status |
| --- | --- | --- | --- |
| Claude Code CLI | `CLAUDE.md` | Headless Claude Code 2.1.328 sessions on 20 November 2026 loaded a code repository's own `CLAUDE.md` natively | Tested 23 November 2026 with 1.2.4 (see below) |
| Copilot in VS Code | `AGENTS.md` | VS Code docs: the Copilot harness reads `.github/copilot-instructions.md` or `AGENTS.md` at the repository root; the deprecated Local harness reads both by default | Untested in VS Code; generated `AGENTS.md` tested with Copilot CLI (see below) |
| Codex CLI | `AGENTS.md` | Codex docs: Codex reads `AGENTS.md` in the project root without configuration | Untested |

Sources, retrieved read-only on 23 November 2026:

- [VS Code custom instructions reference](https://code.visualstudio.com/docs/agents/reference/custom-instructions-reference),
  sections "Supported formats and locations" (Copilot harness: project
  instructions `.github/copilot-instructions.md` or `AGENTS.md`) and "Nested
  project instructions" (Copilot discovers `AGENTS.md` at the repository
  root). The settings `github.copilot.chat.codeGeneration.useInstructionFiles`
  and `chat.useAgentsMdFile` control only the Local harness; both default to
  `true` per the [AI settings reference](https://code.visualstudio.com/docs/agents/reference/ai-settings),
  section "Custom instructions settings". The page notes that the Local
  harness is deprecated and will be removed by February 2027
  ([agent harnesses](https://code.visualstudio.com/docs/agents/run/agent-harnesses)).
- [Codex AGENTS.md guide](https://developers.openai.com/codex/guides/agents-md):
  redirected to
  [the current guide](https://learn.chatgpt.com/docs/agent-configuration/agents-md),
  sections "How Codex discovers guidance" (per folder, `AGENTS.override.md`
  first, then `AGENTS.md`; at most one file per folder) and "Customize
  fallback filenames" (other names only through `project_doc_fallback_filenames`
  in `~/.codex/config.toml`).

Copilot in VS Code loads both candidate files without a setting, so the rule
"choose the file it loads without a setting" does not decide between them.
`AGENTS.md` is used because the Copilot harness, the Local harness, the
OpenAI Codex harness in VS Code and Codex CLI all read it. In the VS Code
Claude harness, only `CLAUDE.md` is read, so a Copilot workspace gets no
orientation there. When a Codex Documentation Repo has an
`AGENTS.override.md` in its root, Codex ignores the `AGENTS.md` there; the
installer does not check for that file.

Runtime evidence: no headless session was run for Copilot in VS Code or Codex
CLI. Codex CLI is not installed in the test environment. VS Code has no
headless chat command. The locally installed GitHub Copilot CLI 1.0.97, a
separate host, was asked without a model session (`copilot instruction list`)
which repository instruction sources it would load in scratch Git
repositories: it listed `AGENTS.md`, `.github/copilot-instructions.md` and
`CLAUDE.md` at the root, and both of the first two when both exist. This is
discovery evidence for Copilot CLI, not for Copilot in VS Code.

Runtime test with agentic-toolkit 1.2.4 on 23 November 2026, each in a fresh
Documentation Repo with two code repositories, a decoy repository in the
parent folder and no skill invoked:

- Claude Code 2.1.330 (`claude -p`, workspace `dr124-founder`): asked where
  the code repositories are and which one implements the CSV export, the
  session's first command was `cat ../../INDEX.md` from the generated
  `CLAUDE.md`, followed by `workspace.ts status`. It searched only
  `repos/product-a` and `repos/service-b` and answered with the correct
  paths. No access outside the workspace.
- GitHub Copilot CLI 1.0.97 (`copilot -p`, `--host copilot-vscode` workspace
  `dr124-copilot`): `copilot instruction list` showed the generated
  `AGENTS.md`. The session's first command was also `cat ../../INDEX.md`, and
  it named both code repository paths correctly. Its path verification
  blocked reads outside the Documentation Repo, so it did not search the code
  repositories; a rerun with `--add-dir <workspace root>` read `INDEX.md` and
  searched only the two code repositories before it stopped on an exhausted
  Copilot quota. No access outside the workspace. This is Copilot CLI, not
  Copilot in VS Code.
- Codex CLI: not installed; untested.

## Implementation Sessions: Documentation Repo with Attached Worktrees

In a workspace with a Documentation Repo, the code repositories carry no
toolkit files. An implementation session therefore starts in the Documentation
Repo on every host, where the skills live, and attaches the phase's code
worktrees (decision D15). The split into a "full" and a "fallback" model ended
with this change; there is one first prompt for all hosts. `task.ts start
<slug>` opens it per host:

| Host | What `task.ts start` runs | Attach argument basis | Runtime check (D14) |
| --- | --- | --- | --- |
| Claude Code CLI | `cd <Documentation Repo> && claude '<first prompt>' --add-dir <worktree>...` | `claude --help` of Claude Code 2.1.327 lists `--add-dir <directories...>` as "More directories Claude can access" | Pending manual verification |
| Copilot in VS Code | `cd <Documentation Repo> && code . --add <worktree>...`; the first prompt is printed for the chat | `code --help` lists `-a, --add <folder>` as "Add folder(s) to the last active window" | Pending manual verification |
| Codex CLI | `cd <Documentation Repo> && codex '<first prompt>' --add-dir <worktree>...` | Taken from the specification of this change; Codex CLI is not installed in the test environment, so the flag is not verified here | Pending manual verification |

Runtime check (D14), pending manual verification: in a scratch documentation
workspace, `task.ts start` opens each host in the Documentation Repo. The check
confirms that the agent can edit a file and run a command in the attached
worktree without a path prompt. Skill loading needs no check, because the
skills live in the Documentation Repo where the session starts. No result is
claimed here. If a host cannot attach a worktree, its launch keeps the
worktree paths in the first prompt (they are always in it), and this table
records the extra confirmation the user gives per edit.

Evidence available without a session (the `code` help output was read on
24 November 2026; the Claude Code evidence is the earlier review of
19 November 2026):

- The locally installed VS Code CLI answers `code --help` with
  `-a --add <folder>`. `--add` adds a folder to the last active window, so
  `code . --add <worktree>` may add the worktree to a window that is already
  open instead of the one just opened for the Documentation Repo. This is
  untested and is part of the manual check.
- Claude Code 2.1.327 (recorded earlier; `claude` is not on the path of the
  environment used for this change): `claude --help` lists
  `--add-dir <directories...>`; it takes several values, so the first prompt
  comes before the options.
- Claude Code CLI and Codex CLI were not started. Codex CLI is not installed
  here, so its `--add-dir` flag and its position before the prompt come from
  the change specification, not from local help output.

The agent staying inside the attached worktrees is a convention in the skill
text ("Documentation Repo Worktrees" in `implement-plan`, `implement-outline`,
`iterate-implementation`, `ci-commit`, `describe-pr` and the
`implementer-agent` role). No host enforces it. The code repository's own
`AGENTS.md` or `CLAUDE.md` does not load in this session; the skills tell the
agent to read it in each worktree before the first edit and to run the plan's
`Verification:` commands there.

## Operating Systems and Runtimes

| Environment | Status |
| --- | --- |
| Linux, Bun 1.3.3, Git | Tested by `bun test --timeout 60000` (automated) |
| Windows | Untested; home location uses the OS home directory (`%USERPROFILE%`), bootstrap commands run through the shell so `.cmd` shims such as `npm` resolve |
| macOS | Untested |
| Other Bun versions | Untested; `engines.bun` requires 1.3.3 or later |

## Shared Agent Instructions

All three profiles render the same host-neutral role body from
`toolkit/core/agents/`. Those bodies retain the original roles' specialized
responsibilities, workflow steps, constraints, and output formats while
replacing host-specific tool names and unsupported runtime assumptions.
Claude and Copilot keep the Markdown body after YAML metadata; Codex stores it
in a readable TOML multiline `developer_instructions` value. These visible
differences follow each host's file format and do not indicate different role
instructions.

Each core role declares a host-neutral model tier in its `model_tier` metadata.
A host profile either maps every tier to a host model value or has no map; a
role then inherits the session model. A role without a tier, today
`implementer-agent`, inherits it on every host.

| Tier | Roles | Claude Code `model` | Copilot in VS Code and Codex CLI |
| --- | --- | --- | --- |
| `fast` | codebase-locator, codebase-pattern-finder, web-search-researcher | `haiku` | No model setting; session model |
| `standard` | codebase-analyzer, implementation-reviewer, tester-agent | `sonnet` | No model setting; session model |
| none | implementer-agent | No model setting; session model | No model setting; session model |

Each core role also declares host-neutral tool groups in its `tool_access`
metadata (`read`, `search`, `shell`, `edit`, `web`, `todo`, `skill`). A host
profile either maps every group to host tool names in `tool_names` or has no
map; a role then gets the host's default tools. The Claude Code lists match the
roles' HumanLayer originals.

| Role | Tool groups | Claude Code `tools` | Copilot in VS Code and Codex CLI |
| --- | --- | --- | --- |
| codebase-analyzer | read, search, shell, skill | `Read, Grep, Glob, Bash, Skill` | No tools setting; host default |
| codebase-locator | search, shell, skill | `Grep, Glob, Bash, Skill` | No tools setting; host default |
| codebase-pattern-finder | search, read, shell, skill | `Grep, Glob, Read, Bash, Skill` | No tools setting; host default |
| implementation-reviewer | read, search, shell, skill | `Read, Grep, Glob, Bash, Skill` | No tools setting; host default |
| implementer-agent | read, edit, search, shell, todo, skill | `Read, Edit, Write, Grep, Glob, Bash, TodoWrite, Skill` | No tools setting; host default |
| tester-agent | read, search, shell, skill | `Read, Grep, Glob, Bash, Skill` | No tools setting; host default |
| web-search-researcher | web, todo, read, search, shell, skill | `WebSearch, WebFetch, TodoWrite, Read, Grep, Glob, Bash, Skill` | No tools setting; host default |

The `shell` group gives a read-only role a shell; the role instructions, not the
tool list, keep it from changing files.

Claude Code receives the aliases `haiku` and `sonnet`, not model identifiers.
The aliases follow the newest model version, so the generated files do not
become stale as model offerings change. The generator sets no effort setting.
The generated model is a default: an Agent tool call `model` parameter,
`CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, and `availableModels` allowlists can
override it. Format documentation does not prove that a host loads the roles or
selects a particular model at runtime.

The original roles' `tools:` lists (read/search-only analysis and review roles,
an edit set for the implementer, web tools for the researcher) are not emitted
on any host. Read-only intent is stated only in each role's Execution Mode prose,
so hosts apply their default tool sets. The user accepted this deviation (D1,
11 November 2026); its review history is in Git and the predecessor task.

Evidence is recorded in each machine-readable
[profile](../profiles/claude-code/profile.json), including exact source URLs,
sections, verification date, redirects where applicable, and access limits:

- [Claude Code skills](https://code.claude.com/docs/en/skills): “Choose where
  to save the skill” and “Write SKILL.md”.
- [Claude Code subagents](https://code.claude.com/docs/en/sub-agents): “Choose
  the subagent scope”, “Write subagent files”, frontmatter reference, and
  “Choose a model” (verified 23 November 2026).
- [VS Code Agent Skills](https://code.visualstudio.com/docs/agent-customization/agent-skills)
  and [custom agents](https://code.visualstudio.com/docs/agent-customization/custom-agents):
  workspace skill and agent paths and file metadata.
- [Codex skills](https://developers.openai.com/codex/skills/): redirected to
  [the current skills guide](https://learn.chatgpt.com/docs/build-skills),
  sections “Where Codex loads local skills” and “SKILL.md metadata”.
- [Codex subagents](https://developers.openai.com/codex/subagents/): redirected
  to [the current subagents guide](https://learn.chatgpt.com/docs/agent-configuration/subagents),
  sections “Define custom agents”, “Project-scoped agents”, and “Custom agent
  file format”.

The generator does not infer a shared host format. It renders role files using
the format named by each evidence-backed profile. Every profile remains
`runtime_tested: false`; no host shell, IDE, skill discovery, or role delegation
was exercised. `setup-worktree` is part of the default selection; `--no-worktree`
leaves it out.

All defaults include the approved `show-me` owner, copied byte-for-byte from
shared core with its `disable-model-invocation: true` setting. Inclusion is not
evidence of host enforcement of that setting or successful browser opening;
its inherited `Bash(open ...)` example remains untested on each host. The
default contains 29 skills and seven roles (96 files); with `--no-worktree` it
contains 28 skills (95 files). Claude Code alone adds `use-task` (30 skills, 97
files), because only it has a session id to link. `configure-workspaces` uses only the existing
local preferences and authorized external CLI maintenance route. Native
workflow behavior remains untested on all hosts.
