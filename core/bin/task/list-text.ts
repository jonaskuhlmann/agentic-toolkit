// The text of `task.ts list`, from the data of collectTasks.
import type { PullInfo } from "./pull-requests.ts";
import type { SessionInfo, TaskOverview, TaskRow } from "./list.ts";

const sessionLine = (session: SessionInfo) => `${session.name} (${session.status})`;

function pullText(pull: PullInfo, prefix: boolean) {
  const label = prefix ? `${pull.repository}: ` : "";
  if (pull.state === "none") return `${label}no PR`;
  if (pull.state === "unknown") return `${label}PR unknown`;
  return `${label}PR #${pull.number} ${pull.state}`;
}

/** The line of a task, then one line for each linked session the first line does not name. */
function taskLines(row: TaskRow, width: number) {
  const state = row.state ?? "unreadable";
  const busy = row.problem || row.group !== "running" ? undefined : row.sessions.find((session) => session.status === "busy");
  const detail = row.problem
    ? `Problem: ${row.problem}`
    : busy
      ? `Session "${busy.name}"`
      : row.next;
  const pulls = row.pulls.map((pull) => pullText(pull, row.pulls.length > 1)).join(", ");
  const line = `  ${row.slug.padEnd(width)}  ${state.padEnd(12)}  ${detail}${pulls ? `${detail ? "  " : ""}[${pulls}]` : ""}`.trimEnd();
  return [line, ...row.sessions.filter((session) => session !== busy).map((session) => `    Session "${session.name}" (${session.status})`)];
}

/** The overview as text: groups in order, empty groups left out. */
export function listText(overview: TaskOverview): string {
  const lines: string[] = [];
  const width = Math.max(0, ...overview.tasks.map((row) => row.slug.length), ...overview.projects.map((project) => project.slug.length));
  const group = (title: string, name: TaskRow["group"]) => {
    const rows = overview.tasks.filter((row) => row.group === name).sort((a, b) => a.slug.localeCompare(b.slug));
    if (!rows.length) return;
    lines.push(title, ...rows.flatMap((row) => taskLines(row, width)), "");
  };
  group("Waiting for you", "waiting");
  group("Running", "running");
  group("Paused", "paused");
  if (overview.projects.length) {
    lines.push("Projects", ...overview.projects.map((project) => `  ${project.slug.padEnd(width)}  ${project.sessions.map(sessionLine).join(", ")}`.trimEnd()), "");
  }
  if (overview.unassigned.length) {
    lines.push("Sessions without a task", ...overview.unassigned.map((session) => `  ${sessionLine(session)}`), "");
  }
  if (!overview.tasks.length) lines.push("No open tasks.", "");
  if (!overview.sessionsKnown) lines.push("Sessions unknown: `claude agents --json` gave no answer.");
  if (overview.hookInstalled === false) {
    lines.push("Session hook not found in .claude/settings.json: sessions are not named or linked to tasks.",
      "See README, section \"Session Names and Task Links\".");
  }
  while (lines.at(-1) === "") lines.pop();
  return `${lines.join("\n")}\n`;
}
