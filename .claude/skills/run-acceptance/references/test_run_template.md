---
task: eng-xxxx-description
type: test-run
repo: [current repository]
branch: [current branch name]
sha: [result of git rev-parse HEAD]
run: [run ID, for example 2026-11-25-a]
plan: [file name of the test plan, for example 04-test-plan-example.md]
retest_of: [run ID of the earlier run this run retests, or none]
zephyr_execution: [execution key, for example ABC-E17, or none]
tester: [the BA who runs the acceptance]
environment: [test system and build or version under test]
---

# Test Run: [run ID]

<!--
  One record per run. Later steps parse it, so keep the section headings, the
  case line format and the table columns exactly as shown, in English.

  - Cases: one line per case of the run, "- TC-NN -> <key> | fp <12 hex> |
    <title>". The fingerprint is the one recorded in the plan's Zephyr Sync
    section when the run started; it pins the case version that was run.
  - Results: one row per executed step, written right after the BA answered.
    Result is one of: passed, failed, blocked. Evidence is a path relative to
    the task folder, "evidence/<run ID>/tcNN-stepN.<ext>", or "none (<reason>)".
  - Bugs: one line per failed step that led to a bug proposal, and one line
    per bug of an earlier run that a retest links to this run's execution.
  - A finished or aborted run is never edited again; a retest is a new run.
-->

## Cases

- TC-01 -> ABC-T101 | fp 3f2a9c1b7d4e | [Case title]

## Results

| Case | Step | Result | Evidence | Comment |
| --- | --- | --- | --- | --- |
| TC-01 | 1 | passed | evidence/2026-11-25-a/tc01-step1.png | |
| TC-01 | 2 | failed | evidence/2026-11-25-a/tc01-step2.png | [What the BA saw instead] |

## Bugs

- TC-01 step 2 -> ABC-456 | created | [Bug title]

<!--
  One item per bug decision, written right after it:
  "- TC-NN step N -> <bug key or none> | <status> | <bug title>".
  Status is one of: created (the BA confirmed the proposal and the bug was
  created), not created (the BA confirmed it but the system could not create
  it; see Gaps), discarded (the BA discarded the proposal), or
  linked from <run ID> (a bug of the retested run, linked to this run's
  execution). Write "none" when the run has no bug decision.
-->

## Gaps

none

<!--
  Operations the test-management system could not perform in this run, one
  item each: "- <operation>: <what was not written> (<reason>)".
-->

## Summary

[Status: in progress, finished on YYYY-MM-DD, or aborted on YYYY-MM-DD at
TC-NN step N (the reason the BA gives).
Per case: the case result (passed, failed, blocked, aborted, not run) and the
step counts. Then the failed and blocked steps with their comments and bug
keys, the execution key, the retested run and its linked bugs, and the number
of gaps.]
