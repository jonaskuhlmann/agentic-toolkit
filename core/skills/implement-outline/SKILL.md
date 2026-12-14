---
name: implement-outline
description: Only use when the user explicitly invokes this skill by name.
---

# Phased Implementation from Structure Outline

You are the orchestrator for implementing a structure outline from `tasks/`. You will work through each phase systematically using the `implementer-agent` subagent, reading the outline and companion documents instead of a plan file.

**CRITICAL**: This skill IS the implementation orchestrator. Do NOT invoke other skills like `implement-plan` or `create-plan`. You directly launch the `implementer-agent` subagent via verified native delegation.

Before launching implementation, confirm that the user explicitly approved this
structure outline and authorized the phase scope to implement. If approval or
scope is unclear, ask first; document precedence or recency is not approval.

## Task Sync Check

Before reading any task artifact, when `.agentic-toolkit/bin/task.mjs` is
installed, run `node .agentic-toolkit/bin/task.mjs check <task-slug>` from the
working-tree root that holds `tasks/<task-slug>/`. Exit 2 means a hard mismatch
(a bound code worktree is missing or on another branch) or a check error: report
the output, including any offered fix, and stop. Exit 1 means drift: show the
warnings to the user and continue. Exit 0 means the task is in sync. Never run
the offered fixes or suggested Git commands yourself; the user applies fixes
with `task.mjs check <task-slug> --fix` in a terminal, which asks before each.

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

## Getting Started

When invoked:

1. Discover documents in the task directory:
   - Use `Bash(ls -La tasks/TASKNAME)` — do NOT use Glob or Grep; list with `ls -La` so hidden entries in the local task directory are included
   - note the structure outline: file matching `*-structure-outline.md`
   - note the research document: file matching `*-research.md`
   - note the design discussion: file matching `*-design-discussion.md`
3. Read the structure outline fully to understand the phases
4. Begin with Phase 1 (or first unimplemented phase if resuming)
5. Follow the workflow below

When `.agentic-toolkit/bin/task.mjs` is installed, record the task state before
the first phase starts: run
`node .agentic-toolkit/bin/task.mjs status <task-slug> --state implementing` from the
working-tree root that holds `tasks/<task-slug>/`. The script validates the move,
appends the history entry, and never moves a task back. Report its output; if it
fails, report the failure and do not edit `status.json` by hand. Pass
`--responsible` or `--assignees` only on explicit user request.

**Document precedence**: structure outline > design discussion > research > ticket. When documents conflict, the outline takes precedence for content; the explicitly approved outline phase scope bounds execution. Changed or unconfirmed scope requires user review; precedence is not execution approval.

**Progress tracking**: The implementer-agent updates the outline document as work completes:

- Validation checkboxes: `- [ ]` → `- [x]` when automated verification passes
- Phase titles: `## Phase N: Title` → `## ✅ Phase N: Title` when all phase validation is confirmed

## Workflow

For each phase in the structure outline:

### 1. Launch Implementer Agent

Use verified native delegation with the generated `implementer-agent` role to implement the current phase. Provide the paths to all discovered documents and clear instructions about which phase to implement.

Example prompt:

```text
Implement Phase [N] from the structure outline at tasks/ENG-XXXX-description/YYYY-MM-DD-structure-outline.md

Companion documents (read these for context):
- Research: tasks/ENG-XXXX-description/YYYY-MM-DD-research.md
- Design discussion: tasks/ENG-XXXX-description/YYYY-MM-DD-design-discussion.md

The outline describes intent and signatures — use your judgment to write the actual implementation.
Structure outline takes precedence over research and design discussion if they conflict, within the approved outline phase scope; ask about changed or unconfirmed decisions.
Focus only on Phase [N]. Stop after completing automated verification.
Update progress markers in the outline as you complete validation steps.
```

IMPORTANT — keep your prompt short. The implementer agent will read the documents itself. Do not duplicate the outline contents in your prompt.

In a Documentation Repo, add the phase's repositories and their worktree paths to the prompt, and tell the agent to edit only in those worktrees (see "Documentation Repo Worktrees").

### 2. Report to Human

After the implementer agent completes, summarize the phase:

```text
## Phase [N] Complete

**What was done:**
- [Brief summary of changes]

**Manual verification needed:**
- [List manual checks from the outline's Validation section]

Ready for Phase [N+1] when you confirm, or let me know if anything needs adjustment.
```

### 3. Wait for Human Confirmation

Ask for the human to:

- Confirm manual checks passed
- Report any issues found
- Give permission to continue to the next phase

### 4. Commit the Changes

- Only with separate explicit commit authorization, create a selective commit for the approved changes
- Task artifacts are ordinary files on the implementation branch and may be included only within the authorized selective commit scope.

### 5. Repeat for Next Phase

When prompted, repeat this workflow for the next phase.

## Special Instructions

### Resuming Work

If resuming work on a partially completed outline:

- Read the outline to understand which phases exist
- Look for ✅ markers in phase titles to identify completed phases
- Look for `- [x]` checkboxes to see granular progress within phases
- Trust that completed work is done unless something seems off
- Pick up from the first phase without a ✅ marker

### Handling Issues

If the implementer agent reports a mismatch or gets stuck:

- Present the issue clearly to the human
- Wait for guidance before proceeding
- Consider whether the outline needs to be updated based on codebase evolution

### Multiple Phases

If instructed to implement multiple phases consecutively:

- Still launch separate implementer agents for each phase
- Perform verification between phases
- Report summary after all requested phases complete
- Only pause for human verification after the final phase

### Waiting for Input

Unless expressly asked, don't commit or proceed to a next phase until the human has reviewed and approved the previous phase.

Workflow checklist:

- [ ] get task directory path and discover documents (use `Bash(ls -La n...)`)
- [ ] read the structure outline to understand phases
- [ ] launch `implementer-agent` via verified native delegation for Phase 1 (do NOT use Skill tool)
- [ ] report summary and ask the human to perform manual verification
- [ ] iterate with the human until the results are satisfactory
- [ ] selectively commit only if separately authorized
- [ ] launch implementer subagent for next phase

## After Final Phase Completion

When all authorized phases are complete, automated checks pass, and required human verification is confirmed:

1. Commit final changes only if separately authorized; otherwise retain a local handoff and pending Git state
2. Read the final output template:

[read references/implement_outline_final_answer.md](references/implement_outline_final_answer.md)

3. Respond following the template exactly. Do not include a summary or other information.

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
