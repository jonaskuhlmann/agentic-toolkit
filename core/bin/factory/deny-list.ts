// Claude Code runs on without a message when the --settings file is broken (measured with
// 2.1.319), so the factory reads the deny list itself before it starts a session. It skips a
// malformed rule, and one wrong value in autoMode drops all rules there (2.1.352).

import { readFileSync } from "node:fs";

import { errorMessage } from "../shared/errors.ts";
import { isObject } from "../shared/files.ts";

/** "Tool" or "Tool(content)"; Claude Code skips anything else. */
const RULE = /^[A-Za-z_][\w-]*(\(.+\))?$/s;
const AUTO_MODE_LISTS = ["environment", "allow", "soft_deny", "hard_deny"];
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() !== "");

/** Why the rules for auto mode cannot be used, or null. They are optional. */
function autoModeProblem(autoMode: unknown): string | null {
  if (autoMode === undefined) return null;
  if (!isObject(autoMode)) return "autoMode must be an object";
  for (const name of AUTO_MODE_LISTS) {
    const list = autoMode[name];
    if (list === undefined) continue;
    if (!isTextList(list)) return `autoMode.${name} must be a list of texts`;
    // Without it the list replaces the rules built into Claude Code.
    if (name.endsWith("_deny") && !list.includes("$defaults")) return `autoMode.${name} needs "$defaults"`;
  }
  return null;
}

/** Why the deny list at path cannot be used, or null. It does not judge completeness. */
export function denyListProblem(path: string): string | null {
  let settings: unknown;
  try {
    settings = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return `deny list ${path} cannot be read: ${errorMessage(error)}`;
  }
  const permissions = isObject(settings) ? settings.permissions : undefined;
  const deny = isObject(permissions) ? permissions.deny : undefined;
  if (!isTextList(deny) || !deny.length) {
    return `deny list ${path} needs permissions.deny as a non-empty list of rules`;
  }
  const malformed = deny.find((rule) => !RULE.test(rule));
  if (malformed !== undefined) return `deny list ${path} has a malformed rule: ${malformed}`;
  if (!deny.some((rule) => /^Bash(\(|$)/.test(rule))) return `deny list ${path} has no rule for Bash`;
  const problem = autoModeProblem(isObject(settings) ? settings.autoMode : undefined);
  return problem && `deny list ${path}: ${problem}`;
}
