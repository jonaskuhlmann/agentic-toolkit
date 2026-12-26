import { readdirSync } from "node:fs";
import { join } from "node:path";

import { isRegularFile } from "../shared/files.ts";
import { TaskError } from "./errors.ts";

export type PlanPhase = {
  number: number; title: string; done: boolean;
  /** The title carries the check mark; done is also true when every box is checked. */
  marked: boolean;
  repositories: string[] | null; verification: { repository: string; command: string }[];
};
/** A phase while its section is read; done is derived from the check mark and boxes. */
type OpenPhase = Omit<PlanPhase, "done"> & { boxes: number; open: number };

export const PLAN_ARTIFACT = /^(\d{2,})-plan(?:-[^/\\]*)?\.md$/;

export const OUTLINE_ARTIFACT = /^(\d{2,})-structure-outline(?:-[^/\\]*)?\.md$/;

export const PHASE_HEADING = /^##\s+(?:(\u2705)\s*)?Phase\s+(\d+)\s*:\s*(.*?)\s*$/;

export const CHECKBOX = /^\s*[-*]\s+\[([ xX])\]/;

export const REPOSITORIES_LINE = /^Repositories:\s*(.*?)\s*$/;

export const VERIFICATION_ITEM = /^\s*(?:[-*]\s+)?([A-Za-z0-9][A-Za-z0-9._-]*):\s+(.+?)\s*$/;

function latestArtifact(taskDirectory: string, pattern: RegExp) {
  const artifacts = readdirSync(taskDirectory)
    .filter((name) => pattern.test(name) && isRegularFile(join(taskDirectory, name)))
    .sort((a, b) => Number(pattern.exec(a)?.[1]) - Number(pattern.exec(b)?.[1]) || a.localeCompare(b));
  return artifacts.at(-1) ?? null;
}

/** The latest numbered plan artifact (NN-plan-*.md) of a task directory, or null. */
export const latestPlan = (taskDirectory: string) => latestArtifact(taskDirectory, PLAN_ARTIFACT);

export type PhaseDocument = { name: string; kind: "plan" | "outline" };

/** What the phases are read from: the latest plan, without one the latest structure outline. */
export function phaseDocument(taskDirectory: string): PhaseDocument | null {
  const plan = latestPlan(taskDirectory);
  if (plan) return { name: plan, kind: "plan" };
  const outline = latestArtifact(taskDirectory, OUTLINE_ARTIFACT);
  return outline ? { name: outline, kind: "outline" } : null;
}

export const unquote = (text: string) => text.trim().replace(/^`(.*)`$/, "$1").trim();

/**
 * The phases of a plan or a structure outline.
 * A phase runs from its `## Phase N: title` heading to the next level 1 or 2 heading;
 * fenced code blocks are skipped. It is done when its title carries a check mark, or
 * when it has checkboxes and none is unchecked. repositories is null without a
 * `Repositories:` line and [] for `Repositories: none`; verification lists the
 * `- <repository>: <command>` entries below `Verification:`.
 * @param text plan Markdown
 */
export function parsePlanPhases(text: string): PlanPhase[] {
  const phases: OpenPhase[] = [];
  let phase: OpenPhase | null = null;
  let fence: string | null = null;
  let verifying: { items: number } | null = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !line.trim().slice(marker[1].length).trim()) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      verifying = null;
      continue;
    }
    const heading = PHASE_HEADING.exec(line);
    if (heading) {
      phase = { number: Number(heading[2]), title: heading[3], marked: Boolean(heading[1]), boxes: 0, open: 0, repositories: null, verification: [] };
      phases.push(phase);
      verifying = null;
      continue;
    }
    if (/^#{1,2}\s/.test(line)) {
      phase = null;
      verifying = null;
      continue;
    }
    if (!phase) continue;
    if (verifying) {
      const item = VERIFICATION_ITEM.exec(line);
      if (item && !CHECKBOX.test(line)) {
        phase.verification.push({ repository: item[1], command: unquote(item[2]) });
        verifying.items += 1;
        continue;
      }
      if (!line.trim() && !verifying.items) continue;
      verifying = null;
    }
    const box = CHECKBOX.exec(line);
    if (box) {
      phase.boxes += 1;
      if (box[1] === " ") phase.open += 1;
      continue;
    }
    const repositories = REPOSITORIES_LINE.exec(line);
    if (repositories && phase.repositories === null) {
      const value = unquote(repositories[1]);
      phase.repositories = /^none$/i.test(value) ? [] : value.split(",").map(unquote).filter(Boolean);
      continue;
    }
    if (/^Verification:\s*$/.test(line)) verifying = { items: 0 };
  }
  return phases.map(({ number, title, marked, boxes, open, repositories, verification }) => ({
    number, title, marked, done: marked || (boxes > 0 && open === 0), repositories, verification,
  }));
}

/** The phase to start: --phase N, else the first phase that is not done. */
export function selectPhase(phases: PlanPhase[], number?: number) {
  if (!phases.length) throw new TaskError("the plan has no ## Phase <n>: <title> headings");
  if (number !== undefined) {
    const chosen = phases.find((item) => item.number === number);
    if (!chosen) throw new TaskError(`the plan has no phase ${number} (phases: ${phases.map((item) => item.number).join(", ")})`);
    return chosen;
  }
  const current = phases.find((item) => !item.done);
  if (!current) throw new TaskError("every plan phase is checked off; pass --phase <n> to open one again");
  return current;
}
