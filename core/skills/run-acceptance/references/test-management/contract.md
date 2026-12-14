# Test Management Contract

The test flow talks to a test-management system only through the operations
below. The skills describe the flow in these terms and never in the terms of
one system. One adapter document per system (for example
[zephyr.md](zephyr.md)) maps each operation to that system and declares its
availability.

## Rules for every adapter

- The adapter declares every operation of this contract exactly once in its
  `## Availability` table, with one of these values:
  - `available`: confirmed to work through the tools the session has.
  - `unavailable`: confirmed not to work; the reason column says why.
  - `unverified`: not yet tried. Treat it as unknown until discovery or a
    first real call shows the result, then record that result.
- An operation that turns out to be unavailable never fails silently. The
  session records the gap in the task artifact it is writing (`Zephyr Sync`
  in the test plan, `Gaps` in a run record), reports it to the BA, and
  continues with the next item.
- The session writes to the system only after the BA confirmed a preview of
  exactly what will be written.
- The adapter uses only the tools the host session actually has (for example
  a Jira MCP server). It never asks for credentials in chat and never stores
  credentials, personal values or machine-specific values in a task artifact
  or in the config.
- There is no fallback import (CSV or similar). If a required operation is
  unavailable, the step stops and the team decides.

## Operations

| Operation | Phase | Used by |
| --- | --- | --- |
| `create_or_update_test_case` | 2 | `create-test-plan` |
| `link_test_case_to_story` | 2 | `create-test-plan` |
| `create_test_execution` | 3 | `run-acceptance` |
| `set_step_result` | 3 | `run-acceptance` |
| `attach_evidence` | 3 | `run-acceptance` |
| `create_and_link_bug` | 4 | `run-acceptance` |

### create_or_update_test_case

- Input: one test plan case (ID, title, priority, preconditions, steps with
  expected results), the plan's task slug, and the system key from
  `Zephyr Sync` if the case was synced before.
- Effect: without a key, create a test case; with a key, update that test
  case in place. Never create a second test case for a case that has a key.
- Result: the system key of the test case (for example `ABC-T101`).
- Required: the transfer stops when this operation is unavailable.

### link_test_case_to_story

- Input: the test case key and the case's `story` key.
- Effect: link the test case to the Jira story so the story shows its
  coverage. Linking an existing link again changes nothing.
- Result: confirmation of the link.
- Required: the transfer stops when this operation is unavailable.

### create_test_execution

- Input: run ID, test case keys of the run, tester, environment or build.
- Effect: create one Test Execution (test run, test cycle) for the run.
- Result: the system key of the execution.

### set_step_result

- Input: execution key, test case key, step number, result (`passed`,
  `failed`, `blocked`), comment.
- Effect: record the result of one step in the execution, mapped through
  the config's `step_statuses`.
- Result: confirmation.

### attach_evidence

- Input: execution key, test case key, step number, evidence file path
  relative to the task folder.
- Effect: attach the file to the step result or to the execution.
- Result: confirmation, or the reason the file could not be attached.

### create_and_link_bug

- Input: the bug proposal the BA confirmed (title, failed step, expected and
  actual result, evidence), the story key and the execution key; or, for a
  retest, the key of an existing bug and the new execution key.
- Effect: without a bug key, create a Jira bug and link it to the story and
  the execution. With a bug key, only link that existing bug to the
  execution; never create a second bug for it. Linking an existing link
  again changes nothing.
- Result: the bug key.
- Without an execution key (no execution was created), create the bug and
  link it to the story only; the missing execution link is a gap.

## Test-management config

The team-shared config lives at `.agentic-toolkit/test-management.json` in
the repository that holds the tasks, next to `workspace.json`. It is
committed. The session proposes it by exploring the connected system, one
team member confirms or corrects it, and every BA uses it afterwards. Only
the transfer in `create-test-plan` proposes and saves it, from the template
`references/test_management_config_template.json` of that skill; other skills
only read it.

| Key | Content |
| --- | --- |
| `schema_version` | version of this config format, `1` |
| `system` | adapter name, for example `zephyr-scale` or `zephyr-squad` |
| `deployment` | `cloud` or `data-center` |
| `jira_project` | Jira project key the test cases belong to |
| `issue_types` | system names of the test case type and the bug type |
| `link_types` | link type names for test-to-story and bug-to-execution |
| `required_fields` | required fields on create, with the value to use |
| `step_statuses` | system status names for `passed`, `failed`, `blocked` |
| `confirmed_by` | team member who confirmed the config |
| `confirmed_on` | date of that confirmation, `YYYY-MM-DD` |

The config holds no credentials, personal access data, local paths or other
machine-specific values. A value the system does not need is `null`.

The toolkit checks the config against this table: a join, a rerun of the
setup, and `node .agentic-toolkit/bin/workspace.mjs status` report a missing
key, an unknown key, a `deployment` other than `cloud` or `data-center`, or a
`confirmed_on` that is not a `YYYY-MM-DD` date.
