// Which target files this toolkit version can write at all, in any setup: for every host, with
// every optional skill, script and settings file. A recorded file outside this set is a leftover
// of an earlier version, such as the .mjs scripts of 1.5.0.
import { SETTINGS_FILES } from "../core/bin/workspace.ts";
import { collectOutputs, listHosts, loadProfile } from "./profiles.ts";
import { allScriptOutputs } from "./script-files.ts";

function isSettingsFile(destination: string): boolean {
  return SETTINGS_FILES.some(({ path, pattern }) => (pattern
    ? destination.startsWith(path.slice(0, path.lastIndexOf("/") + 1)) && destination.endsWith(".json")
    : destination === path));
}

/** Returns the test for one destination; create it only when needed, it reads every shipped file. */
export function shippedFiles(): (destination: string) => boolean {
  const generated = new Set(allScriptOutputs().keys());
  for (const host of listHosts()) {
    const profile = loadProfile(host);
    for (const destination of collectOutputs(profile, profile.optionalSkills.map(([name]) => name)).keys()) generated.add(destination);
  }
  return (destination) => generated.has(destination) || isSettingsFile(destination);
}
