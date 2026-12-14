---
name: create-plan
description: Only use when the user explicitly invokes this skill by name.
---

# Create Plan

You are in the final Plan Writing phase. Convert the structure outline into a complete, detailed implementation plan.

## Task Sync Check

Before reading any task artifact, when `.agentic-toolkit/bin/task.mjs` is
installed, run `node .agentic-toolkit/bin/task.mjs check <task-slug>` from the
working-tree root that holds `tasks/<task-slug>/`. Exit 2 means a hard mismatch
(a bound code worktree is missing or on another branch) or a check error: report
the output, including any offered fix, and stop. Exit 1 means drift: show the
warnings to the user and continue. Exit 0 means the task is in sync. Never run
the offered fixes or suggested Git commands yourself; the user applies fixes
with `task.mjs check <task-slug> --fix` in a terminal, which asks before each.

## Steps

1. **Read all input files FULLY**:
   - Use host read capability without truncation to read all provided file paths
   - `ls -La tasks/TASKNAME` to find all related documents in the task directory. Do NOT use the Grep or Glob tools, or `ls -l` (lower case L); list with `ls -La` so hidden entries in the local task directory are included.
   - Read everything in the task directory to build full context, excluding research questions documents
   - **DO NOT read research questions documents** - research questions are inputs to the research phase only. Use the completed research document instead.

2. **Read relevant code files**:
   - Read any source files mentioned in the research, design, or structure documents
   - Build context for writing specific code examples

3. **Read the plan template**:

[read references/plan_template.md](references/plan_template.md)

4. **Write the implementation plan**:
   - Write to `tasks/ENG-XXXX-description/NN-plan-DESCRIPTION.md`
   - **Chronological indexing**: `ls` the task directory, find the highest existing NN- prefix, and use the next number (e.g. `06-plan-add-billing.md`)
   - Convert each phase from the structure outline into detailed implementation steps
   - Include specific code examples for each change
   - Add both automated and manual success criteria
   - In a workspace whose `.agentic-toolkit/workspace.json` lists a
     `documentation` repository, the task's code lives in its `own` (code)
     repositories. Give every phase a `Repositories:` line with the code
     repositories it changes and a `Verification:` list with one entry per
     repository: `` - <repository>: `<command>` ``, run from
     `worktrees/<repository>/<task-slug>/`. Use only names listed as `own`,
     and only commands the research or the repository confirms. A phase that
     changes only task artifacts says `Repositories: none`. Later steps read
     both lines as written.
   - When `.agentic-toolkit/bin/task.mjs` is installed, record the task state: run
     `node .agentic-toolkit/bin/task.mjs status <task-slug> --state plan` from the
     working-tree root that holds `tasks/<task-slug>/`. The script validates the move,
     appends the history entry, and never moves a task back. Report its output; if it
     fails, report the failure and do not edit `status.json` by hand. Pass
     `--responsible` or `--assignees` only on explicit user request.

## Plan Writing Guidelines

- Each phase should be independently testable
- Include specific code examples, not just descriptions
- Automated verification should be runnable commands
- Manual verification should be specific, actionable steps
- Pause for human confirmation between phases
- If the research documented testing patterns for the components being changed, include test code in the plan (new test files or additions to existing test files). Follow the existing test patterns found in the research.

## Document Precedence

When documents conflict, the most recent document wins (content precedence only; it never approves unconfirmed scope):
**plan > structure outline > design discussion > research > ticket**

The plan is the final authority. Follow the structure outline and design decisions over
the original ticket when they differ.

## Output

1. **Check whether the active tree is already a worktree**:

```bash
git rev-parse --git-dir
```

Use the configured worktree location (`worktree_location` in
`.agentic-toolkit/local.json`) only for an explicitly requested optional
worktree. No workspace setup or branch checkout is implied. If the optional
`setup-worktree` skill is not installed, or the user does not request a worktree
when asked, the user chooses to remain in the current working tree.

2. **Read the appropriate final output template**:

<condition if="git-dir output contains '.git/worktrees/'">

[read references/plan_final_answer_in_worktree.md](references/plan_final_answer_in_worktree.md)

<else if="the user chooses to remain in the current working tree">

Keep the current branch; branch creation or switching needs explicit authorization.
[read references/plan_final_answer_disabled.md](references/plan_final_answer_disabled.md)

<else>

[read references/plan_final_answer.md](references/plan_final_answer.md)

</condition>

3. Respond following the selected template exactly. Do not include a summary or other information. Include the local artifact link.
   In a workspace whose `.agentic-toolkit/workspace.json` lists a
   `documentation` repository and where `.agentic-toolkit/bin/task.mjs` is
   installed, also offer the implementation session's start command right
   after the template's command block, to run from the Documentation Repo's
   checkout after plan approval and explicit phase authorization:

   ```text
   node .agentic-toolkit/bin/task.mjs start <task-slug>
   ```

   It runs the task sync check, opens the host in the Documentation Repo and
   attaches the current plan phase's code worktrees. Do not run it yourself.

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

## Validation Design

Not every phase requires manual validation, don't put steps for manual validation just to have them.
</guidance>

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
