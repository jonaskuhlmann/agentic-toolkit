# Who Runs Which Skill: Scenarios for PO, BA, Tester and Dev

This guide is for product owners (POs), business analysts (BAs), testers and
developers (Devs) who work with the agentic toolkit. It shows who starts which
skill, where it runs, and which route fits a change. The assignment of roles
to skills is a recommended way of working, not a binding team model: the
skills themselves do not check who runs them.

The guide links to the existing documents instead of repeating them: the
toolkit README for setup and the task status, and the BA guide
(`<skills-dir>/create-test-plan/references/ba_guide.md`) for the test flow.

## Principles

### One skill, one artifact; the next command is yours

Every task skill works in the task folder `tasks/<slug>/`. A `create-*` skill
writes one numbered artifact, for example `02-design-discussion-<name>.md` or
`03-prd-<name>.md`, and its final answer names the next command. Nothing runs
on by itself: you start the next skill, usually in a new session. The task
state in `tasks/<slug>/status.json` only moves forward.

### Placeholders: `<slug>` and names

`<slug>` is the name of the task folder under `tasks/`, for example
`KEY-111-order-export`: lowercase kebab-case, led by the ticket ID when the
request names one, either the Jira key or the GitHub issue number
(`32-order-export`). The final answer of `/create-task` names it in the link to
`tasks/<slug>/NN-task.md`.

`<dev>`, and every name after `--assignees`, is a Git user name exactly as
`git config user.name` prints it for that person; separate several names with
commas. A name must not contain a comma, `@`, `<` or `>`. `task.mjs` does not
check that the name belongs to a real person. The sync check
`task.mjs check <slug>` compares the `git config user.name` of the checkout
it runs in with the assignee list, exactly and case-sensitively; if the name
is not in the list, it warns with the list and `(you: <name>)`.

### Create writes, iterate refines in place

A `create-*` skill writes a new artifact. The matching `iterate-*` skill
changes that same file in place instead of adding a new number, so the
artifact always shows the current state and never becomes a log. Use the
iterate skill to change the artifact on purpose and to close its open
questions. Started without feedback, some iterate skills offer a menu; the
table shows which ones walk through open points with exactly one question per
message.

| Artifact | Create skill | Iterate skill | One question per message? |
| --- | --- | --- | --- |
| Research questions | `/create-research-questions`: one pass | `/iterate-research-questions`: your feedback in one pass | no |
| Research | `/create-research`: researches on its own, one follow-up round on open questions | `/iterate-research`: your feedback in one pass | no |
| Design discussion | `/create-design-discussion`: writes every design question as open, with options and a recommendation | `/iterate-design-discussion`: menu; 1 works through your feedback in one pass, 2 resolves the open design questions one at a time | yes, with option 2 |
| PRD | `/create-prd`: interview from problem to success to solution, with a review gate | `/iterate-prd`: menu; 2 "Continue grilling" walks the open decisions | yes |
| Technical design (TDD) | `/create-tech-design`: system design, gate, program design, gate | `/iterate-tech-design`: like `/iterate-prd` | yes |
| Structure outline | `/create-structure-outline`: full draft, then review | `/iterate-structure-outline`: your feedback in one pass | no |
| Plan | `/create-plan`: full draft, then approval | `/iterate-plan`: your feedback in one pass | no |
| Test plan | `/create-test-plan`: draft first, then ask | no iterate skill; run `/create-test-plan` again to update in place | yes |

Only you close a design question. A clear answer moves it to "Resolved Design
Questions" with the choice, the reason and the options not chosen.

### Where you work: Documentation Repo vs. code worktree

In a Documentation Repo, all artifacts before implementation, the test plan
and acceptance live in the Documentation Repo's checkout. Code changes happen
only in the code worktrees `worktrees/<repository>/<slug>/`, opened with
`node .agentic-toolkit/bin/task.mjs start <slug>`. In a single repository,
the task folder and the code share the repository or its task worktree. The
README sections "Documentation Repo" and "Two Kinds of Sessions" describe the
details.

### Agents prepare, people decide

No artifact, recommendation or green check approves anything. A design
question is closed only by your answer, a PRD is confirmed by the PO, test
results are judged by the person who runs acceptance, and commits and pull
requests need their own approval.

