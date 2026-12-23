// Personal preferences and the committed team settings.
import { PROJECT_CONFIG_PATH } from "../project-config.ts";
import type { ProjectConfig } from "../project-config.ts";
import type { Preferences } from "../state/preferences.ts";
import { WORKTREE_SKILL } from "../worktree-config.ts";
import type { SetupArgs } from "./args.ts";
import { CliError } from "./errors.ts";
import type { WorktreeSettings } from "./location.ts";

/**
 * The personal preferences after setup. With shared team settings (project.json) the
 * host is a team value and is no longer stored in local.json.
 */
export function updatedPreferencesFor(
  preferences: Preferences,
  host: string,
  worktree: WorktreeSettings | null,
  shared = false,
): Preferences {
  const personalHost = shared ? {} : { host };
  if (worktree?.location === "workspace") {
    return { ...personalHost, worktree_location: worktree.location, worktree_base: null, workspace_root: worktree.base };
  }
  if (worktree) return { ...personalHost, worktree_location: worktree.location, worktree_base: worktree.base };
  const kept = Object.fromEntries(Object.entries(preferences).filter(([key]) => key !== "host"));
  return { ...personalHost, ...kept };
}

/**
 * Apply the committed team settings (project.json) to the setup arguments: the host
 * and the optional skills come from there. A --host or --include-optional that
 * differs stops before any write; only the settings menu changes them (hostSwitch,
 * teamSkills), and project.json is then rewritten through the reviewed diff.
 * Returns arguments with host and includeOptional fixed, or args unchanged without project.json.
 */
export function applyTeamSettings(project: ProjectConfig | null, args: SetupArgs): SetupArgs {
  if (!project) return args;
  const [teamHost] = project.hosts;
  if (args.host && args.host !== teamHost && !args.hostSwitch) {
    throw new CliError(
      `--host ${args.host}: ${PROJECT_CONFIG_PATH} sets the team host ${teamHost}; ` +
      "omit --host to use it, or change the team host through the settings menu (rerun setup, change settings)",
    );
  }
  const host = args.hostSwitch ? args.host : teamHost;
  if (args.teamSkills) return { ...args, host };
  const extra = (args.includeOptionalGiven ?? []).filter((name) => !project.skills.includes(name));
  if (extra.length || (args.noWorktree && project.skills.includes(WORKTREE_SKILL))) {
    const given = extra.length ? `--include-optional ${extra.join(", ")}` : "--no-worktree";
    throw new CliError(
      `${given}: ${PROJECT_CONFIG_PATH} sets the team's optional skills (${project.skills.join(", ") || "none"}); ` +
      "change them through the settings menu (rerun setup, change settings)",
    );
  }
  return { ...args, host, includeOptional: [...project.skills] };
}

export function samePreferences(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}
