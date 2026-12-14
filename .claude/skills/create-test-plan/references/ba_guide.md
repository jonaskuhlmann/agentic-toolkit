# BA Guide: Test Flow from Test Plan to Acceptance

This guide is for business analysts (BAs) who test a story with the agentic
toolkit. The test plan in the task folder is the single source: test cases in
test management, run records and evidence all derive from it.

| When | Step | Skill |
| --- | --- | --- |
| Analysis phase, while the PRD or design discussion is written | Write the test plan | `/create-test-plan` |
| After a peer confirmed the PRD or design discussion | Transfer test cases | `/create-test-plan` |
| Acceptance, once the story is deployed to the test system | Run acceptance | `/run-acceptance` |
| A step failed, or after a bug fix is deployed | Bugs and retests | `/run-acceptance` |

## Write the test plan

Start the step in the analysis phase, as soon as the task has a PRD or a
design discussion. A task description alone is enough to begin; the plan then
covers less.

```text
/create-test-plan
```

What the session does:

1. It reads the task folder: the task, the PRD or design discussion, and an
   existing test plan if there is one.
2. It asks for what it cannot find, one question at a time: the Jira story
   key, test data, roles, the test environment.
3. It writes `NN-test-plan-<description>.md` next to the other task artifacts,
   with the next free number, and shows you the goals and the list of cases.

What the plan contains:

- **Test Goals**: what acceptance has to show, each goal with its source.
- **Scope and Out of Scope**: what this plan covers and what it does not.
- **Test Cases**: one section per case, `### TC-01 <title>`, with the story,
  a priority (`high`, `medium`, `low`), preconditions and numbered steps. Each
  step is one line: `<action> -> <expected result>`.
- **Zephyr Sync**: `Not synced yet.` until the cases are transferred. Do not
  edit it.

What you are responsible for:

- The plan is yours. It needs no separate peer review; you decide what the
  cases cover. Edit the file directly or ask the session to change it.
- Keep the headings, the `TC-NN` IDs and the keys `story`, `priority`,
  `preconditions` and `steps` as they are. Later steps read them. The prose
  may be in any language.
- Never renumber cases. A new case gets the next free number; a removed
  case's number is not reused.
- Rerun `/create-test-plan` to update the plan. It changes the existing file
  and does not create a second plan.

Where to find the result: `tasks/<task-slug>/NN-test-plan-<description>.md`,
committed with the other task artifacts.

## Transfer test cases

The cases go to test management (first Zephyr) only after the team or a peer
confirmed the leading design artifact of the task: the PRD, otherwise the
design discussion. That confirmation releases the timing, not the content of
your plan. Start the transfer by invoking the skill again and asking for it:

```text
/create-test-plan transfer the test cases
```

What the session does:

1. It reads the team's test-management config,
   `.agentic-toolkit/test-management.json`. On the team's first transfer
   there is none: the session explores the connected system with read calls
   only and proposes a config. One team member confirms or corrects it, and
   it is committed. Every BA uses it afterwards.
2. It checks briefly whether the config still matches the system. If not, it
   proposes an update that a team member confirms.
3. It asks you which peer confirmed which artifact and when, unless the plan
   already records that. Without this statement nothing is written.
4. It compares the plan with the `Zephyr Sync` section and shows a preview:
   new cases, changed cases, cases that only need a story link, and cases it
   skips (story `TBD`, removed from the plan).
5. After you confirm the preview, it creates or updates each test case and
   links it to the story. Changed cases update the existing test case; no
   duplicates are created.
6. It records the result in `Zephyr Sync` and summarizes it.

What `Zephyr Sync` then shows:

- the system and project, and the gate: which artifact a peer confirmed, and
  when;
- one line per case: `TC-01 -> ABC-T101`, the story, a fingerprint the
  session uses to detect changes, and the sync date;
- `gaps`: everything the system could not do through the session's tools,
  for example steps that could only go into the description.

If something cannot be done, the session does not fail silently. It records
the gap, tells you, and continues. If test cases cannot be created or linked
at all, it stops; the team then decides how to proceed. There is no manual
import.