Record a confirmation as a short note in the confirmed artifact, with name,
date and what was confirmed, for example "Confirmed by anna (PO) on
2026-11-24: design discussion, all questions resolved." A confirmation in the
chat is an allowed alternative. No skill writes this note for you. The
transfer in `/create-test-plan` asks the BA which peer confirmed which
artifact and when, and records the answer as the `- gate:` line of the test
plan; the note gives that answer.

### Nobody is notified

The toolkit sends no notification. No skill and no `task.mjs` command tells
anyone that a task was handed over, test cases were transferred or a build was
deployed. The person who hands over tells the recipient directly. The
recipient can check the assignees and the last change with
`node .agentic-toolkit/bin/task.mjs status <slug>`; the warning of the sync
check appears only when that person starts a task skill.

## Roles

| Role | What the role does in this guide |
| --- | --- |
| Product Owner (PO) | Decides on the business side; confirms the PRD or the design discussion before Dev takes over |
| Business Analyst (BA) | Captures the change, runs the analysis and the business clarification, owns the test plan |
| Tester | Runs acceptance with `/run-acceptance`; in many teams the BA takes this role (the `tester` field of the run record) |
| Developer (Dev) | Reviews the research, writes the technical design, the outline or plan, implements and opens the pull request |

Some teams use draft role names for the same functions: BA as Intent
Engineer, Dev as Technical Engineer, Tester as Test Engineer. This guide keeps
the four names above.

## Who Runs Which Skill

**runs** starts the skill and works through it, **confirms** decides on the
result, **contributes** reviews or answers questions. "Documentation Repo"
means the repository with the task folder: the Documentation Repo in a team
workspace, otherwise the repository itself.

| Step and skills | PO | BA | Tester | Dev | Where |
| --- | --- | --- | --- | --- | --- |
| Capture the task: `/create-task` | contributes | runs | | | Documentation Repo |
| Research today's system (complex route): `/create-research-questions`, `/create-research`, `/iterate-research` | | runs | | contributes (reviews) | Documentation Repo |
| Design discussion (simple route): `/create-design-discussion`, `/iterate-design-discussion` | confirms | runs | contributes | contributes | Documentation Repo |
| PRD (complex route): `/create-prd`, `/iterate-prd` | confirms | runs | contributes | contributes | Documentation Repo |
| Test plan and transfer: `/create-test-plan` | | runs | contributes | | Documentation Repo |
| Technical design (complex route): `/create-tech-design`, `/iterate-tech-design` | | contributes | | runs | Documentation Repo |
| Outline or plan: `/create-structure-outline`, `/iterate-structure-outline`, `/create-plan`, `/iterate-plan` | | | | runs | Documentation Repo |
| Implementation: `task.mjs start`, `/implement-outline`, `/implement-plan`, `/iterate-implementation` | | | | runs | code worktree |
| Pull request and commit: `/describe-pr`, `/ci-commit` | | | contributes | runs | code worktree |
| Acceptance and retest: `/run-acceptance` | | runs (when the BA tests) | runs | | Documentation Repo |

## Choosing a Route

Pick the route when the task is captured. `/create-task` does not choose it
for you; its final answer leaves the next step open.

| Signal | Route | First skill after `/create-task` |
| --- | --- | --- |
| The solution is clear, one system is affected, no business question is open | Simple: design discussion | `/create-design-discussion` |
| Benefit or requirements are unclear, several systems or user groups are affected, or today's behavior is unknown | Complex: research and PRD | `/create-research-questions` |

The research describes how the system behaves today; it does not state
benefit or business requirements. Those are worked out in the PRD.

> **Dev-only changes.** A purely technical change without a business
> question does not need either route: Dev captures the task, writes a plan
> with `/create-plan` and implements it. PO, BA and tester are not involved.

Both routes and their handover points:

