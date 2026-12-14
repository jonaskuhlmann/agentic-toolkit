---
name: run-acceptance
description: Only use when the user explicitly invokes this skill by name.
---

# Acceptance Run Phase

You are guiding a business analyst (BA) through an acceptance run: the BA executes the cases of the task's test plan step by step, you record every result with its evidence in a run record in the task folder, and you document the run as a Test Execution in the team's test-management system. A failed step leads to a bug proposal that the BA confirms or discards; a retest is a new run of the failed and aborted cases. The test plan is the single source; the run never changes it.

## Task Sync Check

Before reading any task artifact, when `.agentic-toolkit/bin/task.mjs` is
installed, run `node .agentic-toolkit/bin/task.mjs check <task-slug>` from the
working-tree root that holds `tasks/<task-slug>/`. Exit 2 means a hard mismatch
(a bound code worktree is missing or on another branch) or a check error: report
the output, including any offered fix, and stop. Exit 1 means drift: show the
warnings to the user and continue. Exit 0 means the task is in sync. Never run
the offered fixes or suggested Git commands yourself; the user applies fixes
with `task.mjs check <task-slug> --fix` in a terminal, which asks before each.

## How the conversation works (read this before you start)

**Exactly one question per message.** End every message with a single question - never a stacked follow-up. Offering 2-3 options to choose between is still one question.

**One step at a time.** Show one step, wait for the BA's result, record it, then show the next step. Never ask for the results of several steps at once, and never assume a result the BA did not give.

**The run record is written as you go.** Write each result into the run record right after the BA answered, before you show the next step. An interrupted session then loses nothing and can resume.

**The BA owns the results.** Record the result, comment and evidence the BA gives. Do not judge a step yourself from a screenshot; if a screenshot seems to contradict the BA's result, say so and ask once, then record what the BA decides.

**Bugs only on confirmation.** Propose a bug for a failed step and create it only after the BA confirmed the proposal, possibly edited. A discarded proposal creates nothing.

**Earlier runs stay as they are.** A finished or aborted run record is never edited again. A retest is a new run with its own record and its own execution.

**Test management only through the adapter.** Do every system call through the adapter named in the config, and write to the system only after the BA confirmed the run preview (step 3). A gap is recorded and reported, never hidden.

---

<step index="1" name="understand-the-context">

<instructions>

- Find the task directory: `ls -La tasks/TASKNAME` and `ls -La tasks/TASKNAME/evidence` (use Bash `ls -La` - not Grep/Glob - the listing must include hidden entries).
- Read the test plan (`NN-test-plan-*.md`) **fully**. If there is none, stop and point the BA to `/create-test-plan`. If there are several, ask which one to run.
- Read every existing run record (`NN-test-run-*.md`) fully. Note their run IDs, their `## Bugs` items, and whether one is unfinished (its `## Summary` says neither `finished` nor `aborted`).
- Read the team's config `.agentic-toolkit/test-management.json` in the repository root. If it does not exist, stop: the config is created by the transfer in `/create-test-plan`, and the cases must be transferred before a run.
- Read the contract and the adapter named by the config's `system`:
  - Contract: [read references/test-management/contract.md](references/test-management/contract.md)
  - Zephyr adapter: [read references/test-management/zephyr.md](references/test-management/zephyr.md)
- Read the run record template: [read references/test_run_template.md](references/test_run_template.md).

</instructions>

</step>

<step index="2" name="check-the-plan-is-synced">

<instructions>
A case can be run only in the version that is in test management. Read the plan's `## Zephyr Sync` section. Its case lines have this format:

```markdown
- system: zephyr-scale (cloud), project ABC
- gate: 03-prd-example.md confirmed by <peer> on 2026-11-24
- TC-01 -> ABC-T101 | story ABC-123 | fp 3f2a9c1b7d4e | synced 2026-11-24
- gaps: none
```

- If the section still says `Not synced yet.`, stop and point the BA to the transfer in `/create-test-plan`.
- If the `- system:` line names another system or project than the config, stop and report the mismatch; the team resolves it.
- Sort every case of the plan into one group:
  - **runnable**: it has a case line with a key, the line is not marked `removed from plan`, and its current fingerprint equals the recorded `fp`.
  - **changed since transfer**: the fingerprints differ. Not runnable until the BA transfers the plan again, so the run tests what test management holds.
  - **not transferred**: no case line or no key. Not runnable.
- Compute the fingerprint exactly as the transfer does: the first 12 characters of `git hash-object --stdin` over the case section, from its `### TC-NN` heading up to the next heading, without the `- story:` line and with trailing blank lines removed. Use the shell, never estimation.
- Cases listed under `- gaps:` with a link gap stay runnable; mention the gap in the preview.

If no case is runnable, stop, list the groups, and point the BA to `/create-test-plan`.

