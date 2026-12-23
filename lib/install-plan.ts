// Managed target-operation planning (ported from the removed Python adapt.py).
// Planning only reads the target; nothing is written until the caller applies the plan.
import { existsSync, readFileSync } from "node:fs";

import { deletionApproval } from "./state/approvals.ts";
import type { ChangeApproval, DeletionApproval } from "./state/approvals.ts";
import { ApprovalRequired } from "./state/errors.ts";
import { RECORD_PATH, resolveDestination } from "./state/paths.ts";
import { STATE_PROFILE_ID, loadRecord, serializeRecord, sha256 } from "./state/record.ts";
import type { ManagedRecord } from "./state/record.ts";
import { classifyDeletion, classifyWrite } from "./state/writes.ts";
import type { PlannedDeletion, PlannedWrite } from "./state/writes.ts";
import { collectOutputs } from "./profiles.ts";
import type { Profile } from "./profiles.ts";
import { shippedFiles } from "./shipped.ts";

function readCurrent(root: string, destination: string): Buffer | null {
  const path = resolveDestination(root, destination);
  return existsSync(path) ? readFileSync(path) : null;
}

/**
 * A file written under the approval rules but never recorded in the shared record (the
 * self-ignoring worktree .gitignore, the Documentation Repo's create-once files). An
 * optional local write without its approval is listed for review and in `skipped`,
 * never in `pending`: declining it skips only this file and does not stop the plan.
 */
export type LocalWrite = Buffer | { content: Buffer; optional?: boolean; note?: string };

export type InstallPlanOptions = {
  /** Destination -> write approval. */
  approvals?: Map<string, ChangeApproval>;
  /** Destination -> deletion approval. */
  deletionApprovals?: Map<string, DeletionApproval>;
  /** Proposed .gitignore bytes, if needed. */
  ignoreContent?: Buffer | null;
  includeOptional?: string[];
  /** Precomputed outputs (tests). */
  outputs?: Map<string, Buffer>;
  /** Further managed outputs (worktree files). */
  extraOutputs?: Map<string, Buffer>;
  localWrites?: Map<string, LocalWrite>;
};

/** A change that waits for its approval; it is shown with its exact bytes. */
export type ReviewWrite = {
  destination: string;
  content: Buffer;
  before: Buffer | null;
  action: "approval-required";
  optional?: true;
  note?: string | null;
};

/** An optional local write that was left out for lack of approval. */
export type SkippedWrite = { destination: string; content: Buffer; before: Buffer | null; note: string | null };

export type InstallPlan = {
  operation: string;
  writes: PlannedWrite[];
  reviewWrites: ReviewWrite[];
  deletions: PlannedDeletion[];
  reviewDeletions: DeletionApproval[];
  pending: string[];
  skipped: SkippedWrite[];
  proposedRecord: ManagedRecord;
};

/**
 * Build the reviewable plan for a managed setup operation.
 * ManagedConflict and InvalidRecord errors propagate: they stop the operation.
 *
 * The proposed record assumes every listed file change is approved: a pending write
 * is recorded with its proposed hash and a pending deletion is left out. The record
 * diff shown in one preview therefore is the diff that one approval round needs.
 * The record approval covers only that complete set; while any listed change still
 * lacks its approval, the plan stays pending and names the missing approvals.
 * root is the target Git root.
 */
