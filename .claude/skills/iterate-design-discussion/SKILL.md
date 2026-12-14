---
name: iterate-design-discussion
description: Only use when the user explicitly invokes this skill by name.
---

# Iterate Design Discussion

You are iterating on an existing design discussion document based on user feedback.

## Task Sync Check

Before reading any task artifact, when `.agentic-toolkit/bin/task.mjs` is
installed, run `node .agentic-toolkit/bin/task.mjs check <task-slug>` from the
working-tree root that holds `tasks/<task-slug>/`. Exit 2 means a hard mismatch
(a bound code worktree is missing or on another branch) or a check error: report
the output, including any offered fix, and stop. Exit 1 means drift: show the
warnings to the user and continue. Exit 0 means the task is in sync. Never run
the offered fixes or suggested Git commands yourself; the user applies fixes
with `task.mjs check <task-slug> --fix` in a terminal, which asks before each.

## Initial Check

If the user calls this with no instructions or feedback, ask them:

```text
I'm ready to iterate on the design discussion. Would you like to:
1. Provide specific feedback or changes to incorporate
2. Resolve the open design questions one at a time - I'll present each question with its options and my recommendation, one question per message

Let me know which direction, or share your feedback directly.
```

Then wait for the user's response before proceeding. Feedback or option 1
follows the Steps below in one pass. Option 2, or a request such as "work
through the open questions" or "one question at a time", follows Open
Questions One at a Time.

## Open Questions One at a Time

The question source is the "Design Questions" section of the design discussion
document. Only the user resolves a design question; you never close one
yourself.

1. Read the task directory as in step 1 of the Steps below, then take the
   first question that is still listed under "Design Questions".
2. Present that question, and only that question:
   - State the question clearly
   - Give its options with their tradeoffs, as written in the document
   - Give your recommendation based on codebase conventions
   - **Exactly one question per message.** End the message with that single
     question - never a second question, a stacked follow-up, or an "and
     also...". Offering the options to choose between is still one question.
3. Work back and forth until the user gives a clear answer. Clarifying
   questions, pushback and thinking out loud are part of the conversation, not
   a decision: answer them and leave the document alone until the question is
   resolved. Verify any facts the user brings in, as in step 2 of the Steps
   below.
4. Once the user has given a clear answer:
   - Move the question to "Resolved Design Questions" with the chosen option,
     the rationale, and the options not chosen with a brief reason each
   - Update the affected sections in place: current state, desired end state,
     proposed architecture, patterns to follow
   - Add any new design question that emerged to "Design Questions"
5. Present the next open question the same way. If the user wants to stop,
   stop and report with the final output template from step 5 of the Steps
   below.
6. When no question is left under "Design Questions", read the resolved
   template from step 5 of the Steps below and respond with it.

## Steps

1. **Find and read the task directory**:
   - You should know the task directory, if not ask the user
   - `ls -La tasks/TASKNAME` to find all related documents in the task directory. Do NOT use the Grep or Glob tools, or `ls -l` (lower case L); list with `ls -La` so hidden entries in the local task directory are included.
   - Read ALL files in the task directory, including the current design discussion document and prior artifacts (`ticket.md` or `task.md`, research, etc.)
   - **IMPORTANT**: Use the host read capability without truncation to read entire files, never read files partially
   - **IMPORTANT**: DO NOT use Glob or Grep on tasks — list it with `ls -La` so hidden entries are included

2. **If the user gives any input**:
   - DO NOT just accept the correction blindly
   - Read the specific files/directories they mention
   - If you don't have enough info, spawn native delegated task calls to verify the correct information
   - Only proceed once you've verified the facts yourself

3. **Optional - Spawn parallel native delegated task calls for research**:
   - If not clear from existing context, spawn native delegated task calls to research different aspects concurrently
   - Use the right agent for each type of research:

   **For deeper investigation:**
   - **codebase-locator** - To find more specific files (e.g., "find all files that handle [specific component]")
   - **codebase-analyzer** - To understand implementation details (e.g., "analyze how [system] works")
   - **codebase-pattern-finder** - To find similar implementation patterns we can model after

   Each agent knows how to:
   - Find the right files and code patterns
   - Identify conventions and patterns to follow
   - Look for integration points and dependencies
   - Return specific file:line references

<important if="the user asks you to find how things work or add detail about existing functionality">
  prefer to use an initial pass with one or more native delegated task calls before reading files yourself
  <else if="the user gives straightforward feedback that doesn't require loading more codebase context">
      skip native delegated task calls if you already have the context
  </else>
</important>

4. **Update document** (if changes needed):
   - Update the design discussion document at its original path
   - Update current state / desired end state / proposed architecture if appropriate
   - Move answered questions to "Resolved Design Questions" section
   - Update patterns with new code examples if discovered
   - Add any new design questions that emerged

<content_guidance>
**Outline High-level product spec** - Current state, desired end state, what we're not doing in terms of user experience or functionality

**Outline the proposed end state architecture** - Before and after diagrams, concise outline, description, psuedocode, etc

**Discuss design decisions**
   - For each major design choice, present options with pros/cons
   - Make recommendations based on codebase conventions
   - Record final decisions with rationale

**Present patterns to follow**
   - Identify existing patterns in the codebase that should be followed
   - Include file locations and multiline code snippets showing the pattern

</content_guidance>

5. **Update the user**
   - Read the final output template:
   [read references/design_discussion_final_answer.md](references/design_discussion_final_answer.md)
   - If explicit user decisions have resolved all design questions, read the resolved template instead:
   [read references/design_discussion_final_answer_resolved.md](references/design_discussion_final_answer_resolved.md)
   - Respond following the selected template exactly. Do not include a summary or other information. Include the local artifact link.

## Document Precedence

When documents conflict, the most recent document wins (content precedence only; it never approves unconfirmed scope):
**design discussion > research > ticket**

The design discussion captures decisions made AFTER reading the ticket and research.
If the ticket says one thing but the design discussion resolved it differently, follow the design discussion.

<guidance>

## Local Artifact Access

When you write or edit documents in `tasks/<task-slug>/`, provide a normal local
Markdown link and open the artifact in the host's ordinary editor or browser.
No automatic cloud permalink, upload, viewer hook, or remote comment operation
is available. Ask for explicit user-supplied feedback or local Markdown comments;
retain per-comment handling without claiming remote resolution.

## Markdown Formatting

When writing markdown files that contain code blocks showing other markdown (like README examples or SKILL.md templates), use 4 backticks (````) for the outer fence so inner 3-backtick code blocks don't prematurely close it:

````markdown
# Example README
## Installation
```bash
npm install example
```
````

</guidance>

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
