# Team Area

This folder belongs to the team. Put shared notes, conventions, decisions,
onboarding material, and any other team content here, in any structure the
team agrees on.

The agentic-toolkit installer created this file once, when this repository
became the team's documentation repository. The installer never updates,
deletes, or reviews anything below `team/`; edit or replace this file freely.

## Repository Layout

- The host skill folder, such as `.claude/skills/`, holds the generated
  skills. The installer maintains it through reviewed diffs.
- `.agentic-toolkit/` holds the committed team settings and the personal,
  Git-ignored `local.json`. The installer maintains it.
- `tasks/<slug>/` holds the artifacts of one task. The skills create it.
- `team/` holds free team content. The team maintains it.

Code repositories listed in `.agentic-toolkit/workspace.json` carry no
toolkit files. A new team member joins by running the installer with this
repository's URL as `--primary-repo`.