To change cases later, edit the plan and transfer again. The preview then
shows exactly the changed cases. Cases removed from the plan stay in
test management unchanged; delete them there yourself if needed.

Where to find the result: the test cases in Zephyr, linked to the story, and
the mapping in the plan's `Zephyr Sync` section.

## Run acceptance

Start the run when the story is deployed to the test system and the cases are
transferred. The run tests exactly the case versions that are in test
management.

```text
/run-acceptance
```

What the session does:

1. It reads the test plan, its `Zephyr Sync` section and earlier run records.
   A case you changed after the last transfer is not runnable until you
   transfer the plan again with `/create-test-plan`.
2. It asks who tests, against which environment and build, and which cases
   to run. It suggests all runnable cases.
3. It shows a preview of the run and, after you confirm it, creates the run
   record and a Test Execution in test management.
4. Per case it asks whether the preconditions are in place. Per step it shows
   the action and the expected result and asks for your result: `passed`,
   `failed` or `blocked`, with a comment for a failed or blocked step.
5. It asks for a screenshot of each step and stores it in the task folder.
   Paste it in the chat, or give the path of the saved file.
6. It records each result right away in the run record and in the Test
   Execution, and attaches the screenshot.
7. At the end it summarizes the run and reminds you to check the screenshots
   for sensitive data before they are committed.

What you are responsible for:

- You decide every result; the session does not judge a step from a
  screenshot.
- Check every screenshot for personal data, credentials and customer data
  before it is committed. A committed file stays in the Git history.
- If you stop in the middle, invoke `/run-acceptance` again. It offers to
  resume the unfinished run at the first step without a result.

If test management cannot perform an operation, for example attaching files,
the session records it under `Gaps` in the run record, tells you, and
continues. The run record in the task is complete even then.

Where to find the result:

- the run record `tasks/<task-slug>/NN-test-run-<run-id>.md`, with the run ID
  `YYYY-MM-DD-a` (`-b`, `-c` for further runs on the same day), tester,
  environment, one row per step and the summary;
- the screenshots in `tasks/<task-slug>/evidence/<run-id>/`, named
  `tc03-step2.png` and so on;
- the Test Execution in Zephyr, whose key is in the run record's
  `zephyr_execution` field.

## Bugs and retests

A failed step leads to a bug proposal, never to a bug that is created
automatically. A retest after a fix is a new run; earlier runs stay as they
are, so the history stays visible.

When a step fails, the session:

1. records your result, comment and screenshot as for every other step;
2. shows a bug proposal: a title, the case and step, the expected result from
   the plan and the actual result from your comment, the screenshot, and the
   links to the story and the Test Execution;
3. lets you edit the proposal, confirm it or discard it. Only a confirmed
   proposal creates a Jira bug, linked to the story and the execution;
4. asks whether the run continues or is aborted. An aborted run is closed
   with the reason you give; steps that were not run get no result, neither
   in the run record nor in test management.

To retest, invoke the skill again once the fix is deployed:

```text
/run-acceptance
```

The session suggests the failed and aborted cases of the last finished or
aborted run. You may add further cases or drop suggested ones; a full run of
all cases is not required. It lists the bugs of those cases and asks which are
fixed; those it links to the new Test Execution. The new run record names the
retested run in its `retest_of` field.

```text
Run 2026-11-25-a   TC-01 passed  TC-02 passed  TC-03 failed (bug ABC-456)
Run 2026-11-28-a   TC-03 passed  (retest of 2026-11-25-a, linked to ABC-456)
```

What you are responsible for:

- The bug content. Check the proposal before you confirm it; the session
  creates exactly what you confirmed.
- Which bugs are fixed. The session links only the bugs you name as fixed.

If the bug cannot be created through the session's tools, the session records
`not created` and the gap in the run record and keeps the proposal text in
the chat, so you can file the bug by hand.

Where to find the result:

- the run record's `Bugs` section: one line per bug decision, with the case,
  the step, the bug key and `created`, `not created`, `discarded` or
  `linked from <run-id>`;
- the bugs in Jira, linked to the story and the Test Execution;
- for a retest, a new run record and a new Test Execution, next to the
  unchanged earlier ones.
