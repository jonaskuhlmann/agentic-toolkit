import { ScriptError } from "../shared/errors.ts";

export class WorkspaceError extends ScriptError {}

/** An invalid command line; the only error that is printed with the usage line. */
export class WorkspaceUsageError extends WorkspaceError {}
