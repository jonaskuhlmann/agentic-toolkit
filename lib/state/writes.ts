// Classify proposed writes and deletions against the ownership record, then apply them.
import { existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";

import { approval, deletionApproval, sameApproval, sameDeletionApproval } from "./approvals.ts";
import type { ChangeApproval, DeletionApproval } from "./approvals.ts";
import { ApprovalRequired, InvalidRecord, ManagedConflict, UnsafePath } from "./errors.ts";
import { LOCAL_PATH, isSymlink, readCurrent, resolveDestination, validatedRelativePath } from "./paths.ts";
import { sha256 } from "./record.ts";
import type { ManagedRecord } from "./record.ts";
import { writeBytes } from "./write-bytes.ts";

export type WriteAction = "create" | "adopt" | "update" | "unchanged";
export type PlannedWrite = { destination: string; content: Buffer; before: Buffer | null; action: WriteAction };
export type PlannedDeletion = { destination: string; before: Buffer };

/** Classify one proposed write against the current bytes and the ownership record. */
export function classifyWrite(
  root: string,
  destination: string,
  proposed: Buffer,
  record: ManagedRecord,
  operation: string,
  granted: ChangeApproval | null = null,
): PlannedWrite {
  const relative = validatedRelativePath(destination);
  if (relative === LOCAL_PATH) {
    throw new UnsafePath("personal local settings cannot be managed as shared output");
  }
  const path = resolveDestination(root, relative);
  const current = readCurrent(path);
  const managed = record.get(relative);
  const proposedHash = sha256(proposed);
  const beforeHash = current === null ? null : sha256(current);
  const expected = approval(operation, relative, beforeHash, proposedHash);

  if (managed === undefined) {
    if (current === null) return { destination: relative, content: proposed, before: null, action: "create" };
    if (!sameApproval(granted, expected)) {
      throw new ApprovalRequired(`existing unowned file requires approval: ${relative}`);
    }
    return { destination: relative, content: proposed, before: current, action: current.equals(proposed) ? "adopt" : "update" };
  }
  if (typeof managed.output_sha256 !== "string") throw new InvalidRecord(`invalid ownership entry for ${relative}`);
  if (current === null) {
    throw new ManagedConflict(`managed file is missing; refusing to recreate without resolution: ${relative}`);
  }
  if (beforeHash === proposedHash) return { destination: relative, content: proposed, before: current, action: "unchanged" };
  if (beforeHash !== managed.output_sha256) {
    throw new ManagedConflict(`local changes conflict with the proposed update: ${relative}`);
  }
  if (!sameApproval(granted, expected)) {
    throw new ApprovalRequired(`managed-file diff requires approval: ${relative}`);
  }
  return { destination: relative, content: proposed, before: current, action: "update" };
}

/** Classify removal of an obsolete managed file. Returns null when it is already gone. */
export function classifyDeletion(
  root: string,
  destination: string,
  record: ManagedRecord,
  operation: string,
  granted: DeletionApproval | null = null,
): PlannedDeletion | null {
  const relative = validatedRelativePath(destination);
  const managed = record.get(relative);
  if (managed === undefined) throw new InvalidRecord(`unowned file is not a deletion candidate: ${relative}`);
  const path = resolveDestination(root, relative);
  if (!existsSync(path)) return null;
  const current = readFileSync(path);
  const currentHash = sha256(current);
  if (currentHash !== managed.output_sha256) {
    throw new ManagedConflict(`modified obsolete file requires manual resolution: ${relative}`);
  }
  if (!sameDeletionApproval(granted, deletionApproval(operation, relative, currentHash))) {
    throw new ApprovalRequired(`managed-file deletion requires separate approval: ${relative}`);
  }
  return { destination: relative, before: current };
}

/** Apply a classified write after rechecking the previewed bytes. */
export function applyWrite(root: string, plan: PlannedWrite): WriteAction {
  const path = resolveDestination(root, plan.destination);
  mkdirSync(dirname(path), { recursive: true });
  resolveDestination(root, plan.destination);
  if (isSymlink(path)) throw new UnsafePath(`destination became a symlink: ${plan.destination}`);
  const current = readCurrent(path);
  if (plan.action === "unchanged") {
    if (current === null || !current.equals(plan.content)) {
      throw new ManagedConflict(`file changed after preview: ${plan.destination}`);
    }
    return "unchanged";
  }
  const matches = current === null ? plan.before === null : plan.before !== null && current.equals(plan.before);
  if (!matches) throw new ManagedConflict(`file changed after preview: ${plan.destination}`);
  writeBytes(path, plan.before, plan.content);
  return plan.action;
}

/** The write hook of a setup; tests inject failures through it. */
export type ApplyWrite = typeof applyWrite;

/** Delete a classified obsolete file after rechecking the previewed bytes. */
export function applyDeletion(root: string, plan: PlannedDeletion): void {
  const path = resolveDestination(root, plan.destination);
  const current = existsSync(path) && lstatSync(path).isFile() ? readFileSync(path) : null;
  if (current === null || !current.equals(plan.before)) {
    throw new ManagedConflict(`file changed after deletion preview: ${plan.destination}`);
  }
  unlinkSync(path);
}
