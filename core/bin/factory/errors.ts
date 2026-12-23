import { ScriptError } from "../shared/errors.ts";

/** A wrong argument of the caller. Everything that goes wrong in a session is a result instead. */
export class FactoryError extends ScriptError {}
