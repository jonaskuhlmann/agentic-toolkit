# Copilot in VS Code Profile

This profile generates 29 default workflows, including user-invoked `show-me`,
local `configure-workspaces` and `setup-worktree`, and seven custom-agent role
files (96 files); `--no-worktree` leaves out `setup-worktree` (95 files).
Configuration alone creates no worktree; existing local preferences and CLI
permission/privacy gates remain in force.

The official VS Code Agent Skills documentation identifies workspace skills at
`.github/skills/`, with each skill in a named directory containing `SKILL.md`.
It also describes the `name` and `description` frontmatter fields and local
support files linked relative to the skill. The custom-agent documentation
identifies `.github/agents/<name>.agent.md` and YAML frontmatter as the workspace
role format.

Evidence URLs, sections, date, and access limits are machine-readable in
`profile.json`. Documentation establishes file-format support only. No host
runtime discovery, delegation, or execution test has been performed. See
[Hosts and Limits](../../README.md#hosts-and-limits).

Original role `tools:` restrictions are not emitted (accepted deviation D1); see
[Hosts and Limits](../../README.md#hosts-and-limits).
