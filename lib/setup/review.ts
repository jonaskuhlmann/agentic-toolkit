// Showing the plan and collecting approvals.
import { buildInstallPlan } from "../install-plan.ts";
import { previewWrite, summarizeNewFiles } from "../preview.ts";
import { approval } from "../state/approvals.ts";
import { ManagedConflict } from "../state/errors.ts";
import { RECORD_PATH } from "../state/paths.ts";
import { loadRecord, sha256 } from "../state/record.ts";
import { CliError } from "./errors.ts";

/** Hash-bound approval of one reviewed write. */
function writeApproval(plan, write) {
  return approval(plan.operation, write.destination, write.before === null ? null : sha256(write.before), sha256(write.content));
}

/** Show one pending diff and ask its approval; declining an optional diff skips only that file. */
async function askWriteApproval(plan, write, approvals, ui, out) {
  previewWrite(out, write.destination, write.content, write.before, write.optional ? "optional existing-file review" : "existing-file review", { colorize: ui.diff });
  const message = write.optional
    ? `Approve this exact diff for ${write.destination}? (No leaves it unchanged; setup continues.)`
    : `Approve this exact diff for ${write.destination}?`;
  if (await ui.confirm({ message })) {
    approvals.set(write.destination, writeApproval(plan, write));
  }
}

/**
 * Host switch from the settings menu: approve the resulting managed-file changes
 * together instead of one question per file. Covered are diffs of files the record
 * owns (unchanged since setup wrote them; locally modified ones already stopped the
 * plan as a conflict), deletions of such files and the record itself. A diff of a
 * file the record does not own (a user file) is still shown and asked one by one.
 * The single "Write these toolkit files now?" question that follows approves the summary.
 */
export async function approveHostSwitch(root, plan, approvals, deletionApprovals, ui, out) {
  const record = loadRecord(root);
  const owned = (write) => write.destination === RECORD_PATH || record.has(write.destination);
  for (const write of plan.reviewWrites) {
    if (owned(write)) approvals.set(write.destination, writeApproval(plan, write));
  }
  for (const pending of plan.reviewDeletions) deletionApprovals.set(pending.destination, pending);
  for (const write of plan.reviewWrites) {
    if (!owned(write)) await askWriteApproval(plan, write, approvals, ui, out);
  }
}

/** Counts and paths of what applying the plan changes (host switch summary). */
export function summarizePlan(plan) {
  const groups = [
    ["create", plan.writes.filter((write) => write.action === "create").map((write) => write.destination)],
    ["update", plan.writes.filter((write) => write.action === "update" || write.action === "adopt").map((write) => write.destination)],
    ["delete", plan.deletions.map((deletion) => deletion.destination)],
  ];
  const unchanged = plan.writes.filter((write) => write.action === "unchanged").length;
  const counts = groups.map(([label, paths]) => `${paths.length} to ${label}`).join(", ");
  return [
    `Host switch: ${counts}, ${unchanged} unchanged (managed files approved together; one confirmation below)\n`,
    ...groups.flatMap(([label, paths]) => paths.sort().map((path) => `  ${label}: ${path}\n`)),
  ].join("");
}

/**
 * Show each pending diff or deletion once, directly followed by its approval question.
 * File diffs and deletions come first and the management record last: its proposed
 * diff already assumes every listed change is approved, so one round completes setup.
 */
export async function requestInteractiveApprovals(plan, approvals, deletionApprovals, ui, out) {
  const askWrite = (write) => askWriteApproval(plan, write, approvals, ui, out);
  for (const write of plan.reviewWrites) {
    if (write.destination !== RECORD_PATH) await askWrite(write);
  }
  for (const pending of plan.reviewDeletions) {
    out(`proposed deletion: ${pending.destination} (sha256=${pending.before})\n`);
    if (await ui.confirm({ message: "Approve deletion of this exact managed file?" })) {
      deletionApprovals.set(pending.destination, pending);
    }
  }
  for (const write of plan.reviewWrites) {
    if (write.destination === RECORD_PATH) await askWrite(write);
  }
}

/** A few new files are listed as before; more than this many are summarized by area. */
const SUMMARY_THRESHOLD = 5;

