---
name: describe-pr
description: Only use when the user explicitly invokes this skill by name.
---

# Describe a Pull Request

Draft a local description, or create/update a pull request only with separate explicit publication authorization, for the current task with a concise description that helps a reviewer understand why the change exists and the shape of the implementation.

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

## Workflow

1. Read the description template:

   [read references/pr_description_template.md](references/pr_description_template.md)

2. Identify the authorized operation and, when authorized, identify or create the pull request:
   - For an authorized remote operation, if `gh` is missing or signed out, stop that operation and tell the user. Do not work around it. Local drafting does not require `gh` or an existing PR.
   - Only for authorized remote inspection, check the current branch for a PR with `gh pr view --json url,number,title,state,baseRefName,headRefName 2>/dev/null`.
   - If no PR exists, inspect `git status --short --branch` and the commits on the current branch.
   - Commit task-related changes only with separate selective commit permission; push with an upstream and create a PR only with separate permission for those operations and the authorized remote. Follow the repository's git safety protocol. Otherwise retain a local draft without inventing PR metadata.
   - Ask the user to select a PR only when the current branch has no relevant work and there is no safe current-branch PR to create.

3. Gather only the context needed to explain the change:
   - Read the ticket and any relevant task artifacts.
   - Read the complete PR diff and enough surrounding code to understand behavior and ownership.
   - When remote inspection is authorized and available, use `gh pr view` to collect PR metadata and changed files. For a local draft, use the confirmed local comparison base and actual diff instead.
   - Read `references/show-me.md` for the visual-outline conventions used in the PR body.

4. Write the PR description using the template:
   - Keep **Why the change** to exactly one sentence.
   - Keep **Special things to note** to 1-3 bullets. Prioritize reviewer warnings, migrations, compatibility constraints, deliberate omissions, or surprising decisions. Write `- None.` when there are no special considerations.
   - Make **Change outline** a compact, `/show-me`-inspired structural view rather than prose or a file-by-file changelog.
   - Include only the views that help explain this PR:
     - SQL table and endpoint contract changes, plus pseudocode for business logic.
     - A shallow file tree showing changed responsibilities.
     - React component tree changes, including important hooks, state, and package boundaries.
     - Call-tree, call-stack, control-flow, or data-flow changes.
   - Prefer `diff` blocks when showing changes to an existing shape. Show the complete target shape when most of it is new or diff notation would obscure ownership or order.
   - Keep each view focused on the calls, files, fields, components, and boundaries a reviewer needs. Omit categories that did not change.
   - Do not add walkthrough artifacts, exhaustive implementation narratives, verification checklists, changelog text, or plan-deviation sections.

5. Record session context honestly:
   - Suggest `<task-slug>: describe-pr` for manual naming. Claim automatic rename only after verified host capability and observed success.
   - Include a session link only if supplied and verified for this task and authorized for the output audience; otherwise omit it. No HumanLayer environment value, commit stamper, badge, or hidden trailer is available or fabricated.
   - Keep optional session context out of the description prose; it does not authorize remote publication.

6. Save locally and publish only when authorized:
   - In a Documentation Repo, write one description per bound repository, named `pr-description-<repository>.md`, and read each diff with `git -C <worktree>`. Otherwise use `tasks/{task-slug}/pr-description.md` when the task directory exists; otherwise confirm the local task identity and use `tasks/<task-slug>/pr-description.md` (use a verified `pr-{number}` slug only if a PR actually exists).
   - Only with explicit PR-update authorization, update the PR with `gh pr edit {number} --body-file {output-path}`; otherwise retain the local draft.
   - Confirm any attempted remote update actually succeeded; report local-draft, unavailable, failed, or verified remote status accurately.

7. Report completion:
   - Read key task artifacts briefly to capture their actual local paths.
   - Read `references/describe_pr_final_answer.md`.
   - Respond using that final answer template with a verified PR URL only if one exists, the local saved-description link, actual remote status, and concise list of changed files.
   - When a verified PR exists and remote inspection is authorized, send this report as a message, then keep working in the same turn: step 8 runs after the report. Otherwise end here.

8. Watch CI until it passes (only for a verified PR with authorized remote inspection; in a Documentation Repo, for each bound repository's PR, with `git -C <worktree>`):
   - Wait 5 minutes so checks can start, with the host's wait capability (in a shell: `sleep 300` with a command timeout above 5 minutes).
   - Check for merge conflicts with `gh pr view {number} --json mergeable,mergeStateStatus`. If `mergeable` is `UNKNOWN`, wait 30 seconds and ask again.
   - When `mergeable` is `CONFLICTING`:
     - Do not merge, rebase, or edit any files to resolve the conflicts.
     - Fetch the base branch from the base repo's remote (`git fetch {remote} {baseRefName}`) and list the conflicting files with `git merge-tree --write-tree --name-only HEAD {remote}/{baseRefName}`.
     - For each conflicting file, compare both sides (`git log --oneline HEAD...{remote}/{baseRefName} -- {file}` and the diffs) to learn what each side changed.
     - Offer the user a merge plan: which base commits conflict, how to resolve each file (keep ours, keep theirs, or combine, and why), and the checks to run after merging.
     - Stop and wait for the user to approve the plan. Do not watch CI while the PR has conflicts, since many checks will not run until they are fixed.
   - Check status with `gh pr checks {number}`. If it reports no checks yet, wait another 2 minutes and check again, at most 3 times. If there are still no checks, tell the user and stop.
   - While checks are pending, watch them with `gh pr checks {number} --watch --fail-fast` (command timeout 10 minutes). If the command times out, run it again.
   - When a check fails:
     - Read the failed run's logs with `gh run view {run-id} --log-failed` and find the cause.
     - If the failure comes from this PR's changes, fix it within the approved scope and run the matching local check. Commit and push the fix only with separate explicit permission for each, then go back to watching; without that permission, report the local fix and stop.
     - If the failure is flaky or unrelated to this PR, rerun it once with `gh run rerun {run-id} --failed` only with explicit permission to rerun; otherwise tell the user. If the rerun fails again, stop and tell the user what failed and why.
     - Stop and ask the user after 3 fix attempts on the same check.
   - When all checks pass, send a short final message that says so, with the PR URL.

Always read and follow `references/pr_description_template.md`. Do not expand the PR body beyond that template.

Write as one human talking to another: avoid jargon and slang, and use simple, coherent, concise language.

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
