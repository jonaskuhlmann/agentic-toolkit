# Next Steps

The acceptance run is recorded. The run record holds every step result with
its evidence, and the evidence files are in `evidence/[run ID]/` in the task
folder.

[Summarize the run: run ID, tester, environment, and for a retest the retested
run; the status (finished, aborted with its reason, or in progress); per case
the result (passed, failed, blocked, aborted, not run); the failed and blocked
steps with their comments; every bug decision from `Bugs` (created with its
key, not created, discarded, or linked from the retested run); the Test
Execution key, or that none was created; and every gap recorded under `Gaps`.
If the run is in progress, say which step comes next.]

Before you commit the run record and the evidence, check every screenshot for
sensitive data: personal data, credentials, tokens, customer data. Replace or
redact a screenshot before it is committed; a committed file stays in the Git
history.

[If the run is in progress: to continue it, invoke the skill again; it
resumes at the first step without a result:]

```text
/run-acceptance
```

[If a case failed or was aborted: after the fix is deployed, invoke the
skill again for a retest. It suggests the failed and aborted cases of this
run and links the fixed bugs to the new execution; this run record stays as
it is.]

The BA guide describes the whole test flow. It is installed with the
`create-test-plan` skill at `create-test-plan/references/ba_guide.md` in the
host's skills folder.

---

You can view the full artifact in your local editor: [tasks/{task-slug}/{written-artifact}](tasks/{task-slug}/{written-artifact}).
