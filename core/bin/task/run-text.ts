// What `run` tells a person at the end, and the exit code.

import type { RunResult } from "./run.ts";

/** 0 for passed, 1 for the four other outcomes; 2 is a run that did not start. */
export const runExit = (result: RunResult) => (result.outcome === "passed" ? 0 : 1);

export function runText(slug: string, result: RunResult) {
  const done = result.phases.length ? `phases done: ${result.phases.join(", ")}` : "no phase done";
  const lines = [`task run: ${slug}: ${result.outcome}, ${done}`];
  if (result.outcome !== "passed") lines.push(`  ${result.reason}`);
  if (result.outcome === "quota") lines.push(`  resets at ${result.resetsAt?.toISOString() ?? "an unknown time"}`);
  const waited = result.waitedMinutes ? `, ${result.waitedMinutes} min waiting for quota` : "";
  lines.push(`  ${result.minutes} min${waited}, ${result.turns} turns`);
  for (const denial of result.denials) lines.push(`  denied: ${denial}`);
  lines.push(`  session ${result.sessionId ?? "unknown"}`, `  log ${result.log}`);
  return `${lines.join("\n")}\n`;
}
