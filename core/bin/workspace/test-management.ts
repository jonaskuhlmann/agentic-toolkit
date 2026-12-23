import { isObject } from "../shared/files.ts";
import { STATE_DIR } from "./config.ts";
import { WorkspaceError } from "./errors.ts";

export const TEST_MANAGEMENT_PATH = `${STATE_DIR}/test-management.json`;

export const TEST_MANAGEMENT_SCHEMA_VERSION = 1;

export const TEST_MANAGEMENT_KEYS = [
  "schema_version", "system", "deployment", "jira_project", "issue_types", "link_types",
  "required_fields", "step_statuses", "confirmed_by", "confirmed_on",
];

export const TEST_MANAGEMENT_GROUPS = {
  issue_types: ["test_case", "bug"],
  link_types: ["tests", "bug_of_execution"],
  step_statuses: ["passed", "failed", "blocked"],
};

export const DEPLOYMENTS: readonly unknown[] = ["cloud", "data-center"];

export const sameKeys = (value: object, keys: readonly string[]) => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
};

export const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/**
 * Validate the team's test-management config against the documented contract of
 * create-test-plan (references/test-management/contract.md): exactly the documented
 * keys, schema_version 1, a known deployment, the documented sub-keys with a name
 * or null each, and a confirmation by a team member on a YYYY-MM-DD date.
 */
export function validateTestManagement(value: unknown): Record<string, unknown> {
  const label = "test-management config";
  if (!isObject(value) || !sameKeys(value, TEST_MANAGEMENT_KEYS)) {
    throw new WorkspaceError(`${label} requires exactly the fields ${TEST_MANAGEMENT_KEYS.join(", ")}`);
  }
  if (value.schema_version !== TEST_MANAGEMENT_SCHEMA_VERSION) {
    throw new WorkspaceError(`${label} schema_version must be ${TEST_MANAGEMENT_SCHEMA_VERSION}`);
  }
  if (!nonEmpty(value.system)) throw new WorkspaceError(`${label} system must name the adapter, for example zephyr-scale`);
  if (!DEPLOYMENTS.includes(value.deployment)) throw new WorkspaceError(`${label} deployment must be ${DEPLOYMENTS.join(" or ")}`);
  if (!nonEmpty(value.jira_project)) throw new WorkspaceError(`${label} jira_project must be a Jira project key`);
  for (const [group, keys] of Object.entries(TEST_MANAGEMENT_GROUPS)) {
    if (!isObject(value[group]) || !sameKeys(value[group], keys)) {
      throw new WorkspaceError(`${label} ${group} requires exactly the fields ${keys.join(", ")}`);
    }
    for (const key of keys) {
      if (value[group][key] !== null && !nonEmpty(value[group][key])) {
        throw new WorkspaceError(`${label} ${group}.${key} must be a name or null`);
      }
    }
  }
  if (!isObject(value.required_fields)) throw new WorkspaceError(`${label} required_fields must be an object`);
  if (!nonEmpty(value.confirmed_by)) throw new WorkspaceError(`${label} confirmed_by must name the confirming team member`);
  if (typeof value.confirmed_on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.confirmed_on)) {
    throw new WorkspaceError(`${label} confirmed_on must be a date YYYY-MM-DD`);
  }
  return value;
}
