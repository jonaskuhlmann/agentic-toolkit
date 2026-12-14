# Next Steps

The test plan is written. It is your plan as the BA: review the test goals, the
cases and the expected results, and change them directly in the file or ask me
to change them. To update the plan in place later, invoke the skill again;
existing case IDs stay unchanged:

```text
/create-test-plan
```

The test cases go to test management only after the leading design artifact of
the task (the PRD, otherwise the design discussion) is confirmed by the team or
a peer. That confirmation releases the timing of the transfer, not the content
of your plan. Once it is confirmed, invoke the skill again and ask for the
transfer; you see a preview before anything is written.

[If a transfer ran in this session, add: the target system and project, the
number of new, changed, link-only and unchanged cases with their keys, and
every gap recorded under `Zephyr Sync`. If the transfer stopped, say why and
who decides next.]

Once the story is deployed to the test system and the cases are transferred,
run the acceptance step by step in chat:

```text
/run-acceptance
```

The BA guide describes the whole test flow. It is installed with this skill at
`create-test-plan/references/ba_guide.md` in the host's skills folder.

---

You can view the full artifact in your local editor: [tasks/{task-slug}/{written-artifact}](tasks/{task-slug}/{written-artifact}).
