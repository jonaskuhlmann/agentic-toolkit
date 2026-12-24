---
name: use-task
description: Link this session to a task or project so its name and the task overview show what it works on.
disable-model-invocation: true
---

Link the current session to the task or project the user names, for example `/use-task 47` or `/use-task 47-sessions-zuordnen-tasks-auflisten`.

1. Take the task slug, ticket number or project name from the user's message. If there is none, ask which task or project is meant.
2. Run `bun .agentic-toolkit/bin/task.ts use <slug|number>`. It links this session (`CLAUDE_CODE_SESSION_ID`) and takes the step from the task's `status.json`.
3. If the command exits with 2, show its message. When it lists several matches, ask the user which one is meant and run it again with the full slug.
4. Report the result in one line. Say that the session name follows with the next message only if the command says so; when the user typed `/use-task`, the hook has already set it.

Add `--step <step>` only when the user names a step, for example `--step outline` or `--step "implement p2"`. Add `--session <id>` only when you were given an id.
