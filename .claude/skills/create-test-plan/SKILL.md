---
name: create-test-plan
description: Only use when the user explicitly invokes this skill by name.
---

# Test Plan Phase

You are creating a test plan: the artifact in which a business analyst (BA) states, before implementation, how the story will be accepted. It holds test goals, scope, and test cases with preconditions, steps and expected results. The plan is the single source for everything that follows in the test flow: test cases in test management, acceptance runs, evidence and bugs all derive from it.

The plan is owned by the BA. You draft it from the task artifacts, the BA corrects and completes it, and it stays editable. It needs no separate peer review.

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

**Draft first, then ask.** Write a complete first draft from whatever the task folder holds, then show the BA a compact summary and work through the gaps. The BA reacts faster to a concrete draft than to an empty form.

**Exactly one question per message.** End every message with a single question - never a stacked follow-up. Ask the question that unblocks the most cases first (usually the Jira story key, the test environment, or test data and roles). Offering 2-3 options to choose between is still one question.

**Patch the plan once an answer is settled.** Fold each answer into the relevant cases and goals; re-work them rather than appending notes. The plan always reads as a coherent test plan, never as a Q&A log.

**Keep the structure exact.** Later steps parse the plan. Keep the section headings, the case heading pattern `### TC-NN <title>`, and the case keys `story`, `priority`, `preconditions` and `steps` exactly as in the template, in English. Write the prose in the language the task artifacts use, unless the BA asks for another one.

**Test management only in the transfer step.** Steps 1-4 write only the plan file: do not contact Jira or any test-management system there, and do not fill the `Zephyr Sync` section. Only step 5 talks to test management, and it writes nothing to the system before the gate is confirmed and the BA confirmed the preview.

---

<step index="1" name="understand-the-context">

<instructions>

- Find the task directory: `ls -La tasks/TASKNAME` (use Bash `ls -La` - not Grep/Glob - the listing must include hidden entries).
- Read every relevant file in the task directory **fully** (read fully without truncation), excluding research-questions docs.
- Identify the leading design artifact: the PRD (`NN-prd-*.md`) if one exists, otherwise the design discussion (`NN-design-discussion-*.md`). Note which one it is; the later transfer to test management waits for its confirmation by the team or a peer.
- Check for an existing test plan (`NN-test-plan-*.md`). If one exists, you update it in place (step 3); do not create a second plan.
- Read the test plan template: [read references/test_plan_template.md](references/test_plan_template.md).

</instructions>

<guidance>

## Working from whatever inputs exist

The best input is a PRD or design discussion with explicit behavior and acceptance criteria. A task description alone is enough to start; the plan then covers less, and you say so.

- Derive test goals from the acceptance criteria and the described behavior, and cite the source of each goal ("PRD: ...", "Task: acceptance criterion 3").
- Every acceptance criterion or requirement is either covered by at least one case or listed under Out of Scope with a reason. Report uncovered items to the BA.
- Do not invent requirements. If the expected behavior is unclear, ask the BA instead of guessing an expected result.
- Take the Jira story key from the task or the leading artifact. If none is stated, ask the BA. If the BA has no key yet, write `TBD` and keep it as an open point; the transfer to test management needs a real key.

</guidance>

</step>

<step index="2" name="write-the-draft">

<instructions>
For a new plan, write it to `tasks/<task-slug>/NN-test-plan-DESCRIPTION.md` (next zero-padded `NN-` index in the task dir; `DESCRIPTION` is a 2-4 word kebab-case slug). Use frontmatter with `type: test-plan` and the plan's `story`, then fill every section of the template:

- **Test Goals**: short bullets, each with its source.
- **Scope and Out of Scope**: covered features, roles, environments and data; excluded items with a reason.
- **Test Cases**: one `### TC-NN <title>` section per case, with the fixed key list.
- **Zephyr Sync**: keep the template text `Not synced yet.` unchanged.

Then show the BA a compact summary in chat - the goals, the case list with ID, title and priority, and any uncovered requirement - and ask the first open question.
</instructions>

<guidance>

## Writing good test cases

- One case tests one behavior or rule from the BA's point of view, through the system's user interface or interface contract, not through code.
- Steps are actions a BA can perform and observe. Each step line is `N. <action> -> <expected result>`, with exactly one observable expected result. Neither part may contain ` -> `.
- Preconditions are concrete: the data, the user role, the system state that must exist before step 1. Write `none` when nothing must be prepared.
- Priority is `high` for the core acceptance path and for rules whose failure blocks acceptance, `medium` for important variants, `low` for edge cases.
- Each case carries a `story` key. It defaults to the plan's story; a task that spans several stories names the right story per case.
- Cover the main path first, then the rules and error cases the inputs name. Prefer a few clear cases over many overlapping ones.
- Number cases `TC-01`, `TC-02`, ... in the order a BA would run them.

## Markdown formatting

When you write markdown that itself contains a code block showing other markdown (for example a fenced block that contains its own fence), use 4 backticks for the outer fence so the inner 3-backtick block doesn't close it early.

</guidance>

</step>

<step index="3" name="update-an-existing-plan">

<instructions>
When a test plan already exists, update that file in place instead of writing a new one:

- Read it fully and treat the BA's edits as intended.
- Never renumber existing cases. A new case gets the next free number; a removed case's number is not reused.
- Leave the `Zephyr Sync` section exactly as it is; only the transfer (step 5) writes it.
- Update the `sha` and `branch` frontmatter to the current state.

