// Claude Code runs on without a message when the --settings file is broken (measured with
// 2.1.319), so the factory reads the deny list itself before it starts a session.

import { readFileSync } from "node:fs";

import { errorMessage } from "../shared/errors.ts";
import { isObject } from "../shared/files.ts";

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
  if (!Array.isArray(deny) || !deny.length || !deny.every((rule) => typeof rule === "string" && rule.trim())) {
    return `deny list ${path} needs permissions.deny as a non-empty list of rules`;
  }
  if (!deny.some((rule: string) => /^Bash(\(|$)/.test(rule))) return `deny list ${path} has no rule for Bash`;
  return null;
}
