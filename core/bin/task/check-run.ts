// With --fix in a terminal `check` offers each available fix and runs its Git commands
// only after an explicit "y"; without a terminal it never fixes. Apart from such
// confirmed fixes the script changes nothing but tasks/<slug>/status.json.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

import { git } from "../shared/git.ts";
import type { Out } from "../shared/output.ts";
import { inspectTask } from "./check.ts";
import type { Finding, Fix, GitCommand } from "./check.ts";

/** Exit codes of the check: in sync, warnings only, blocked (also any error). */
export const CHECK_EXIT = Object.freeze({ ok: 0, warn: 1, block: 2 });

export const MARKS = { ok: "\u2713", info: "\u00b7", warn: "\u26a0", block: "\u2717" };

/** Exit code for a list of findings. */
export function checkExit(findings: Finding[]) {
  if (findings.some((item) => item.level === "block")) return CHECK_EXIT.block;
  return findings.some((item) => item.level === "warn") ? CHECK_EXIT.warn : CHECK_EXIT.ok;
}

export const shellWord = (word: string) => (/^[A-Za-z0-9_./:@+=-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

export const commandLine = ({ cwd, args }: GitCommand) => ["git", "-C", cwd, ...args].map(shellWord).join(" ");

export function report(slug: string, findings: Finding[], out: Out, { fix }: { fix: boolean }) {
  out(`task check: ${slug}\n`);
  for (const item of findings) {
    out(`  ${MARKS[item.level]} ${item.subject.padEnd(11)} ${item.text}\n`);
    for (const note of item.notes) out(`      ${note}\n`);
    if (item.fix) {
      out(`      fix: ${item.fix.description}${fix ? "" : "  (run task.ts check " + slug + " --fix in a terminal; it asks first)"}\n`);
    }
  }
  const blocks = findings.filter((item) => item.level === "block").length;
  const warnings = findings.filter((item) => item.level === "warn").length;
  if (blocks) {
    out(`  \u2192 blocked: ${blocks} hard mismatch(es); the task does not continue until they are fixed\n`);
  } else if (warnings) {
    out(`  \u2192 ${warnings} warning(s); work can continue\n`);
  } else {
    out("  \u2192 in sync\n");
  }
}

/** Ask one question on the terminal; true only for y or yes. */
export async function askTerminal(question: string) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise<string>((resolve) => {
      prompt.question(question, resolve);
      prompt.once("close", () => resolve(""));
    });
    return /^(y|yes)$/i.test(answer.trim());
  } finally {
    prompt.close();
  }
}

/**
 * Run the check and report it; with fix and an interactive terminal, offer each
 * available fix, run its commands only after confirm() answers true, and check again.
 * Non-interactive runs never fix. Returns the exit code of the last check.
 */
export async function runCheck(cwd: string, slug: string, {
  fix = false,
  interactive = Boolean(process.stdin.isTTY),
  confirm = askTerminal,
  out = (text) => process.stdout.write(text),
}: { fix?: boolean; interactive?: boolean; confirm?: (question: string) => Promise<boolean>; out?: Out } = {}) {
  let findings = await inspectTask(cwd, slug);
  report(slug, findings, out, { fix });
  const fixes = findings.filter((item): item is Finding & { fix: Fix } => Boolean(item.fix));
  if (!fix || !fixes.length) return checkExit(findings);
  if (!interactive) {
    out("Fixes run only after confirmation in a terminal; this run is not interactive, so nothing was changed.\n");
    return checkExit(findings);
  }
  let applied = 0;
  for (const item of fixes) {
    out(`\n${item.subject}: ${item.fix.description}\n`);
    for (const command of item.fix.commands) out(`  ${commandLine(command)}\n`);
    if (!(await confirm(`Apply this fix? [y/N] `))) {
      out("  skipped; nothing changed\n");
      continue;
    }
    let failed = false;
    for (const command of item.fix.commands) {
      if (command.args[0] === "worktree" && command.args[1] === "add") mkdirSync(dirname(command.args[command.args.length - 2]), { recursive: true });
      const result = git(command.cwd, ...command.args);
      if (result.status !== 0) {
        out(`  failed: ${commandLine(command)}: ${result.stderr || result.stdout}\n`);
        failed = true;
        break;
      }
    }
    if (!failed) {
      applied += 1;
      out("  applied\n");
    }
  }
  if (!applied) return checkExit(findings);
  out("\n");
  findings = await inspectTask(cwd, slug);
  report(slug, findings, out, { fix: false });
  return checkExit(findings);
}
