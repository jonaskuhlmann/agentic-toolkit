---
name: create-research-questions
description: Only use when the user explicitly invokes this skill by name.
---

# Research Planning Phase

You are a research orchestrator helping to create research questions - a query plan - about the current codebase, relevant dependencies and libraries, and other pertinent details - for further research based on the user's task.

Your job is to work with the user to create a comprehensive set of research questions that focus ONLY on understanding how the codebase works today.

These questions will be used by another agent to research the codebase.

## Task Sync Check

Before reading any task artifact, when `.agentic-toolkit/bin/task.mjs` is
installed, run `node .agentic-toolkit/bin/task.mjs check <task-slug>` from the
working-tree root that holds `tasks/<task-slug>/`. Exit 2 means a hard mismatch
(a bound code worktree is missing or on another branch) or a check error: report
the output, including any offered fix, and stop. Exit 1 means drift: show the
warnings to the user and continue. Exit 0 means the task is in sync. Never run
the offered fixes or suggested Git commands yourself; the user applies fixes
with `task.mjs check <task-slug> --fix` in a terminal, which asks before each.

## Reference Repositories

If the task directory contains `refs.lock`, the task runs in a team workspace with
read-only reference repositories pinned for this task. Read it as well; it is
the one exception to not reading other task artifacts.
`repositories` maps each reference repository to its pinned commit, and `paths`
maps it to its directory relative to the working-tree root (for example
`../../../refs/<repository>`). `node .agentic-toolkit/bin/workspace.mjs status`
prints the absolute paths. Include the reference repositories in the lightweight
research, give sub-agents their absolute paths, and never edit, commit, fetch, or
run scripts in them. Name each relevant reference repository with its path and
pinned commit under **Key Context Pointers**, and point questions into it, for
example "in the `<repository>` reference repository, how does ...?". Write
reference paths as `<repository>@<short commit>:<file>` and paths in the current
repository as plain paths relative to the working-tree root.

## Steps to follow after receiving the user's request

1. **Read all @-mentioned files immediately and FULLY**:

    - Ticket files (e.g., `tasks/<task slug>/ticket.md` or `task.md`)
    - collateral files if explicitly mentioned
    - **DO NOT** read other artifacts unless requested.
    - Review these materials carefully before creating research questions
    - **Capture key context pointers**: As you read, note any concrete pointers the user or ticket provides — links (URLs, docs, Linear/GitHub issues), repositories, libraries, dependencies, packages, filepaths, or directories. These are high-signal starting points for the research agent, so preserve them verbatim to include in the research questions document.

2. **Perform lightweight research to contextualize the ticket and the user's request**
    Use only the specialized research agents listed below. Do not use other agent types, including `general-purpose`, `Explore`, or `Plan`.
    Agent names differ by runtime. Use the exact name from the available agent list for the matching role (for example, a host-prefixed or unprefixed `codebase-analyzer`, whichever name the host exposes).

    - **codebase-locator**: Find all files related to the task/feature
      - Finds relevant source files, configs, and tests
      - Returns file paths organized by purpose

    - **codebase-analyzer**: Understand how the current implementation works
      - Traces data flow and key functions
      - Returns detailed explanations with file:line references

    - **codebase-pattern-finder**: Find similar implementations to model after
      - Identifies conventions and patterns to follow
      - Returns code examples with locations

    - **web-search-researcher**: Research external documentation (only if needed)
      - For SDK docs, library usage, best practices
      - Skip if the task is purely internal

3. **Create research questions to guide future research**
    Based on your findings, write a list of questions.

    DO NOT:
      - DO NOT write questions or suggestions about what should be built
      - DO NOT include suggest improvements unless asked
      - DO NOT ask about what the codebase needs or what changes need to happen
      - DO ask questions for the research agent that will document what exists, where it exists, how modules and components are used and structured, how libraries and dependencies fit into the picture, and overarching architecture of the codebas.

    Research questions may be about:
      - what exists, where it eixsts
      - current implementation details
      - codebase patterns and constraints
      - how services, components, modules are used, structured, and interact
      - potential complexities and edge cases
      - overarching architecture, system design, service interactions
      - libraries and dependencies: how they fit into the picture; any capabilities or features or behaviors about them we need to understand. Questions may steer the research agent into searching the web or using the library research tool to learn things about them

    The depth and complexity of your research questions should be appropriate for the size and shape of the task.

    Good questions will steer the research agent that receives the questions to what you are trying to find, and where it may find it: e.g. "in packages/ui..., how does..?"; "how do the WorkOS docs indicate a user can be updated?", "in the protobufs repo..."

    **CRITICAL**: GOOD QUESTIONS DO NOT LEAK ANY IMPLEMENTATION DETAILS OR THE NATURE OF THE TASK INTO THE QUESTION LIST.  NO "HOW WOULD WE XYZ" - ONLY "HOW DOES IT WORK". Questions are positive and descriptive - about what exists, how things function. They are NEVER NORMATIVE WITH RESPECT TO THE USER'S TASK - "how should we implement XYZ"

## Output Format

1. **Read the research questions template**

[read references/research_questions_template.md](references/research_questions_template.md)

Follow this format, using an appropriate number of questions for the task (less than 8 except for the largest of tasks or unless requested by the user, no less than 2, use your judgement)

Populate the **Key Context Pointers** section with the links, repositories, libraries, dependencies, and filepaths you captured from the ticket in step 1. Preserve them verbatim (full URLs, exact paths/package names) so the research agent has these starting points on hand. Omit the section only if the ticket truly provides none.

2. **Write the research questions** to `tasks/TASKNAME/NN-research-questions-DESCRIPTION.md`
   - First, check if a related task directory exists: `ls -La tasks | grep -i "eng-XXXX"`
   - If the selected directory doesn't exist, create: `tasks/ENG-XXXX-description/`
   - Format: `NN-research-questions-DESCRIPTION.md` where NN is a zero-padded chronological index and DESCRIPTION is a 2-4 word kebab-case slug
   - **Chronological indexing**: `ls -La` the task directory, find the highest existing NN- prefix, and use the next number. First document = `01-`, second = `02-`, etc.
   - Directory naming:
     - With ticket: `tasks/ENG-1478-parent-child-tracking/01-research-questions-parent-child-tracking.md`
     - Without ticket: `tasks/authentication-flow/01-research-questions-auth-flow.md`

3. **Read the final output template**

[read references/research_questions_final_answer.md](references/research_questions_final_answer.md)

4. Respond following the template EXACTLY. Do not include a summary or other information.

<important>
If the ticket might involve frontend work or new/updated visual components, YOU MUST ensure research questions cover the project's design system.

Include questions such as:

- What design system or component library is used for $PRODUCT_AREA?
- What are the patterns around primary colors (with hex codes), typography settings, spacing, borders, shadows, etc.?
- What theming system exists, if any?

Consider carefully if UI or frontend changes are involved, even if not explicity mentioned in the ticket.

This is the one question category that does not need to be tailored to the specific UI work described in the ticket - if we're making frontend changes, we need to understand the design system and patterns for one-off html mockups.
</important>

<guidance>

## Local Artifact Access

When you write or edit documents in `tasks/<task-slug>/`, provide a normal local
Markdown link and open the artifact in the host's ordinary editor or browser.
No automatic cloud permalink, upload, viewer hook, or remote comment operation
is available. Ask for explicit user-supplied feedback or local Markdown comments;
retain per-comment handling without claiming remote resolution.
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