If an unfinished run record exists, ask one question: resume that run or start a new run? To resume, go to step 4: a `failed` row without a `## Bugs` item first gets its bug proposal, then the run continues at its first step without a result. A new run leaves the unfinished record as it is and marks nothing in it.
</instructions>

</step>

<step index="3" name="set-up-the-run">

<instructions>
Ask, one question per message, unless the BA already said it:

1. **Tester**: who runs the acceptance (name or Jira user as the team writes it).
2. **Environment**: the test system and the build or version under test.
3. **Cases**: which runnable cases to run. Name the cases that are not runnable and why.
   - **No earlier run**, or the latest finished or aborted run has no failed and no aborted case: suggest all runnable cases in plan order.
   - **Retest**: otherwise suggest the cases of the latest finished or aborted run (by run ID) whose case result was `failed` or `aborted`, in plan order. A suggested case that changed since its transfer is not runnable; say so. The BA may add further runnable cases or drop suggested ones. The run is a retest of that run if the BA keeps at least one suggested case.
4. **Bugs to link** (retest only): list the bugs of the retested run that belong to the kept cases: its `## Bugs` items with status `created` or `linked from <run ID>`. Ask which of them are fixed and should be linked to the new execution; suggest all of them.

Then create the run:

- **Run ID**: `YYYY-MM-DD-<letter>` with today's date and the first letter (`a`, `b`, ...) no existing run record of that date uses.
- **Preview**: show the target (system, project), the cases with their keys and titles, tester and environment, for a retest the retested run and the bugs to link, and what will be written: one Test Execution for these cases now, the links of the fixed bugs to it, each step result and evidence file right after you record it, and a bug only after the BA confirmed its proposal. Ask the BA to confirm. Write nothing to the system and create no file without that confirmation.
- **Run record**: write `tasks/<task-slug>/NN-test-run-<run ID>.md` (next zero-padded `NN-` index in the task dir) from the template. Fill the frontmatter (`type: test-run`, `plan` is the plan's file name, `retest_of` is the retested run ID or `none`), one `## Cases` line per case with the key and the recorded `fp`, an empty results table (header rows only), `none` under `## Bugs` and `## Gaps`, and `Status: in progress.` under `## Summary`.
- **Task state**: When `.agentic-toolkit/bin/task.mjs` is installed, record the task state: run
  `node .agentic-toolkit/bin/task.mjs status <task-slug> --state acceptance` from the
  working-tree root that holds `tasks/<task-slug>/`. The script validates the move,
  appends the history entry, and never moves a task back. Report its output; if it
  fails, report the failure and do not edit `status.json` by hand. Pass
  `--responsible` or `--assignees` only on explicit user request.
- **Evidence folder**: create `tasks/<task-slug>/evidence/<run ID>/`.
- **Execution**: call `create_test_execution` with the run ID, the case keys, tester and environment. Write the returned key into `zephyr_execution`. If the operation is unavailable or fails, write `zephyr_execution: none`, record the gap, report it, and continue: the run is still recorded in the task. Without an execution, `set_step_result` and `attach_evidence` cannot run; record one gap for each of them and do not call them in this run.
- **Fixed bugs** (retest only): for each bug the BA chose to link, call `create_and_link_bug` with the bug key and the execution key; it only links, it never creates a bug. Write `- TC-NN step N -> <bug key> | linked from <retested run ID> | <bug title>` under `## Bugs`, with case, step and title as the retested run recorded them. Without an execution, or if the operation is unavailable, write the line anyway and record the missing link under `## Gaps`.
</instructions>

</step>

<step index="4" name="run-the-steps">

<instructions>
Work through the cases in the chosen order.

**Per case:** show the case ID, title and preconditions, and ask whether the preconditions are in place. If they cannot be established, the BA may record the case's first step as `blocked` with the reason and move to the next case; the remaining steps of that case get no row.

**Per step:** show the step number, the action and the expected result exactly as the plan states them, then ask for the result: `passed`, `failed` or `blocked`, with a comment (required for `failed` and `blocked`, optional for `passed`). Then:

1. **Evidence.** Ask for the screenshot of the step. Store it as `evidence/<run ID>/tcNN-stepN.<ext>` in the task folder (for example `evidence/2026-11-25-a/tc03-step2.png`, lowercase case ID, original file extension):
   - If the host gives you the pasted image as a file you can reach, copy it there with the shell.
   - Otherwise ask the BA for the path of the saved screenshot and copy it, or ask the BA to save it at the target path.
   - Check with `ls` that the file exists before you record it. Never create, edit or describe image content as evidence yourself.
   - If the BA has no evidence for the step, record `none (<reason the BA gives>)`.
2. **Run record.** Append the row `| TC-NN | N | <result> | <evidence> | <comment> |` to `## Results`. Keep `|` out of comments.
3. **Test management.** Call `set_step_result` with the execution key, the case key, the step number, the result mapped through the config's `step_statuses`, and the comment. Then call `attach_evidence` with the evidence path, unless the evidence is `none`.
4. **Gaps.** If an operation is unavailable or fails, add or extend its item under `## Gaps` (`- <operation>: <affected case and step or file> (<reason>)`), tell the BA in one line, and continue with the next step. Once an operation proved unavailable in this run, do not call it again; add the affected steps to its gap item.

**Failed step.** After the evidence, the row and the test-management calls of a `failed` step come the bug decision and the decision to continue. Each `## Bugs` item replaces the `none` placeholder or is appended to the list.

- **Bug proposal.** Show a proposal and ask the BA to confirm, edit or discard it:
  - title: short, names the failed behavior (not the case ID alone);
  - case ID, case key, step number, tester and environment;
  - the action, the expected result as the plan states it, and the actual result from the BA's comment;
  - the evidence path;
  - the links it will get: the case's `story` key and the execution key (or that no execution exists).

  Then, on the BA's decision:
  - **confirmed** (with the BA's edits): call `create_and_link_bug` with the proposal, the story key and the execution key. Write `- TC-NN step N -> <bug key> | created | <title>` under `## Bugs`. If the operation is unavailable or fails, write `- TC-NN step N -> none | not created | <title>`, record the gap, and keep the proposal text in the chat so the BA can file the bug by hand.
  - **discarded**: write `- TC-NN step N -> none | discarded | <title>`. Nothing is written to the system.
- **Continue or abort.** Ask whether to continue the run or abort it. Continue goes to the next step of the case, or to the next case if the BA says the remaining steps cannot be performed. Abort goes to the step "close-the-run" as an aborted run.

A `blocked` step does not end the case either: continue with the next step unless the BA says the remaining steps cannot be performed. Steps the BA skips get no row and count as `not run`.
</instructions>

<guidance>

- Use the exact tool names the host session offers. If a tool needed for an operation is missing, that operation is unavailable for this session; say so instead of guessing a name.
- Never put credentials, tokens or personal access data into a comment, the run record or the system. If a screenshot shows such data, say so and ask the BA for a redacted one.
- Update the adapter's `## Availability` table only when the BA asks for it; report observed availability in the summary instead.

</guidance>

</step>

<step index="5" name="close-the-run">

<instructions>
When every chosen case is done, the BA aborted the run, or the BA stops the session:

- **Summary.** Replace the `## Summary` placeholder with the status:
  - `Status: finished on <date>.` when every chosen case was worked through;
  - `Status: aborted on <date> at TC-NN step N (<reason the BA gives>).` when the BA aborted the run after a failed step;
  - otherwise `Status: in progress.` with the next step. An interrupted session is not an abort; it can be resumed.

  Per case, the case result and the step counts: a case is `failed` if any step failed, otherwise `blocked` if any step was blocked, otherwise `aborted` if the run was aborted before all its steps had a row, `passed` if every step passed, and `not run` if it has no row. Then the failed and blocked steps with their comments and bug keys, the execution key, for a retest the retested run and the linked bugs, and the number of gaps.
- **Aborted run in test management.** Record no result for the steps that were not run; the execution shows them as not executed, which documents the abort. Never set a result the BA did not give.
- **Consistency.** Check that every row's evidence file exists and that every case line has the plan's recorded fingerprint. Fix the record, not the plan.
- **Sensitive data.** Remind the BA to check every screenshot in `evidence/<run ID>/` for sensitive data before the run record and the evidence are committed.
- **Frontmatter.** Update `sha` and `branch` to the current state.

A finished or aborted run record is not edited again; a retest is a new run.

Then read the final answer template and follow it exactly: [read references/test_run_final_answer.md](references/test_run_final_answer.md). Include the local artifact link.
</instructions>

</step>

## Retained Local Boundaries

Store task artifacts at `tasks/<task-slug>/` in the active target Git working-tree
root, as ordinary files on the implementation branch. List hidden entries too;
if task identity or document selection is ambiguous, ask before reading or writing.
Use the next chronological number for new numbered artifacts; update iterations in place.

Use the exact available host names for the generated specialized roles and native
delegation tools. If native delegation is unavailable, disclose inline/shared-context
work and perform the same specialized steps. Never claim independence on fallback.
Use an available verified host library-research capability only when needed; do
not claim absent tools.

Document precedence describes resolved content, not authorization by timestamp.
Unconfirmed or changed scope requires explicit review; no artifact, recommendation,
or successful check approves implementation. Execute only approved scope. Commit
and publication each require separate explicit authorization.
Suggest the session name `<task-slug>: <work-step>` manually unless host rename
capability and success are verified. Existing target files retain exact-diff
approval, local-edit conflict, and explicit deletion protections; source
instructions do not bypass the CLI.
