/** Base of every error the scripts report as one line instead of a stack trace. */
export class ScriptError extends Error {}

/** The message of a caught value; what the scripts catch is always an Error. */
export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
