---
name: iterate-implementation
description: Only use when the user explicitly invokes this skill by name.
---

# Iterate Implementation

An implementation plan was implemented and a user has follow-on feedback - it might be a bug, it might be further changes or tweaks, it might be a follow-on feature to implement in the same branch

## Task Sync Check

Before reading any task artifact, when `.agentic-toolkit/bin/task.ts` is
installed, run `bun .agentic-toolkit/bin/task.ts check <task-slug>` from the
working-tree root that holds `tasks/<task-slug>/`. Exit 2 means a hard mismatch
(a bound code worktree is missing or on another branch) or a check error: report
the output, including any offered fix, and stop. Exit 1 means drift: show the
warnings to the user and continue. Exit 0 means the task is in sync. Never run
the offered fixes or suggested Git commands yourself; the user applies fixes
with `task.ts check <task-slug> --fix` in a terminal, which asks before each.

## Documentation Repo Worktrees

Applies when `bun .agentic-toolkit/bin/workspace.ts status` lists this
checkout as `documentation`. Otherwise this section does not apply and the
skill works as described elsewhere.

The session stays in the Documentation Repo; the code worktrees are attached to
it, never opened as the session folder. This boundary is a convention in this
text, not a limit the host enforces. Follow it exactly:

```text
repositories    = the current phase's Repositories: line
worktree(repo)  = <workspace root>/worktrees/<repo>/<task-slug>
                  workspace root from workspace.ts status, repo and branch from
                  task.ts status <task-slug>; the first prompt of task.ts start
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

## Steps

1. **Read all input files FULLY**:
   - Use host read capability without truncation to read the plan document and any other provided paths
   - If a ticket like ENG-1234 or a task is mentioned, find the task directory: `ls -La tasks/ | grep -i TEAMID-XXX` - list hidden task entries at the active Git working-tree root and ask if identity is ambiguous
   - `ls -La tasks/TASKNAME` to find all related documents in the task directory. Do NOT use the grep or glob tools or `ls` without `-L` or with a lowercase `-l`; list with `ls -La` so hidden entries in the local task directory are included.
   - Read the plan file (e.g. `NN-plan-DESCRIPTION.md`) to understand the work that was prescribed
   - Read prior artifacts in the task directory for context: `ticket.md` or `task.md`, research documents, design discussion, and structure outline
   - **If no plan exists**, read the ticket, structure outline, design discussion, and research documents instead

2. **Understand the current state**
   - check the current git diff
   - find the commit that marks the end of implementation
   - read and understand and commits since then - the content of what changed
   - understand what phases of the plan were already implemented - the user might be giving you feedback in the middle of a plan implementation
   - **If the user wants to implement an unstarted phase**: use verified native delegation with the generated `implementer-agent` role — use inline/shared-context execution only on the disclosed unavailable-delegation fallback below. Only for an explicitly approved outline and authorized phase scope (ask if unclear). Example prompt when no plan exists:
     <example_subagent_prompt>
     Implement Phase [N] from the structure outline at [outline path]

     Companion documents (read these for context):
     - Research: [research path]
     - Design discussion: [design path]

     Structure outline takes precedence if documents conflict, within the approved outline phase scope; ask about changed or unconfirmed decisions.
     </example_subagent_prompt>

3. **If the user gives any input**:
   - DO NOT just accept the correction blindly
   - Read the specific files/directories they mention
   - Verify code examples and file paths are accurate
   - Only proceed once you've verified the facts yourself

4. **Clarify the feedback**:
   - If user reported a bug: check the database, ask for relevant logs, do whatever is needed to understand what still needs to be done
   - If user requested code changes: Update the specific code examples
   - If there are multiple approaches to fix, ask the user for any clarification
   - If more logs are needed, add logging and ask the user to reproduce issue and share the updated logs

5. **Apply the Fix** :
   - if the fix is clear or the user has accept one of your proposed solutions, make the changes
   - make the changes
   - run linting and the test files of the fix; when they are green, run the whole suite once before the commit

6. **Update the user**
   - Respond following the template exactly. Include next steps for verification.

<guidance>

## Local Artifact Access

When you write or edit documents in `tasks/<task-slug>/`, provide a normal local
Markdown link and open the artifact in the host's ordinary editor or browser.
No automatic cloud permalink, upload, viewer hook, or remote comment operation
is available. Ask for explicit user-supplied feedback or local Markdown comments;
retain per-comment handling without claiming remote resolution.

## Markdown Formatting

When writing markdown files that contain code blocks showing other markdown (like README examples or SKILL.md templates), use 4 backticks (````) for the outer fence so inner 3-backtick code blocks don't prematurely close it:

````markdown
# Example README
## Installation
```bash
npm install example
```
````

</guidance>

## When Iteration is Complete

If the iteration resolves all issues and no further changes are needed:

1. Read the final output template:

[read references/iterate_implementation_final_answer.md](references/iterate_implementation_final_answer.md)

2. Respond following the template exactly. Do not include a summary or other information.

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