```mermaid
flowchart TD
  T["/create-task (BA)"] --> R{"Route?"}
  R -->|simple| DD["/create-design-discussion (BA)"]
  DD --> IDD["/iterate-design-discussion (BA, open questions)"]
  IDD --> H1(["Handover: design discussion resolved, PO confirms"])
  R -->|complex| RQ["/create-research-questions, /create-research (BA, Dev reviews)"]
  RQ --> PRD["/create-prd (BA)"]
  PRD --> IPRD["/iterate-prd (BA, one question per message)"]
  IPRD --> H2(["Handover: PRD resolved, PO confirms"])
  H2 --> TDD["/create-tech-design (Dev)"]
  H1 --> SO["/create-structure-outline (Dev)"]
  TDD --> SO
  SO --> IMPL["Implementation (Dev, code worktree)"]
  IMPL --> PR["/describe-pr (Dev)"]
  DD -.-> TP["/create-test-plan (BA)"]
  PRD -.-> TP
  H1 -.->|gate| TP2["Transfer to test management (BA)"]
  H2 -.->|gate| TP2
  PR -.->|deployed to the test system| RA["/run-acceptance (Tester or BA)"]
```

## Scenarios

The scenarios follow one example each, step by step, with the commands each
role types. Both routes end in the same two steps, described once after
Scenario B: [Handing over to Dev](#handing-over-to-dev) and the
[implementation path by setup](#implementation-path-by-setup). Scenario C runs
alongside both routes; Scenario D follows a failed acceptance.

### Scenario A: Simple change

**Example: "Add a field to the order export."** The solution is clear and only
the export is affected, so the BA picks the simple route. The BA works in the
Documentation Repo; Dev takes over once the design discussion is resolved and
confirmed.

```mermaid
sequenceDiagram
  participant BA
  participant PO
  participant Dev
  BA->>BA: /create-task
  BA->>BA: /create-design-discussion
  BA->>BA: /iterate-design-discussion, option 2 (one question at a time)
  PO-->>BA: confirms the design discussion
  BA->>Dev: task.mjs status <slug> --assignees <dev>
  Dev->>Dev: /create-structure-outline, then implementation
```

| Step | Who | What you type | What happens |
| --- | --- | --- | --- |
| 1 | BA | `/create-task` | Captures the request and its sources in `tasks/<slug>/`. |
| 2 | BA | `/create-design-discussion` | Writes current state, desired end state and every design question as open, with options and a recommendation. |
| 3 | BA | `/iterate-design-discussion`, then `2` | Presents the first open question with its options and the recommendation, one question per message. Your clear answer moves it to "Resolved Design Questions" and updates the affected sections; then the next question follows. Ask the PO or Dev when a question needs them. |
| 4 | BA | (still in step 3) | When no open question is left, the final answer names `/create-structure-outline` as the next command. |
| 5 | PO | reads the design discussion | Confirms it with a short note in the design discussion: name, date and what was confirmed; see [Agents prepare, people decide](#agents-prepare-people-decide). |
| 6 | BA | `node .agentic-toolkit/bin/task.mjs status <slug> --assignees <dev>` | Hands the task to Dev. The change of assignees is recorded in the history of `tasks/<slug>/status.json`. Then tell Dev directly; nobody is notified. The transfer of the test cases (Scenario C, step 3) is independent; either order works. |
| 7 | Dev | `/create-structure-outline` | Writes the outline in a new session. |
| 8 | Dev | implementation | In a single repository, `/implement-outline`, then `/describe-pr`. In a documentation workspace, `/create-plan`, `node .agentic-toolkit/bin/task.mjs start <slug>`, `/implement-plan` in the code worktree, then `/describe-pr`. See [Implementation path by setup](#implementation-path-by-setup). |

If you have feedback instead of open questions, choose `1` in step 3 or give
the feedback directly: the skill works through it in one pass. The BA can
start the test plan while the design discussion is written; Scenario C shows
where it fits.

### Scenario B: Complex change

**Example: "A new export channel."** Orders shall also go to a partner system.
The benefit is not settled, several systems are affected and nobody knows
exactly how today's export works, so the BA picks the complex route. The BA
works in the Documentation Repo; Dev reviews the research and takes over once
the PRD is resolved and confirmed.

The route keeps two things apart:

| Artifact | Who | What it contains |
| --- | --- | --- |
| Research | BA runs it; Dev reviews the result | How the system behaves today, what already exists, where the change takes effect. No benefit, no requirements, no recommendation. |
| PRD | BA runs it; PO decides | Problem, benefit, success measure and the business solution. |

```mermaid
sequenceDiagram
  participant BA
  participant PO
  participant Dev
  BA->>BA: /create-task
  BA->>BA: /create-research-questions, then /create-research
  Dev-->>BA: reviews the research
  BA->>BA: /create-prd
  BA->>BA: /iterate-prd, option 2 (one question per message)
  PO-->>BA: confirms the PRD
  BA->>Dev: task.mjs status <slug> --assignees <dev>
  Dev->>Dev: /create-tech-design, /create-structure-outline, then implementation
```

| Step | Who | What you type | What happens |
| --- | --- | --- | --- |
| 1 | BA | `/create-task` | Captures the request and its sources in `tasks/<slug>/`. |
| 2 | BA | `/create-research-questions` | Writes the questions the research answers about today's system. You do not need to answer them. |
| 3 | BA | `/create-research` | Researches on its own in a new session and documents today's behavior. Its final answer names `/create-design-discussion`; on the complex route you continue with step 5 instead. |
| 4 | Dev | reads the research | Reviews the technical findings before the PRD builds on them. The BA works Dev's corrections in with `/iterate-research`. |
| 5 | BA | `/create-prd` | Interviews you from the problem to the benefit and the success measure, then to the solution, one question per message, with a review gate. Ask the PO when a business question needs a decision. |
| 6 | BA | `/iterate-prd`, then `2` ("Continue grilling the solution") | Walks the solution details that are still open, one decision per message, with options and a recommendation, and builds each answer into the PRD. When nothing is open, the final answer names `/create-tech-design`. |
| 7 | PO | reads the PRD | Confirms it with a short note in the PRD: name, date and what was confirmed; see [Agents prepare, people decide](#agents-prepare-people-decide). |
| 8 | BA | `node .agentic-toolkit/bin/task.mjs status <slug> --assignees <dev>` | Hands the task to Dev and tells Dev directly; see [Handing over to Dev](#handing-over-to-dev). The transfer of the test cases (Scenario C, step 3) is independent; either order works. |
| 9 | Dev | `/create-tech-design` | Writes the technical design in a new session: system design, gate, program design, gate. Its final answer names `/create-structure-outline`. |
| 10 | Dev | `/create-structure-outline` | Writes the outline. |
| 11 | Dev | implementation | Follows the [implementation path by setup](#implementation-path-by-setup). |

The BA can start the test plan while the PRD is written; Scenario C shows
where it fits.

### Handing over to Dev

Both routes hand the task from the business side to Dev at the same point:
the leading artifact, the design discussion or the PRD, has no open question
left.

1. The PO, or a peer the team names for it, confirms the artifact. No skill
   records this: write a short note in the artifact with name, date and what
   was confirmed, or confirm in the chat.
2. The BA hands over in the Documentation Repo's checkout:

   ```text
   node .agentic-toolkit/bin/task.mjs status <slug> --assignees <dev>
   ```

   `<dev>` is the Git user name of the developer; see
   [Placeholders](#placeholders-slug-and-names). The command replaces the
   assignee list and adds an entry to the history in
   `tasks/<slug>/status.json`, for example `assignees anna -> ben` with the
   date and the person who ran it.
3. The BA tells Dev directly that the task is theirs; the toolkit sends no
   notification. Dev checks with
   `node .agentic-toolkit/bin/task.mjs status <slug>`, which shows the current
   assignees and the last change.

The task state stays where it is; the handover only changes who works on the
task. Every task skill starts with the sync check
`node .agentic-toolkit/bin/task.mjs check <slug>`, which warns when you are
not an assignee. Dev sees this only when starting a skill on the task, and
the BA sees that it is no longer theirs.

The handover and the transfer of the test cases
([Scenario C](#scenario-c-test-and-acceptance), step 3) both need only the
confirmation and do not depend on each other; either order works. The
transfer does not check the assignees. After the handover, the sync check of
`/create-test-plan` warns the BA that they are no longer an assignee, and the
skill continues.

### Implementation path by setup

Dev takes the path that matches the setup. Both start with the structure
outline.

| Setup | Path | Where |
| --- | --- | --- |
| Single repository | `/create-structure-outline`, optionally `/setup-worktree`, `/implement-outline`, `/describe-pr` | the repository or its task worktree |
| Documentation workspace | `/create-structure-outline`, `/create-plan`, `node .agentic-toolkit/bin/task.mjs start <slug>`, `/implement-plan`, `/describe-pr` | plan in the Documentation Repo, code in the code worktree |

In a documentation workspace, `task.mjs start` reads only the plan
(`NN-plan-<name>.md`), not the outline, so the plan step is needed there. It
opens the implementation session in the code worktrees of the plan's current
phase; the README section "Two Kinds of Sessions" describes it.

### Scenario C: Test and acceptance

**Example: the order export field from Scenario A.** The test flow runs
alongside both routes. The
[BA guide](../core/skills/create-test-plan/references/ba_guide.md) describes
every step in detail, installed with the skill at
`<skills-dir>/create-test-plan/references/ba_guide.md`; this scenario only
shows where the steps fit into the two routes and who runs them.

```mermaid
sequenceDiagram
  participant BA
  participant PO
  participant Dev
  participant Tester
  BA->>BA: /create-test-plan (while the design discussion or PRD is written)
  PO-->>BA: confirms the design discussion or PRD
  BA->>BA: /create-test-plan, transfer the test cases
  Dev->>Tester: deploys to the test system
  Tester->>Tester: /run-acceptance, one step at a time
  Tester-->>Dev: confirmed bug for a failed step (Scenario D)
```

| Step | Who | What you type | What happens |
| --- | --- | --- | --- |
| 1 | BA | `/create-test-plan` | Starts as soon as the task has a design discussion or a PRD, while that artifact is still written. Writes `tasks/<slug>/NN-test-plan-<description>.md` with test goals, scope and test cases. Rerun it to update the plan in place. |
| 2 | PO | reads the design discussion or PRD | Confirms it, as in [Handing over to Dev](#handing-over-to-dev). The same confirmation is the gate for the transfer: it releases the timing, not the content of the test plan. |
| 3 | BA | `/create-test-plan transfer the test cases` | Shows a preview of the cases for test management (first Zephyr) and writes them only after you confirm it. The mapping goes into the plan's `Zephyr Sync` section. Independent of the handover to Dev; either order works. Then tell the tester directly that the cases are transferred. |
| 4 | Dev | deploys to the test system | Outside the toolkit; tell the tester directly which build is deployed on which environment. Nobody is notified otherwise. |
| 5 | Tester | `/run-acceptance` | Asks who tests, against which environment and build, and which cases to run. Then it shows one step at a time; you give `passed`, `failed` or `blocked` and a screenshot. Each result goes right away into `tasks/<slug>/NN-test-run-<run-id>.md` and the Test Execution. The task state moves to `acceptance`. |
| 6 | Tester | (still in step 5) | A failed step leads to a bug proposal. Only the proposal you confirm creates a Jira bug, linked to the story and the execution. Then you continue or abort the run. |
| 7 | Tester | (still in step 5) | At the end, check every screenshot in `evidence/<run-id>/` for sensitive data: personal data, credentials, tokens, customer data. Replace or redact such a screenshot before the run record and the evidence are committed; a committed file stays in the Git history. |

**Tester variant.** In many teams the BA runs acceptance; then the BA is the
tester in steps 5 to 7. With a dedicated tester, the BA keeps steps 1 and 3,
and the tester runs `/run-acceptance` in the Documentation Repo's checkout.
The skill addresses the person who tests as "the BA"; the tester answers in
that role. Its first setup question asks who runs the acceptance, as a name
or Jira user the way the team writes it; the tester gives their own name
there, or names it when starting the skill. That answer goes into the run
record's `tester` field.

A case changed in the plan after its transfer is not runnable until the BA
transfers the plan again. A retest after a fix is always a new run; Scenario D
shows it.

### Scenario D: Rework after acceptance

**Example: a step of the order export test fails.** The tester confirmed a bug
in Scenario C. Dev fixes it in the implementation, and the tester retests.

```mermaid
sequenceDiagram
  participant Tester
  participant Dev
  participant BA
  Tester->>Dev: confirmed Jira bug, run record with the failed step
  Dev->>Dev: /iterate-implementation
  Dev->>Dev: /describe-pr, deploys the fix to the test system
  Tester->>Tester: /run-acceptance (retest, a new run)
  BA-->>Tester: corrects the test plan if the expected result was wrong
```

| Step | Who | What you type | What happens |
| --- | --- | --- | --- |
| 1 | Tester | (in `/run-acceptance`) | Confirms the bug proposal for the failed step. The bug in Jira and the `Bugs` section of the run record name the case, the step, the expected and the actual result. |
| 2 | Dev | `/iterate-implementation` | Runs where the implementation ran: the repository or its task worktree, or the code worktree in a documentation workspace. Give it the bug and the failed step as feedback. It reads the plan or outline and the changes so far, clarifies the fix with you, applies it, and runs the tests. |
| 3 | Dev | `/describe-pr`, then deploys | Describes the fix for the pull request; then Dev deploys it to the test system outside the toolkit. Commits and the pull request need their own approval. |
| 4 | Tester | `/run-acceptance` | Suggests the failed and aborted cases of the last run. You add or drop cases, and name the bugs that are fixed; the skill links them to the new Test Execution. The new run record names the retested run in `retest_of`. |

Earlier run records stay unchanged, so the history of runs stays visible. The
task state stays at `acceptance`; it never moves back. If the failed step
shows that the test case itself was wrong, not the implementation, the BA
corrects the case with `/create-test-plan` and transfers it again before the
retest.

## Role Cards

One card per role: your steps, your skills, where you run them, to whom you
hand over and what you confirm. "Documentation Repo" and "code worktree" have
the meaning of the [Who Runs Which Skill](#who-runs-which-skill) table;
`<slug>` and `<dev>` are explained under
[Placeholders](#placeholders-slug-and-names). The toolkit notifies nobody;
"tell directly" means in the team's usual channel.

### Product Owner (PO)

You decide on the business side. You do not run a skill yourself; the BA asks
you when a question needs your decision.

| When | Step | Skill | Where |
| --- | --- | --- | --- |
| A change request arrives | Give the BA the business context | none; the BA runs `/create-task` | Documentation Repo |
| Simple route, a design question needs a business decision | Answer it | none; the BA runs `/iterate-design-discussion` | Documentation Repo |
| Complex route, the PRD asks for problem, benefit or success measure | Decide them | none; the BA runs `/create-prd` and `/iterate-prd` | Documentation Repo |
| The design discussion or PRD has no open question | Confirm it with a short note in the artifact: name, date, what you confirmed (chat is allowed) | none | Documentation Repo |

You hand over to: the BA, with your confirmation; the BA then hands the task
to Dev.

You confirm: the design discussion on the simple route, the PRD on the complex
route. Your confirmation also releases the transfer of the test cases.

### Business Analyst (BA)

You capture the change, run the analysis and the business clarification, and
own the test plan.

| When | Step | Skill | Where |
| --- | --- | --- | --- |
| A change request arrives | Capture the task and choose the route | `/create-task` | Documentation Repo |
| Simple route | Write the design discussion and resolve its questions | `/create-design-discussion`, `/iterate-design-discussion` | Documentation Repo |
| Complex route, today's behavior is unknown | Research today's system; work in Dev's review | `/create-research-questions`, `/create-research`, `/iterate-research` | Documentation Repo |
| Complex route, research reviewed | Write the PRD and resolve its open decisions | `/create-prd`, `/iterate-prd` | Documentation Repo |
| While the design discussion or PRD is written | Write the test plan | `/create-test-plan` | Documentation Repo |
| The PO confirmed the leading artifact; handover and transfer in either order | Hand over to Dev | `node .agentic-toolkit/bin/task.mjs status <slug> --assignees <dev>` | Documentation Repo |
| After the handover | Tell Dev directly that the task is theirs; nobody is notified | none | outside the toolkit |
| The PO confirmed the leading artifact; handover and transfer in either order | Transfer the test cases; name who confirmed which artifact and when | `/create-test-plan` | Documentation Repo |
| After the transfer, when someone else tests | Tell the tester directly that the cases are transferred | none | outside the toolkit |
| Deployed to the test system, when you test yourself | Run acceptance and retests | `/run-acceptance` | Documentation Repo |

You hand over to: Dev, with `task.mjs status <slug> --assignees <dev>`; and to
the tester, once the cases are transferred, when someone else runs
acceptance.

You confirm: the content of the test plan and the transfer preview; when you
run acceptance, every step result and every bug proposal.

### Tester

You run acceptance. In many teams the BA takes this role; then the BA card
applies as well.

| When | Step | Skill | Where |
| --- | --- | --- | --- |
| The BA writes the test plan | Review the test cases with the BA | none; the BA runs `/create-test-plan` | Documentation Repo |
| Before a run | Wait until the BA tells you the cases are transferred and Dev tells you which build is deployed; nobody is notified otherwise | none | outside the toolkit |
| Deployed to the test system and cases transferred | Run acceptance, one step at a time; give your own name when the skill asks who tests | `/run-acceptance` | Documentation Repo |
| A step failed | Confirm, edit or discard the bug proposal; continue or abort the run | `/run-acceptance` | Documentation Repo |
| The fix is deployed | Retest the failed and aborted cases as a new run | `/run-acceptance` | Documentation Repo |
| Before the run record is committed | Check every screenshot for personal data, credentials, tokens and customer data; replace or redact it before the commit | none | Documentation Repo |

You hand over to: Dev, with each confirmed Jira bug; the BA and the PO read
the result in the run record.

You confirm: every step result, every bug proposal, and in a retest which bugs
are fixed.

### Developer (Dev)

You review the research, write the technical design, the outline or plan,
implement, and open the pull request.

| When | Step | Skill | Where |
| --- | --- | --- | --- |
| Complex route, the research is written | Review it; the BA works in your corrections | none; the BA runs `/iterate-research` | Documentation Repo |
| The BA tells you the task is yours | Check the assignees and the last change | `node .agentic-toolkit/bin/task.mjs status <slug>` | Documentation Repo |
| Complex route, the task is assigned to you | Write the technical design | `/create-tech-design`, `/iterate-tech-design` | Documentation Repo |
| Design discussion or technical design resolved | Write the structure outline | `/create-structure-outline`, `/iterate-structure-outline` | Documentation Repo |
| Documentation workspace, outline written | Write the plan and open the code worktree | `/create-plan`, `node .agentic-toolkit/bin/task.mjs start <slug>` | Documentation Repo |
| Outline or plan ready | Implement | `/implement-outline` or `/implement-plan` | code worktree |
| Implemented | Open the pull request and commit | `/describe-pr`, `/ci-commit` | code worktree |
| The change or the fix is deployed to the test system | Tell the tester directly which build is deployed on which environment; nobody is notified | none | outside the toolkit |
| Acceptance found a bug | Fix it | `/iterate-implementation` | code worktree |
| Dev-only change | Capture, plan and implement without PO, BA or tester | `/create-task`, `/create-plan`, `/implement-plan` | Documentation Repo, then code worktree |

You hand over to: the tester, when the change or the fix is deployed to the
test system.

You confirm: the technical design, the outline and the plan, each with a
short note in the artifact as in
[Agents prepare, people decide](#agents-prepare-people-decide); commits and
pull requests need their own approval.

## Known Limits

These are gaps between the toolkit and this guide that are known and not
fixed yet. Each one is a candidate for a follow-up task.

- **No route suggestion.** `/create-task` does not suggest the simple or the
  complex route; its final answer leaves the next step open. Follow-up task
  candidate.
- **No role hints in final answers.** The final answers of the skills name the
  next command but not the role that runs it; this guide and the handover
  carry that information. Follow-up task candidate.
- **One state for two artifacts.** The task status shows the phase, not which
  role is next. Both the design discussion and the PRD set the state
  `design`. Follow-up task candidate.
- **Research without business value.** `/create-research` describes today's
  system only; its final answer names `/create-design-discussion`, also on the
  complex route. Benefit and business requirements are worked out in the PRD.
  Follow-up task candidate.
- **Zephyr operations are unverified.** The Zephyr adapter marks all its
  test-management operations as `unverified` until the team's first discovery
  or transfer; a run against a real Zephyr instance is not documented yet.
  Follow-up task candidate.
- **No notification.** Neither the skills nor `task.mjs` notify anyone of a
  handover, a transfer or a deployment; people tell each other directly.
  Follow-up task candidate.
- **No separate tester in `/run-acceptance`.** The skill addresses the person
  who tests as the BA, and the run record template describes `tester` as the
  BA who runs the acceptance. The `tester` field holds whatever name the
  person gives; the skill does not compare it with a Git user name or the
  assignees. Follow-up task candidate.
- **Screenshots reach test management before the check.** `/run-acceptance`
  attaches each screenshot to the Test Execution right after its step, but
  reminds you to check for sensitive data only at the end, before the commit.
  During the run it asks for a redacted screenshot only when one shows
  credentials, tokens or personal access data. The skill does not define how to
  remove or replace an attachment already in test management. Follow-up task
  candidate.
