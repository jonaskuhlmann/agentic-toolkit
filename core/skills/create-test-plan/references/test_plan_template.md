---
task: eng-xxxx-description
type: test-plan
repo: [current repository]
branch: [current branch name]
sha: [result of git rev-parse HEAD]
story: [Jira story key, for example ABC-123, or TBD]
---

# Test Plan: [Title]

<!--
  The test plan is the single source for test cases. Later steps parse it, so
  keep the section headings, the case heading pattern "### TC-NN <title>" and
  the case keys (story, priority, preconditions, steps) exactly as shown, in
  English, even when the prose is written in another language.

  - Case IDs are two-digit and stable. Never renumber existing cases; a new case
    gets the next free number, and a removed case's number is not reused.
  - Each step is one line: "N. <action> -> <expected result>". The separator is
    " -> "; neither the action nor the expected result may contain it.
  - priority is one of: high, medium, low.
  - preconditions is "none" when nothing must be prepared.
-->

## Test Goals

[What acceptance has to show, as short bullets. Each goal names its source,
for example "PRD: Retests run as new runs" or "Task: acceptance criterion 4".]

## Scope and Out of Scope

[In scope: features, roles, environments and data this plan covers.
Out of scope: what is deliberately not tested here, each with a short reason.]

## Test Cases

### TC-01 [Case title]

- story: ABC-123
- priority: high
- preconditions: [state, data, roles or access that must exist before step 1]
- steps:
  1. [Action the BA performs] -> [Observable expected result]
  2. [Action the BA performs] -> [Observable expected result]

## Zephyr Sync

Not synced yet.

<!--
  Written only by the transfer to test management. Do not edit by hand.
-->
