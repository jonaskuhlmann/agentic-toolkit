---
task: eng-xxxx-description
type: test-protocol
repo: [current repository]
branch: [current branch name]
sha: [result of git rev-parse HEAD]
---

# Test Protocol: [Title]

<!--
  One file per task with one section per phase, in phase order. Later steps
  parse it, so keep the headings, the status line and the table columns as shown,
  in English; write the content in the language of the plan.

  - A new run of a phase replaces that phase's section and no other.
  - Status line: passed, failed or blocked, start time, duration, and the short
    hash of each commit (with the repository name if there are several), or
    "no commit".
  - Checked by the agent: one row per test of the tester-agent and per command
    of the main session. Result is passed or failed. Evidence is short text: the
    command and what it showed.
  - Open for you: every checkbox reported open, with the reason (real data,
    sign-in or stage), or "none".
  - Deviations from the plan: what the plan expects, what was found and what was
    built instead, or "none".
-->

## Phase [N]: [Phase Title]

[passed | failed | blocked] · [YYYY-MM-DD HH:MM] · [minutes] min · Commit [short hash]

### Checked by the agent

| Test | Expected | Result | Evidence |
|---|---|---|---|
| [test] | [expected] | [passed or failed] | [command and what it showed] |

### Open for you

- [ ] [step] → [expected] ([reason])

### Deviations from the plan

none
