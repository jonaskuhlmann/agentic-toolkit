// Errors of the managed-state modules; the subclasses tell the caller what to do next.

export class ManagedStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManagedStateError";
  }
}

/** An existing-file operation lacks a matching concrete approval. */
export class ApprovalRequired extends ManagedStateError {
  constructor(message: string) {
    super(message);
    this.name = "ApprovalRequired";
  }
}

/** A managed file has local bytes that conflict with its recorded output. */
export class ManagedConflict extends ManagedStateError {
  constructor(message: string) {
    super(message);
    this.name = "ManagedConflict";
  }
}

/** A destination escapes the target root or traverses a symlink. */
export class UnsafePath extends ManagedStateError {
  constructor(message: string) {
    super(message);
    this.name = "UnsafePath";
  }
}

/** The shared management record or local preferences are malformed or ambiguous. */
export class InvalidRecord extends ManagedStateError {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRecord";
  }
}
