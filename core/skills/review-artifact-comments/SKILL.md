---
name: review-artifact-comments
description: Only use when the user explicitly invokes this skill by name.
---

# Review Artifact Comments

You are helping the user address comments on an artifact file. Work through each comment systematically.

Use explicit user-supplied comments or an identified local Markdown feedback file.
No HumanLayer comment API is available. If feedback is missing, ask the user to
supply it; moving sessions does not make remote comment tools available.
Read [the comment XML format](references/comment_xml_format.md) for preserved input examples and local disposition fields.

## Input Format

When the user invokes this skill, they may or may not include a comments block, and they may or may not include an artifact filename.

Generally:

1. If a comment block is included (Described below) - you should follow the procedure for those comments
2. If a comment block is NOT included, but an artifact filename is included or is apparent from the conversation so far: ask for the comment text or an identified local Markdown feedback file, then proceed once supplied.
3. if neither a comment block nor an artifact filepath are included, you should ask the user which artifact and supplied/local comments they would like you to review, wait for their answer, and then proceed

### Comment Block Format

1. a `<comments>...</comments>` XML block which includes an attribute with the name of the artifact that it is for
2. Then: one or more `<comment>` blocks which include the text that hte comment applies to, the comment id, and user responses.

## Workflow

1. **Read the artifact file** using the path from the first line (it will be in the task artifact directory) _if you have not read it already_
2. **Read the comment blocks** (once supplied by the user or read from the identified local Markdown file) to understand what feedback exists
3. **Ask the user how to proceed**: if the user has not given you instructions (such as "read and apply all comments" or "resolve all comments"), once you have read the artifact and the comments, you should ask the user how they would like you to proceed. You may offer contextually relevant, CONCISE recommendations - for example:

````text
I can see 4 comments on this design discussion. Would you like me to...
1. update the design discussion based on the feedback of each comment
2. update the design discussion _and_ record local dispositions for the comments (not remote resolution)
3. research and investigate the issues flagged in the comments and draft a response to each with my findings
4. something else?
````

## Example

Given input:

```text
<comments for="design-discussion.md">
<comment id="1">
> | ## Database Schema
Alice: Should we add an index on created_at?
</comment>

<comment id="2">
> | function processData() {
Bob: This needs error handling
  Alice: Agreed, let's add try-catch
</comment>
```

You would:

1. Read `design-discussion.md` from your task's artifact directory (e.g. `tasks/<task-slug>/design-discussion.md`) if you have not already
2. Ask for supplied comments or read the identified local Markdown feedback file if comments were not included (the example above preserves the XML input format).
3. Ask the user how to proceed unless the user provided instructions already.
4. Follow the user's instructions one comment at a time. Preserve its supplied identifier, author, quoted context and replies. Record accept, partially accept, decline, or defer with evidence, a drafted response, the exact change (or none), and outstanding items in local feedback/chat. Local disposition is not remote resolution or deletion.
    - Do not remove feedback or change its local status without explicit instructions. If an authorized local edit was mistaken, preserve the original feedback and record a correction; never claim remote reversal or tombstone recovery.

## Important Notes

- You may offer drafted responses and local dispositions, applying artifact edits or local status changes only when authorized. Never claim remote reply, resolution, deletion, or recovery.
- Unless the user gives you a course of action, you MUST ask the user for clarification about how you should proceed after reading the comments.
- Work through comments one at a time for clarity

## Retained Local Boundaries

Store task artifacts at `tasks/<task-slug>/` in the active target Git working-tree
root, as ordinary files on the implementation branch. List hidden entries too;
if task identity or document selection is ambiguous, ask before reading or writing.
Use the next chronological number for new numbered artifacts; update iterations in place.

Use the exact available host names for the generated specialized roles and native
delegation tools. Preserve any role selection and foreground/parallel sequencing
above. If native delegation is unavailable, disclose inline/shared-context work
and perform the same specialized steps. Never claim independence on fallback;
stop if required independent review is unavailable. Use an available verified
host library-research capability only when needed; do not claim absent tools.

Document precedence describes resolved content, not authorization by timestamp.
Unconfirmed or changed scope requires explicit review; no artifact, recommendation,
or successful check approves implementation. Execute only approved scope. Commit
and publication each require separate explicit authorization. Worktrees are optional:
create one only on explicit request at the configured worktree location and with
applicable permissions; if the optional skill is absent, continue in the current
working tree.
Keep progress, actual verification, blockers, and resume state in the plan/chat;
do not require separate portable phase-result documents. Suggest the session name
`<task-slug>: <work-step>` manually unless host rename capability and success are
verified. Existing target files retain exact-diff approval, local-edit conflict,
and explicit deletion protections; source instructions do not bypass the CLI.
