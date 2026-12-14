---
name: ci-commit
description: Only use when the user explicitly invokes this skill by name.
---

# Commit Changes

You are tasked with creating git commits only for the changes and scope explicitly authorized by the user. Skill availability alone is not commit permission.

## Documentation Repo Worktrees

Applies when `node .agentic-toolkit/bin/workspace.mjs status` lists this
checkout as `documentation`. Otherwise this section does not apply and the
skill works as described elsewhere.

The session stays in the Documentation Repo; the code worktrees are attached to
it, never opened as the session folder. This boundary is a convention in this
text, not a limit the host enforces. Follow it exactly:

```text
repositories    = the current phase's Repositories: line
worktree(repo)  = <workspace root>/worktrees/<repo>/<task-slug>
                  workspace root from workspace.mjs status, repo and branch from
                  task.mjs status <task-slug>; the first prompt of task.mjs start
                  names the same paths. Never guess a path.
before 1st edit   read AGENTS.md / CLAUDE.md in worktree(repo); no host loads them here
paths             absolute, or relative to worktree(repo); never to the session folder
edit, build, test only inside worktree(repo) (cd into it for commands)
git               always git -C worktree(repo) ...; never a bare git status
Documentation Repo change only tasks/<task-slug>/
commit code       per repository: git -C worktree(repo) ...; never tasks/
task artifacts    one separate commit of tasks/<task-slug>/ in the Documentation Repo
                  on its listed branch, after its own confirmation; no push
PR description    one per bound repository, stored in tasks/<task-slug>/
```

Commit and push permission stay separate and explicit, as stated elsewhere in
this skill.

## Process

1. **Think about what changed:**
   - Review the conversation history and understand what was accomplished
   - Run `git status` to see current changes. In a Documentation Repo, run it per repository with `git -C <worktree>` for each bound code repository, and separately in the Documentation Repo for `tasks/<task-slug>/`
   - Run `git diff` and `git diff --cached` to understand unstaged and staged modifications; preserve unrelated/user-owned changes
   - Consider whether changes should be one commit or multiple logical commits

2. **Plan your commit(s):**
   - Identify which files belong together
   - Draft clear, descriptive commit messages
   - Use imperative mood in commit messages
   - Focus on why the changes were made, not just what

3. **Execute upon confirmation:**
   - Use `git add` with specific files (never use `-A` or `.`)
   - Task artifacts under `tasks/<task-slug>/` are ordinary implementation-branch files; include only explicitly authorized paths, not a separate task repository.
   - In a Documentation Repo, code changes are committed per bound repository in its worktree, and never include `tasks/`. The task artifacts get one separate commit of `tasks/<task-slug>/` in the Documentation Repo, after its own confirmation. Do not push.
   - Never commit dummy files, test scripts, or other files which you created or which appear to have been created but which were not part of your changes or directly caused by them (e.g. generated code)
   - Create commits with your planned messages until all of the approved changes are committed with `git commit -m`; review the exact staged diff before each commit. Stop on unexpected staging, hook, identity, or signing failures; do not bypass protections.

## Remember

- You have the full context of what was done in this session
- Group related changes together
- Keep commits focused and atomic when possible
- The user trusts your judgment - they asked you to commit
- **IMPORTANT**: Proceed without redundant confirmation only within explicit commit scope; stop and ask when scope or permission is missing or changed. Push, PR, and merge each require separate explicit authorization.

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
