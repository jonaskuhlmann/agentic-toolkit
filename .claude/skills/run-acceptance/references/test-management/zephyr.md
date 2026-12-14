# Adapter: Zephyr

Maps the operations of the [test management contract](contract.md) to Zephyr.
Two Zephyr products exist and store test data differently. Discovery
determines which one the team uses and records it in the config as `system`
(`zephyr-scale` or `zephyr-squad`) and `deployment` (`cloud` or
`data-center`).

Status of this document: written before any call against a real Zephyr
instance. Every availability below is `unverified` until discovery or a first
real call in the team's sandbox project confirms it. Update the
`## Availability` table with what actually worked, and add the date and the
tool that was used.

## Discovery

Run discovery when no config exists, or when the drift check finds a
mismatch. Use only read calls; discovery writes nothing.

1. List the tools the session has for Jira and Atlassian (for example a Jira
   MCP server). Note which of them can read projects, issue types, fields,
   link types and issues, and which can create or edit issues and links.
   If the server offers a search for further operations, search it for
   Zephyr, test case, test cycle and test execution operations.
2. Ask the BA for the Jira project key (for the first run: the team's
   sandbox project) and read the project's issue types.
3. Determine the variant:
   - An issue type named `Test` (or similar) together with Zephyr fields on
     it indicates Zephyr Squad: test cases are Jira issues.
   - No such issue type, but Zephyr test case keys of the form `ABC-T123`
     in the project, Zephyr operations among the tools, or a Zephyr Scale
     app in the project indicate Zephyr Scale: test cases are Zephyr
     objects, not Jira issues.
   - If the signals are unclear, ask the BA which product the team uses.
4. Read the create metadata of the test case type (Squad) or of the Zephyr
   test case (Scale, if reachable): required fields and allowed values.
5. Read the issue link types and the bug issue type name.
6. Read the step or execution status names, if reachable.
7. Fill the config template, mark every value you could not read as a
   question, and show the proposal. One team member confirms or corrects it.
   Then save it with `confirmed_by` and `confirmed_on`.
8. Record the availability of each contract operation in the transfer
   result and report it. If `create_or_update_test_case` or
   `link_test_case_to_story` is unavailable, stop: no test case is written,
   and the scope decision goes back to the team.

The drift check at the start of a transfer repeats steps 2, 4 and 5 for the
values in the config, without proposing new ones. Any difference becomes a
proposed config update that a team member confirms.

## Field mapping

| Test plan | Zephyr Scale | Zephyr Squad |
| --- | --- | --- |
| `TC-NN <title>` | test case name | issue summary |
| `priority` | priority | issue priority |
| `preconditions` | precondition | description section |
| `steps` | step-by-step test script | test steps |
| `story` | coverage link (issue link) | issue link to the story |
| task slug, case ID | label or custom field | label |

Name the test case `<title>` and add the label `<task-slug>` and the case ID
(for example `tc-01`) where the system allows labels, so a test case can be
traced back to its plan.

If the steps cannot be written as structured steps through the available
tools, write them as a numbered list `N. <action> -> <expected result>` into
the description, and record the gap `steps written into description` for
that case. This keeps the content complete and makes the limitation visible.

## Operation notes

- **Zephyr Squad**: test cases are Jira issues, so creating, updating and
  linking them is expected to work with ordinary Jira issue and issue-link
  tools. Test steps, executions and step results live in Zephyr's own API
  and are expected not to be reachable through a plain Jira MCP server.
- **Zephyr Scale**: test cases, test scripts, test cycles and executions are
  Zephyr objects behind Zephyr's own API. A plain Jira MCP server is
  expected not to reach them. They are reachable only if the session has
  Zephyr operations (for example through a server's operation search).
- **Updates**: an update addresses the key recorded in `Zephyr Sync`. Never
  search by title to find a test case to update; titles are not unique.
- **Bugs** (both variants): Jira issues of the configured bug type, linked
  with Jira issue links. The link to an execution depends on the variant.
  A retest links an existing bug to the new execution by its key; it never
  searches for a bug by title.

These notes are expectations, not findings. Replace them with what discovery
and the sandbox calls show.

## Availability

| Operation | Availability | Route | Notes |
| --- | --- | --- | --- |
| `create_or_update_test_case` | `unverified` | to be confirmed by discovery | Squad: Jira issue create and edit; Scale: Zephyr test case operations, if reachable |
| `link_test_case_to_story` | `unverified` | to be confirmed by discovery | Squad: Jira issue link; Scale: Zephyr coverage link, if reachable |
| `create_test_execution` | `unverified` | to be confirmed by discovery | Zephyr API in both variants |
| `set_step_result` | `unverified` | to be confirmed by discovery | Zephyr API in both variants |
| `attach_evidence` | `unverified` | to be confirmed by discovery | Zephyr API in both variants |
| `create_and_link_bug` | `unverified` | to be confirmed by discovery | Jira issue create and link; the execution link depends on the variant; a retest only links an existing bug |
