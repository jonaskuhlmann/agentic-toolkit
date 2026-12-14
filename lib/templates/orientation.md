# Team Workspace Orientation

This is the team's Documentation Repo. It holds the skills, the team settings
and the task artifacts, but no product code. The code repositories are
separate clones in the same workspace. Paths below are relative to this
repository's root, which normally lies at `<workspace>/repos/<name>/`.

- Workspace map: `../../INDEX.md` lists the repositories, their roles and
  paths, and the rules for agents.
- Live state: `node .agentic-toolkit/bin/workspace.mjs status` prints the
  workspace root and every repository's path, branch and commit.
- Code repositories lie in `../<repository>/`, reference repositories in
  `../../refs/<repository>/`. Before working with one, read its own
  `CLAUDE.md`, `AGENTS.md` or README there, or in the task's worktree.
- Search only `repos/`, `refs/` and `worktrees/` under the workspace root,
  never parent folders or other workspaces. Another task's worktree in
  `../../worktrees/` is out of scope unless the user names it.
- Planning and acceptance run here and write to `tasks/<slug>/`.
  Implementation runs in `../../worktrees/<repository>/<slug>/`, opened with
  `node .agentic-toolkit/bin/task.mjs start <slug>`.

The agentic-toolkit installer created this file once, when this repository
became the team's Documentation Repo. It never updates or deletes it; edit it
freely.