/**
 * Interactive runs without --authorize summarize the new files by area and offer their list (D13). Returns
 * true when the new files are summarized only, so the preview leaves them out.
 */
export async function summarizeNewFilesFor(plan, args, ui, out) {
  if (args.nonInteractive || args.authorize) return false;
  const created = plan.writes.filter((write) => write.action === "create");
  if (created.length <= SUMMARY_THRESHOLD) return false;
  out(`New files: ${summarizeNewFiles(created)}\n`);
  return !(await ui.confirm({ message: "Show the details?", initial: false }));
}

/**
 * Print the plan. When the items needing review are asked about interactively
 * right after, list them here without their diff so each diff appears once.
 */
export function previewPlan(plan, out, { reviewFollows = false, colorize, hideNew = false } = {}) {
  for (const write of plan.writes) {
    if (hideNew && write.action === "create") continue;
    previewWrite(out, write.destination, write.content, write.before, write.action, { colorize });
  }
  for (const write of plan.reviewWrites) {
    const label = write.optional ? "optional, approval required" : "approval required";
    if (reviewFollows) out(`${label}: ${write.destination} (diff shown for review below)\n`);
    else previewWrite(out, write.destination, write.content, write.before, label, { colorize });
  }
  if (!reviewFollows) {
    for (const deletion of plan.reviewDeletions) out(`proposed deletion: ${deletion.destination} (sha256=${deletion.before})\n`);
  }
  for (const deletion of plan.deletions) out(`approved deletion: ${deletion.destination} (sha256=${sha256(deletion.before)})\n`);
}

/**
 * Name each optional write left out for lack of approval. Without a terminal, also name
 * the approval that adds it: it must be given in this run, because the optional writes
 * of a new Documentation Repo are proposed only once.
 */
export function reportSkipped(plan, out, nonInteractive) {
  for (const write of plan.skipped ?? []) {
    out(`skipped: ${write.destination} left unchanged${write.note ? `; ${write.note}` : ""}\n`);
    if (!nonInteractive) continue;
    const before = write.before === null ? "-" : sha256(write.before);
    out(
      `  to apply it, pass --approve-change ${write.destination}=${before}:${sha256(write.content)} ` +
      "in this setup run; later reruns do not propose it again\n",
    );
  }
}

/** True when applying the plan would change no file and no preference. */
export function isNoOp(plan, preferencesChanged) {
  return !preferencesChanged && !plan.pending.length && !plan.reviewWrites.length && !plan.reviewDeletions.length &&
    !plan.deletions.length && plan.writes.every((write) => write.action === "unchanged");
}

const CONFLICT_RESOLUTIONS = [
  [/^local changes conflict with the proposed update: (.+)$/, (path) => [
    `inspect the local change:     git diff -- ${path}`,
    `revert it (committed file):   git restore -- ${path}`,
    "or move your edits out of this managed file",
  ]],
  [/^managed file is missing; refusing to recreate without resolution: (.+)$/, (path) => [
    `restore it (committed file):  git restore -- ${path}`,
  ]],
  [/^modified obsolete file requires manual resolution: (.+)$/, (path) => [
    `inspect the local change:     git diff -- ${path}`,
    `revert it (committed file):   git restore -- ${path}   (setup then proposes its deletion)`,
    "or keep your copy outside this managed path",
  ]],
];

/** Explain how to resolve a conflict stop; the message names the file. */
function conflictStop(error, root) {
  let steps = ["inspect the named file"];
  for (const [pattern, resolution] of CONFLICT_RESOLUTIONS) {
    const match = pattern.exec(error.message);
    if (match) {
      steps = resolution(match[1]);
      break;
    }
  }
  return new CliError([
    error.message,
    "  Resolve it, then rerun setup:",
    ...steps.map((step) => `    ${step}`),
    "  --approve-change cannot override a conflict.",
    `  Setup stopped before writes; nothing changed in ${root}.`,
  ].join("\n"));
}

export function buildPlanOrStop(root, profile, options) {
  try {
    return buildInstallPlan(root, profile, "setup", options);
  } catch (error) {
    if (error instanceof ManagedConflict) throw conflictStop(error, root);
    throw error;
  }
}
