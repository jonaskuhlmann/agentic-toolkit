# Codex CLI Profile

Skills generate beneath `.agents/skills/<name>/`; custom-agent roles generate
as TOML files beneath `.codex/agents/<name>.toml`. Skill `SKILL.md` files
include `name` and `description` metadata. Each role file contains the
documented `name`, `description`, and `developer_instructions` fields. Evidence
URLs, redirected documentation destinations, sections, date, and limits are in
`profile.json`.

The default includes 27 skills, including user-invoked `show-me`, local
`configure-workspaces` and `setup-worktree`, and seven roles (87 files);
`--no-worktree` leaves out `setup-worktree` (86 files). Configuration alone
creates no worktree; the existing local preferences and CLI permission/privacy
gates remain in force.

The generated files match documented formats only. Codex CLI discovery,
subagent delegation, and runtime execution have not been tested. See
[Hosts and Limits](../../README.md#hosts-and-limits).

Original role `tools:` restrictions are not emitted (accepted deviation D1); see
[Hosts and Limits](../../README.md#hosts-and-limits).
