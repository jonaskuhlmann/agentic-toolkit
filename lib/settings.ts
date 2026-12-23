// Settings registry (documentation-repo-team-setup-config, Phase 3): every file in
// .agentic-toolkit/ that holds settings, who writes it, whether it is shared or
// personal, and how it is validated. Join, rerun and the installed workspace.ts
// status report from it, so a joining member learns about a missing or invalid team
// setting, or a toolkit older than the one that wrote the managed files. The rows and
// the inspection live in core/bin/workspace.ts (self-contained for the installed
// script); this module swaps in the installer's full validators.
import {
  SETTINGS_FILES,
  TEST_MANAGEMENT_PATH,
  describeSettingsRow,
  inspectSettingsFiles,
  readManagedRecord,
  settingsFindings,
  validateTestManagement,
} from "../core/bin/workspace.ts";
import { RECORD_PATH } from "./state/paths.ts";
import { TOOLKIT_VERSION } from "./state/record.ts";
import { parseJsonStrict } from "./state/strict-json.ts";
import { PROJECT_CONFIG_PATH, validateProject } from "./project-config.ts";
import { WORKSPACE_CONFIG_PATH, validateRepositories } from "./workspace-config.ts";
import { WORKTREE_CONFIG_PATH, WORKTREE_REPOS_PATTERN, validateBootstrap } from "./worktree-config.ts";

export { TEST_MANAGEMENT_PATH, settingsFindings, validateTestManagement };

const VALIDATORS = new Map([
  [WORKSPACE_CONFIG_PATH, validateRepositories],
  [PROJECT_CONFIG_PATH, validateProject],
  [WORKTREE_CONFIG_PATH, validateBootstrap],
  [WORKTREE_REPOS_PATTERN, validateBootstrap],
  [TEST_MANAGEMENT_PATH, validateTestManagement],
]);

/** The registry: the installed script's rows with the installer's validators. */
export const SETTINGS = Object.freeze(SETTINGS_FILES.map((row) => Object.freeze({
  ...row,
  validate: VALIDATORS.has(row.path) ? VALIDATORS.get(row.path) : row.validate,
})));

const strictJson = (bytes) => parseJsonStrict(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

/**
 * State of every registered settings file of a checkout.
 * @returns {{path: string, owner: string, scope: string, optional: boolean, writer: string|null,
 *   required: boolean, state: "ok"|"missing"|"invalid", detail: string}[]}
 */
export function inspectSettings(root) {
  return inspectSettingsFiles(root, { registry: SETTINGS, parse: strictJson });
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)/;

/** -1, 0 or 1 by major.minor.patch; null when either version is not of that form. */
export function compareVersions(left, right) {
  const a = VERSION.exec(left ?? "");
  const b = VERSION.exec(right ?? "");
  if (!a || !b) return null;
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(a[index]) - Number(b[index]);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/**
 * The managed files' toolkit version when it is newer than this toolkit, else null:
 * someone on the team updated the toolkit, and running this older one would rewrite
 * the managed files with older content.
 * @returns {{recorded: string, current: string}|null}
 */
export function versionDrift(root, current = TOOLKIT_VERSION) {
  const recorded = readManagedRecord(root)?.toolkit_version;
  return typeof recorded === "string" && compareVersions(recorded, current) === 1 ? { recorded, current } : null;
}

/**
 * Report lines for the settings findings and the version drift of a checkout; an
 * empty string when everything is in order.
 */
export function describeSettingsFindings(root, { current = TOOLKIT_VERSION } = {}) {
  const lines = settingsFindings(inspectSettings(root)).map((row) => `  ${describeSettingsRow(row)}`);
  if (lines.length) lines.unshift(`Settings need attention (${lines.length}):`);
  const drift = versionDrift(root, current);
  if (drift) {
    lines.push(
      `Toolkit version: ${RECORD_PATH} was written by agentic-toolkit ${drift.recorded}; this toolkit is ${drift.current}. ` +
      `Use agentic-toolkit ${drift.recorded} or newer; this version would write older managed files.`,
    );
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
}
