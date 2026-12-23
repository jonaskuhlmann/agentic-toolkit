// Hash-bound approvals for --approve-change and --approve-delete.
import { ManagedStateError } from "./errors.ts";

export type ChangeApproval = { operation: string; destination: string; before: string | null; after: string };
export type DeletionApproval = { operation: string; destination: string; before: string };

/** Hash-bound approval of one existing-file write. `before` is null for a missing file. */
export function approval(operation: string, destination: string, before: string | null, after: string): ChangeApproval {
  return { operation, destination, before, after };
}

/** Hash-bound approval of one managed-file deletion. */
export function deletionApproval(operation: string, destination: string, before: string): DeletionApproval {
  return { operation, destination, before };
}

/** Parse --approve-change PATH=BEFORE:AFTER values; "-" marks a missing before-hash. */
export function parseApprovals(values: string[], operation: string): Map<string, ChangeApproval> {
  const approvals = new Map<string, ChangeApproval>();
  for (const value of values) {
    const equals = value.indexOf("=");
    const colon = equals < 0 ? -1 : value.indexOf(":", equals + 1);
    if (equals < 0 || colon < 0) throw new ManagedStateError(`invalid --approve-change value: ${value}`);
    const destination = value.slice(0, equals);
    const before = value.slice(equals + 1, colon);
    approvals.set(destination, approval(operation, destination, before === "-" ? null : before, value.slice(colon + 1)));
  }
  return approvals;
}

/** Parse --approve-delete PATH=SHA256 values. */
export function parseDeletionApprovals(values: string[], operation: string): Map<string, DeletionApproval> {
  const approvals = new Map<string, DeletionApproval>();
  for (const value of values) {
    const equals = value.indexOf("=");
    if (equals < 0) throw new ManagedStateError(`invalid --approve-delete value: ${value}`);
    const destination = value.slice(0, equals);
    approvals.set(destination, deletionApproval(operation, destination, value.slice(equals + 1)));
  }
  return approvals;
}

export function sameApproval(left: ChangeApproval | null | undefined, right: ChangeApproval): boolean {
  return (
    left != null &&
    left.operation === right.operation &&
    left.destination === right.destination &&
    left.before === right.before &&
    left.after === right.after
  );
}

export function sameDeletionApproval(left: DeletionApproval | null | undefined, right: DeletionApproval): boolean {
  return (
    left != null &&
    left.operation === right.operation &&
    left.destination === right.destination &&
    left.before === right.before
  );
}
