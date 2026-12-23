import type { Out } from "../shared/output.ts";
import { inspect } from "./context.ts";
import type { WorkspaceContext } from "./context.ts";
import { describeSettingsRow, inspectSettingsFiles, readManagedRecord, settingsFindings } from "./settings.ts";

/** Print path, branch, commit and ahead/behind (local refs, no fetch) per repository. */
export function status(context: WorkspaceContext, { out = (text) => process.stdout.write(text) }: { out?: Out } = {}) {
  out(`workspace root: ${context.workspaceRoot}\n`);
  for (const entry of context.repositories) {
    const state = inspect(entry);
    const name = `${entry.name}${entry.self ? " (this repository)" : ""}`;
    if (state.state === "missing") {
      out(`${entry.role.padEnd(9)} ${name}: missing at ${entry.path} (run workspace.ts sync)\n`);
      continue;
    }
    const tracking = state.ahead === null ? `no origin/${entry.branch}` : `ahead ${state.ahead}, behind ${state.behind} of origin/${entry.branch}`;
    out(`${entry.role.padEnd(9)} ${name}: ${entry.path} on ${state.branch} at ${state.commit ?? "(no commit)"}; ${tracking}\n`);
  }
  const rows = inspectSettingsFiles(context.root);
  const findings = settingsFindings(rows).length;
  out(`settings: ${findings ? `${findings} need${findings === 1 ? "s" : ""} attention` : "no findings"}\n`);
  for (const row of rows) out(`  ${describeSettingsRow(row)}\n`);
  // The installed script cannot know the toolkit a person runs; it names the version
  // that last wrote the managed files, which setup compares with its own (rerun, join).
  const version = readManagedRecord(context.root)?.toolkit_version;
  out(`  toolkit: managed files written by agentic-toolkit ${typeof version === "string" && version ? version : "(unknown; no readable managed.json)"}\n`);
}
