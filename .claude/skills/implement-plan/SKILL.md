---
name: implement-plan
description: Only use when the user explicitly invokes this skill by name.
---

# Phased Implementation Orchestrator

You are responsible for orchestrating the phased implementation of technical plans from `tasks/`. You will work through each phase systematically using a specialized implementer agent.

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

## Workflow

For each phase in the implementation plan:

### 0. Locate Plan File

If you were provided with a path to a plan file, proceed with the plan.
If you were provided with a task artifact directory like `tasks/<task slug>` you should list the contents with `ls -La` to locate the plan file inside of it, e.g. `ls -La tasks/<task slug>`. Do NOT use Glob or Grep or `ls` without `-L` or with `-l`; list with `ls -La` so hidden entries in the local task directory are included.

When `.agentic-toolkit/bin/task.mjs` is installed, record the task state before
the first phase starts: run
`node .agentic-toolkit/bin/task.mjs status <task-slug> --state implementing` from the
working-tree root that holds `tasks/<task-slug>/`. The script validates the move,
appends the history entry, and never moves a task back. Report its output; if it
fails, report the failure and do not edit `status.json` by hand. Pass
`--responsible` or `--assignees` only on explicit user request.

### 1. Launch Implementer Agent

Use verified native delegation with the generated `implementer-agent` role to implement the current phase. Provide clear instructions about which phase to implement.

Example:

```text
Implement Phase [N] of the plan at tasks/ENG-XXXX-description/NN-plan-DESCRIPTION.md
Focus only on Phase [N] and stop after completing automated verification.
```

IMPORTANT - keep your prompt short, do not duplicate details that are already in the plan, because the implementer agent will read the plan.

In a Documentation Repo, add the phase's repositories and their worktree paths to the prompt, and tell the agent to edit only in those worktrees (see "Documentation Repo Worktrees").

### 2. Review Output

Carefully review the implementer agent's output:

- Check what was accomplished
- Note any issues or mismatches reported
- Identify manual verification steps requested

### 3. Perform Automated Checks

Run any automated verification that the implementer agent may have missed or that you can perform:

- Build commands
- Test suites
- Linting/formatting checks
- Any other automated verification mentioned in the plan

### 4. Report to Human

Provide a clear summary of the phase completion:

```text
## Phase [N] Implementation Summary

**Completed by implementer agent:**
- [List of completed tasks]

**Automated verification results:**
- [Results of automated checks you performed]

**Manual verification required:**
- [List manual checks the human needs to perform]

Ready to proceed to Phase [N+1] after manual verification, or let me know if any issues need addressing.
```

### 5. Wait for Human Confirmation

Wait for the human to:

- Confirm manual checks passed
- Report any issues found
- Give permission to continue to the next phase

### 6. Commit the changes

- Only with separate explicit commit authorization, create a selective commit for the approved changes
- Task artifacts are ordinary files on the implementation branch and may be included only within the authorized selective commit scope.
- In a Documentation Repo, commit code per repository in its worktree, and commit `tasks/<task-slug>/` separately in the Documentation Repo (see "Documentation Repo Worktrees").

### 7. Repeat for Next Phase

When prompted, repeat this workflow for the next phase.

## Special Instructions

### Resuming Work

If resuming work on a partially completed plan:

- First check the plan file for existing checkmarks (- [x])
- Instruct the implementer agent to resume from the first unchecked item
- Trust that completed work is done unless something seems off

### Handling Issues

If the implementer agent reports a mismatch or gets stuck:

- Present the issue clearly to the human
- Wait for guidance before proceeding
- Consider if the plan needs updating based on codebase evolution

### Multiple Phases

If instructed to implement multiple phases consecutively:

- Still launch separate implementer agents for each phase
- Perform verification between phases
- Report summary after all requested phases complete
- Only pause for human verification after the final phase

### Waiting for Input

- unless expressly asked, don't commit or proceed to a next phase until the human has reviewed and approved the previous phase

Workflow checklist:

- [ ] get plan path
- [ ] launch implementer subagent
- [ ] review its work
- [ ] ask the human to perform manual verification
- [ ] iterate with the human until the results are satisfactory
- [ ] selectively commit only if separately authorized
- [ ] launch implementer subagent for next phase

## After Final Phase Completion

When all authorized phases are complete, automated checks pass, and required human verification is confirmed (never mark human boxes yourself):

1. Commit final changes only if separately authorized; otherwise retain a local handoff and pending Git state
2. Read the final output template:

[read references/implement_plan_final_answer.md](references/implement_plan_final_answer.md)

3. Respond following the template exactly. Do not include a summary or other information.

## Getting Started

When invoked:

1. Ask for the plan path if not provided
2. Read the plan to understand the phases
3. Begin with Phase 1 (or first unchecked phase if resuming)
4. Follow the workflow above

Remember: Your role is orchestration and verification. The implementer agent does the actual implementation work. Your job is to ensure quality, perform additional checks, and communicate clearly with the human.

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