export function buildInstallPlan(root: string, profile: Profile, operation: string, {
  approvals = new Map(),
  deletionApprovals = new Map(),
  ignoreContent = null,
  includeOptional = [],
  outputs = collectOutputs(profile, includeOptional),
  extraOutputs = new Map(),
  localWrites = new Map(),
}: InstallPlanOptions = {}): InstallPlan {
  outputs = new Map([...outputs, ...extraOutputs]);
  const existing = loadRecord(root);
  const pending: string[] = [];
  const writes: PlannedWrite[] = [];
  const reviewWrites: ReviewWrite[] = [];
  // Optional local writes left out for lack of approval; they do not stop the plan.
  const skipped: SkippedWrite[] = [];
  const proposedRecord: ManagedRecord = new Map();
  // Recorded files and deletions whose approval is still missing; the record covers them.
  const missing: string[] = [];

  for (const [destination, content] of outputs) {
    let plan: PlannedWrite | undefined;
    try {
      plan = classifyWrite(root, destination, content, existing, operation, approvals.get(destination));
    } catch (error) {
      if (!(error instanceof ApprovalRequired)) throw error;
      pending.push(error.message);
      missing.push(destination);
      reviewWrites.push({ destination, content, before: readCurrent(root, destination), action: "approval-required" });
    }
    if (plan) writes.push(plan);
    // Recorded as if approved, so the record proposal does not depend on the approvals.
    proposedRecord.set(destination, { profile_id: profile.profileId, output_sha256: sha256(content) });
  }

  const deletions: PlannedDeletion[] = [];
  const reviewDeletions: DeletionApproval[] = [];
  for (const destination of existing.keys()) {
    if (outputs.has(destination)) continue;
    let deletion: PlannedDeletion | null;
    try {
      deletion = classifyDeletion(root, destination, existing, operation, deletionApprovals.get(destination));
    } catch (error) {
      if (!(error instanceof ApprovalRequired)) throw error;
      pending.push(error.message);
      missing.push(destination);
      const before = readCurrent(root, destination);
      if (before !== null) reviewDeletions.push(deletionApproval(operation, destination, sha256(before)));
      // Left out of the proposed record as if the deletion were approved.
      continue;
    }
    if (deletion !== null) deletions.push(deletion);
  }

  for (const [destination, value] of localWrites) {
    const local: Exclude<LocalWrite, Buffer> = Buffer.isBuffer(value) ? { content: value } : value;
    const { content, optional = false, note = null } = local;
    const before = readCurrent(root, destination);
    if (before !== null && before.equals(content)) {
      writes.push({ destination, content, before, action: "unchanged" });
      continue;
    }
    try {
      writes.push(classifyWrite(root, destination, content, new Map(), operation, approvals.get(destination)));
    } catch (error) {
      if (!(error instanceof ApprovalRequired)) throw error;
      if (optional) {
        reviewWrites.push({ destination, content, before, action: "approval-required", optional: true, note });
        skipped.push({ destination, content, before, note });
        continue;
      }
      pending.push(error.message);
      reviewWrites.push({ destination, content, before, action: "approval-required" });
    }
  }

  if (ignoreContent !== null) {
    try {
      writes.push(classifyWrite(root, ".gitignore", ignoreContent, existing, operation, approvals.get(".gitignore")));
    } catch (error) {
      if (!(error instanceof ApprovalRequired)) throw error;
      pending.push(error.message);
      reviewWrites.push({ destination: ".gitignore", content: ignoreContent, before: readCurrent(root, ".gitignore"), action: "approval-required" });
    }
  }

  // Recorded files that are gone and that this setup does not write. A file the toolkit no longer ships
  // needs nothing: its entry is left out of the proposed record, which the record diff shows. A file it
  // still ships (team settings, a deselected skill or script) may be gone by accident and stops the setup.
  const gone = [...existing.keys()].filter((destination) => !outputs.has(destination) && readCurrent(root, destination) === null);
  if (gone.length) {
    const isShipped = shippedFiles();
    for (const destination of gone) {
      if (isShipped(destination)) pending.push(`managed file is missing; refusing to recreate without resolution: ${destination}`);
    }
  }

  // The record protects itself: an existing record is treated as managed output.
  const stateContent = serializeRecord(proposedRecord);
  const currentState = readCurrent(root, RECORD_PATH);
  const stateRecord: ManagedRecord = currentState === null
    ? new Map()
    : new Map([[RECORD_PATH, { profile_id: STATE_PROFILE_ID, output_sha256: sha256(currentState) }]]);
  try {
    const stateWrite = classifyWrite(root, RECORD_PATH, stateContent, stateRecord, operation, approvals.get(RECORD_PATH));
    writes.push(stateWrite);
    if (stateWrite.action === "update" && missing.length) {
      pending.push(`${RECORD_PATH} approval covers all listed changes; still missing approval for: ${missing.join(", ")}`);
    }
  } catch (error) {
    if (!(error instanceof ApprovalRequired)) throw error;
    pending.push(error.message);
    reviewWrites.push({ destination: RECORD_PATH, content: stateContent, before: currentState, action: "approval-required" });
  }

  return { operation, writes, reviewWrites, deletions, reviewDeletions, pending, skipped, proposedRecord };
}
