// Files of the installed scripts: each entry core/bin/<name>.ts with its module folder
// core/bin/<name>/. The folders shared/ and factory/ have no entry and ship with task.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { STATE_DIR } from "./state/paths.ts";
import { TOOLKIT_ROOT } from "./profiles.ts";

const SOURCE = join(TOOLKIT_ROOT, "core", "bin");

/** Target path of a script file, for example .agentic-toolkit/bin/task.ts. */
const scriptPath = (file: string) => `${STATE_DIR}/bin/${file}`;

/** Managed files below bin/ of every script. */
export function allScriptOutputs(): Map<string, Buffer> {
  return scriptOutputs(...new Set(readdirSync(SOURCE).map((name) => name.replace(/\.ts$/, ""))));
}

/** Managed files below bin/ for the given script names: entry file and module folder. */
export function scriptOutputs(...names: string[]): Map<string, Buffer> {
  const files = names.flatMap((name) => [
    ...(existsSync(join(SOURCE, `${name}.ts`)) ? [`${name}.ts`] : []),
    ...(existsSync(join(SOURCE, name)) ? readdirSync(join(SOURCE, name)).filter((file) => /\.(ts|md)$/.test(file)).sort().map((file) => `${name}/${file}`) : []),
  ]);
  return new Map(files.map((file): [string, Buffer] => [scriptPath(file), readFileSync(join(SOURCE, ...file.split("/")))]));
}
