// Separate output generation (ported from the removed Python CLI).
// Writes ordinary files into a directory outside the target and toolkit trees;
// nothing is applied to or managed in the target.
import { existsSync, readFileSync } from "node:fs";

import { parseApprovals } from "./state/approvals.ts";
import { ApprovalRequired, ManagedStateError } from "./state/errors.ts";
import { resolveDestination } from "./state/paths.ts";
import { sha256 } from "./state/record.ts";
import { applyWrite } from "./state/writes.ts";
import { previewWrite } from "./preview.ts";
import { TOOLKIT_ROOT, collectOutputs, expandHome, isWithin, resolveLoose } from "./profiles.ts";

export class GenerationError extends ManagedStateError {
  constructor(message) {
    super(message);
    this.name = "GenerationError";
  }
}

/**
 * Generate profile outputs into a separate directory.
 * @param {object} options
 * @param {string} options.root target Git root (already resolved)
 * @param {object} options.profile loaded host profile
 * @param {string} options.outputDir requested output directory
 * @param {string[]} [options.includeOptional]
 * @param {string[]} [options.approveChange]
 * @param {boolean} [options.authorize]
 * @param {boolean} [options.nonInteractive]
 * @param {() => Promise<boolean>} [options.confirm] interactive authorization
 * @param {(text: string) => void} [options.out]
 * @returns {Promise<number>} exit code
 */
export async function runGeneration({
  root,
  profile,
  outputDir,
  includeOptional = [],
  approveChange = [],
  authorize = false,
  nonInteractive = false,
  confirm = async () => false,
  out = (text) => process.stdout.write(text),
}) {
  const destinationRoot = resolveLoose(expandHome(outputDir));
  if (
    isWithin(destinationRoot, root) ||
    isWithin(root, destinationRoot) ||
    isWithin(destinationRoot, TOOLKIT_ROOT) ||
    isWithin(TOOLKIT_ROOT, destinationRoot)
  ) {
    throw new GenerationError("separate output directory must be outside the target and toolkit trees");
  }
  const outputs = collectOutputs(profile, includeOptional);
  const approvals = parseApprovals(approveChange, "generate");
  const plans = [];
  for (const [relative, content] of outputs) {
    const path = resolveDestination(destinationRoot, relative);
    const before = existsSync(path) ? readFileSync(path) : null;
    if (before === null) {
      plans.push({ destination: relative, content, before: null, action: "create" });
      continue;
    }
    if (before.equals(content)) {
      plans.push({ destination: relative, content, before, action: "unchanged" });
      continue;
    }
    const approval = approvals.get(relative);
    if (!approval || approval.before !== sha256(before) || approval.after !== sha256(content)) {
      throw new ApprovalRequired(`existing generated output requires approval: ${relative}`);
    }
    plans.push({ destination: relative, content, before, action: "update" });
  }
  for (const plan of plans) {
    previewWrite(out, plan.destination, plan.content, plan.before, plan.action);
  }
  if (!authorize && (nonInteractive || !(await confirm()))) {
    out("Cancelled; no output files written.\n");
    return 2;
  }
  for (const plan of plans) {
    applyWrite(destinationRoot, plan);
  }
  const count = plans.filter((plan) => plan.action !== "unchanged").length;
  out(`Generated ${count} file(s) in ${destinationRoot}.\n`);
  return 0;
}
