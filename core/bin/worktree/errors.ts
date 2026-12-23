import { ScriptError } from "../shared/errors.ts";

export class WorktreeError extends ScriptError {}

/** An invalid command line; the only error that is printed with the usage line. */
export class WorktreeUsageError extends WorktreeError {}
