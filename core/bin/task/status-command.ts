import type { Out } from "../shared/output.ts";
import { TaskError } from "./errors.ts";
import { describeStatus, gitUser, localDate, newStatus, readStatus, transition, writeStatus } from "./status.ts";
import type { TaskState, TaskStatus } from "./status.ts";

export type StatusChange = {
  root: string; slug: string; taskDirectory: string; init: boolean;
  state: TaskState | undefined; responsible: string | undefined; assignees: string[] | undefined;
};

/** Show or change the status of a task; return the exit code. */
export function changeStatus(planned: StatusChange, { out = (text) => process.stdout.write(text), now = new Date() }: { out?: Out; now?: Date } = {}) {
  const read = readStatus(planned.taskDirectory);
  const changes = planned.init || planned.state !== undefined || planned.responsible !== undefined || planned.assignees !== undefined;
  if (!changes) {
    if (read.source === "none") {
      throw new TaskError(`tasks/${planned.slug}/ has no status.json; create it with: task.ts status ${planned.slug} --init`);
    }
    describeStatus(planned.slug, read, out);
    return 0;
  }
  if (planned.init && read.source === "file") throw new TaskError(`tasks/${planned.slug}/status.json already exists; nothing changed`);
  if (!planned.init && read.source === "none") {
    throw new TaskError(`tasks/${planned.slug}/ has no status.json; create it with: task.ts status ${planned.slug} --init`);
  }

  const by = gitUser(planned.root);
  const today = localDate(now);
  // A new task, or a legacy task whose frontmatter state becomes its first entry.
  const status: TaskStatus = read.source === "file"
    ? structuredClone(read.status)
    : newStatus(read, by, today, { responsible: planned.responsible, assignees: planned.assignees });

  const notes: string[] = [];
  if (read.source === "file") {
    if (planned.responsible !== undefined && planned.responsible !== status.responsible) {
      status.history.push({ state: status.state, on: today, by, change: `responsible ${status.responsible} -> ${planned.responsible}` });
      status.responsible = planned.responsible;
    }
    if (planned.assignees !== undefined && planned.assignees.join(",") !== status.assignees.join(",")) {
      const list = (names: string[]) => (names.length ? names.join(", ") : "nobody");
      status.history.push({ state: status.state, on: today, by, change: `assignees ${list(status.assignees)} -> ${list(planned.assignees)}` });
      status.assignees = planned.assignees;
    }
  }
  if (planned.state !== undefined) {
    const outcome = transition(status.state, planned.state);
    if (outcome === "set") {
      status.history.push({ state: planned.state, on: today, by });
      status.state = planned.state;
    } else if (outcome === "kept") {
      notes.push(`state stays ${status.state}: a task never moves back to ${planned.state}`);
    } else {
      notes.push(`state is already ${status.state}`);
    }
  }

  // Every change appends a history entry, so an unchanged history means nothing to write.
  const created = read.source !== "file";
  for (const note of notes) out(`${note}\n`);
  if (!created && status.history.length === read.status.history.length) {
    out(`unchanged: tasks/${planned.slug}/status.json\n`);
    return 0;
  }
  status.updated = today;
  writeStatus(planned.taskDirectory, planned.slug, status);
  out(`${created ? "created" : "updated"}: tasks/${planned.slug}/status.json\n`);
  describeStatus(planned.slug, { source: "file", status }, out);
  return 0;
}
