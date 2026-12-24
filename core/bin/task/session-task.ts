// What a person names after a skill (a slug, a ticket number, a project) becomes one task or
// project, several candidates, or nothing.
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { SLUG } from "../shared/task-slug.ts";
import { CLOSED, readStatus } from "./status.ts";

export type Resolved =
  | { kind: "task" | "project" | "ticket"; slug: string }
  | { kind: "ambiguous"; candidates: string[] }
  | { kind: "none" };

/** Where the projects live: every folder below it is a project. */
export const PROJECTS_DIR = "knowledge/projects";

const NUMBER = /^#?(\d+|[A-Z][A-Z0-9]*-[1-9]\d*)$/;

const isDirectory = (path: string) => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** An unreadable status counts as open: the task must stay findable. */
function isOpen(root: string, slug: string) {
  try {
    const read = readStatus(join(root, "tasks", slug));
    const state = read.source === "file" ? read.status.state : read.source === "legacy" ? read.state : null;
    return state === null || !CLOSED.includes(state);
  } catch {
    return true;
  }
}

function folderNames(path: string): string[] {
  try {
    return readdirSync(path).filter((name) => SLUG.test(name) && isDirectory(join(path, name))).sort();
  } catch {
    return [];
  }
}

/** The slugs of the open tasks below tasks/. */
export function openTasks(root: string) {
  return folderNames(join(root, "tasks")).filter((slug) => isOpen(root, slug));
}

/**
 * A number (`47`, `#47`, `KEY-111`) names the open tasks whose slug starts with it; a slug names
 * its task folder (open or not) or its project folder. The same name for a task and a project is
 * ambiguous.
 */
export function resolveTarget(root: string, target: string): Resolved {
  const number = NUMBER.exec(target)?.[1];
  if (number) {
    const matches = openTasks(root).filter((slug) => slug.startsWith(`${number}-`));
    if (matches.length === 1) return { kind: "task", slug: matches[0] };
    return matches.length ? { kind: "ambiguous", candidates: matches } : { kind: "none" };
  }
  if (!SLUG.test(target)) return { kind: "none" };
  const task = isDirectory(join(root, "tasks", target));
  const project = existsSync(join(root, PROJECTS_DIR, target)) && isDirectory(join(root, PROJECTS_DIR, target));
  if (task && project) return { kind: "ambiguous", candidates: [`tasks/${target}`, `${PROJECTS_DIR}/${target}`] };
  if (task) return { kind: "task", slug: target };
  if (project) return { kind: "project", slug: target };
  return { kind: "none" };
}
