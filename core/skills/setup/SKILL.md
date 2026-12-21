---
name: setup
description: Inspect an existing project and prepare reviewable project-specific setup proposals without assuming a toolchain or changing rules without approval.
---

# Set Up a Project

## Inspect the Project

Read relevant repository instructions, project documentation, configuration,
source layout, and local conventions, including parent and nested instructions
that apply to the requested scope. Identify build, validation, test, and quality
commands from actual project evidence. Report missing tools as missing; do not
install dependencies or invent a framework.

Classify the project from evidence. A **greenfield** project has no usable
implementation or established project rules. A **brownfield** project has
existing implementation or approved project-specific rules. If evidence
conflicts or is insufficient, state the ambiguity and ask before classifying.
Ask only for missing goals, relevant file locations, and required tools.

## Keep Project Setup and Host Conversion Separate

Project setup means inspecting the target and proposing project-specific rules.
Host conversion means generating or updating this toolkit's managed skills and
agent files. Do not treat either operation as permission for the other.

The toolkit package stays outside the target repository. To maintain generated
files, run the `agentic-toolkit` CLI from the directory that holds its delivered
package file, with the relative `./` file name (`npx` treats an absolute `.tgz`
path as a command):

```text
cd /path/to/package-directory
npx --yes ./agentic-toolkit-<version>.tgz /path/to/project --operation setup
```

The CLI records the host and the worktree location (`repo`, `home`, `custom`
with its base, or `workspace` with its root) in Git-ignored
`.agentic-toolkit/local.json`, records managed
files in `.agentic-toolkit/managed.json`, and offers a concrete preview before
applying generated files. Unless run with `--no-worktree`, it also asks for the
worktree location and the bootstrap steps to confirm, stores those steps in shared
`.agentic-toolkit/worktree.json`, and installs `.agentic-toolkit/bin/worktree.mjs`
and the `setup-worktree` skill. It never runs bootstrap commands. An existing
`worktree.json` is kept without a question; `--worktree-copy PATH` and
`--worktree-command CMD` (each repeatable) replace only their own list, also in
non-interactive runs. `--no-worktree` installs none of the worktree files and
asks no worktree questions. Do not ask the user to edit its configuration by
hand. A worktree location does not authorize creation of a worktree. Normal task
workflows use the generated skill files and do not need access to the toolkit
package.

### Team Workspace

The `workspace` location sets up a persistent team workspace next to the target:
own repositories in `<workspace>/repos/`, read-only reference repositories of
other products in `<workspace>/refs/`, one worktree per task in
`<workspace>/worktrees/<repository>/<task-slug>/`, and a generated
workspace map in `<workspace>/` (`INDEX.md`, or the `index_file` set in
`workspace.json`). The workspace root defaults to the parent of `repos/`
when the target lies in `<workspace>/repos/`; otherwise setup asks for it. Setup
never moves the target repository.

```text
npx --yes ./agentic-toolkit-<version>.tgz /path/to/workspace/repos/product-a \
  --operation setup --worktree-location workspace \
  --workspace-repo producer-x=https://git.example/producer-x.git#main:reference
```

Setup lists the target as own repository, asks for further repositories (name,
URL, branch, role `own` or `reference`), or takes them from repeatable
`--workspace-repo NAME=URL[#BRANCH][:own|reference]` (branch `main` and role
`reference` by default). URLs may be remote URLs, `file://` URLs, or absolute
local paths. `--workspace-root PATH` sets the root. The preview shows the folders,
the `.agentic-toolkit/workspace.json` diff, and every clone; after approval setup
writes the shared, committed `workspace.json` and the installed
`.agentic-toolkit/bin/workspace.mjs`, then runs its `sync` once. Clone and fetch
use the user's own Git credentials and are the only remote access of the toolkit.

Being listed in `workspace.json` authorizes cloning. Agents never edit that file
or write into `refs/`. To add a repository later, the user reruns setup with
`--workspace-repo`, or extends the list in a reviewed, committed change; the next
`node .agentic-toolkit/bin/workspace.mjs sync` or task start clones it. Removing
an entry leaves its clone in place.

## Propose Project-Rule Changes

Before proposing a project instruction change, read the current file and retain
custom rules. Present the evidence, open questions, exact proposed content or
diff, and files affected. Keep project setup guidance concise and grounded in
the target's confirmed goals, repository layout, actual checks, and actionable
quality constraints. Preserve other instruction files and present conflicts for
a decision rather than resolving them silently.

Wait for explicit approval of the concrete project-rule proposal before writing.
An existing-file change requires approval of its displayed diff. Rejected or
ambiguous proposals leave existing project files unchanged. Host conversion
approval is not project-rule approval, and project setup does not authorize
commits or publication.

## Verify and Report

Check only commands supported by the target project's evidence and the approved
scope. Verify changed files, local references, and the resulting diff. Report
checks actually run separately from unavailable or pending checks. Text review
does not prove agent behavior, host discovery, or runtime compatibility. Make no
commit, branch change, publication, or automatic worktree unless separately
requested and authorized.