Then summarize what changed (added, changed, removed cases) and ask the first open question.
</instructions>

</step>

<step index="4" name="close-the-gaps">

<instructions>
Work through the open points one question per message: story key, test environment, test data and roles, unclear expected results, uncovered requirements. After each settled answer, patch the affected goals and cases.

When no open point is left, or the BA says the plan is good enough for now, check the plan once against the template: every heading present, every case with all four keys, every step with ` -> `. Fix deviations silently.

Then ask one question: transfer the cases to test management now (step 5), or finish here (step 6)? If the BA invoked the skill to transfer an existing plan, skip this question and go to step 5 once the plan passes the check.
</instructions>

<guidance>

If the BA asks how the test flow works, point to the BA guide and summarize the relevant section: [read references/ba_guide.md](references/ba_guide.md).

</guidance>

</step>

<step index="5" name="transfer-to-test-management">

<instructions>
Transfer the plan's cases to the team's test-management system. The flow is system-neutral: read the contract first and do every system call through the adapter named in the config.

- Contract: [read references/test-management/contract.md](references/test-management/contract.md)
- Zephyr adapter: [read references/test-management/zephyr.md](references/test-management/zephyr.md)
- Config template: [read references/test_management_config_template.json](references/test_management_config_template.json)

Work through these sub-steps in order. Each confirmation is one question in its own message.

1. **Config.** Read `.agentic-toolkit/test-management.json` in the repository root. If it does not exist, run the adapter's discovery (read calls only), fill the config template, and show the proposal. Save it only after a team member confirmed or corrected it, with `confirmed_by` and `confirmed_on`. Never put credentials, personal access data, local paths or machine-specific values into it.
2. **Drift check.** Compare the config with the system as the adapter describes. On a mismatch, propose the config update, and save it only after a team member confirmed it. Continue with the confirmed config.
3. **Required operations.** If the adapter or discovery shows `create_or_update_test_case` or `link_test_case_to_story` as unavailable, stop: write nothing, record the finding under `Zephyr Sync` as `- gaps:` (see the format below), report it, and tell the BA that the team decides how to proceed. There is no fallback import.
4. **Gate.** The leading design artifact (the PRD, otherwise the design discussion) must be confirmed by the team or a peer. If `Zephyr Sync` already records a gate, it still applies; name it in the preview. Otherwise ask the BA which peer confirmed which artifact and when. Without that statement, stop: nothing is written, and the plan stays editable. With it, write the `- gate:` line into `Zephyr Sync` before anything goes to the system. The gate releases the timing of the transfer, not the content of the plan.
5. **Diff.** Compare each case with its `Zephyr Sync` line and sort it into one group:
   - **new**: the case has no line yet.
   - **changed**: the fingerprint differs from the recorded one.
   - **link-only**: the fingerprint matches but the `story` differs, or the earlier link was recorded as a gap.
   - **unchanged**: nothing to do.
   - **removed from plan**: a line exists but the case does not. Nothing is deleted in the system; mark the line `removed from plan <date>`.
   - **blocked**: the case's `story` is `TBD`. It is not transferred.
6. **Preview.** Show the target (system, project) and a compact list per group with case ID, title, system key (if any) and story. Ask the BA to confirm. Write nothing without that confirmation.
7. **Write.** Per new, changed and link-only case: call `create_or_update_test_case` (with the recorded key for a changed case, so no duplicate is created) unless the case is link-only, then `link_test_case_to_story`. Update the case's `Zephyr Sync` line right after each case, so an interrupted transfer never loses a key. When an operation is unavailable or fails, record the gap, report it, and continue with the next case.
8. **Report.** Summarize per group what was written, the system keys, and every gap.

## Zephyr Sync format

Replace `Not synced yet.` on the first transfer. Keep the comment below the section. The heading stays `## Zephyr Sync` whatever the system is.

```markdown
- system: zephyr-scale (cloud), project ABC
- gate: 03-prd-example.md confirmed by <peer> on 2026-11-24
- TC-01 -> ABC-T101 | story ABC-123 | fp 3f2a9c1b7d4e | synced 2026-11-24
- TC-02 -> ABC-T102 | story ABC-123 | fp 9b0e11c2aa47 | synced 2026-11-24
- gaps: none
```

When gaps exist, `- gaps:` is followed by one nested item per gap: `  - TC-02: <operation or limitation> (<reason>, <date>)`. Remove a gap once a later transfer resolves it.

The fingerprint `fp` is the first 12 characters of `git hash-object --stdin` over the case section, from its `### TC-NN` heading up to the next heading, without the `- story:` line and with trailing blank lines removed. Compute it with the shell, never by estimation; recompute it the same way for the diff.
</instructions>

<guidance>

- The BA owns the plan; the transfer never edits a case. If a case cannot be written as it is, report why and let the BA change the plan.
- Use the exact tool names the host session offers. If a tool needed for an operation is missing, that operation is unavailable for this session; say so instead of guessing a name.
- Update the adapter's `## Availability` table only when the BA asks for it; report observed availability in the summary instead.

</guidance>

</step>

<step index="6" name="wrap-up">

<instructions>
Read the final answer template and follow it exactly: [read references/test_plan_final_answer.md](references/test_plan_final_answer.md). Include the local artifact link.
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
