// The launch is a pure function of the host, the phase worktrees and the paths; only
// start() runs it. Claude Code starts in the documentation repository on every host and
// attaches the phase worktrees (Claude Code and Codex CLI --add-dir, VS Code --add);
// code worktrees are never the session folder.

import { shellWord } from "./check-run.ts";
import { TaskError } from "./errors.ts";
import type { PhaseDocument, PlanPhase } from "./plan-phases.ts";

export type PhaseWorktree = { repository: string; path: string };
export type LaunchContext = {
  slug: string; worktrees: PhaseWorktree[]; docRepo: string; taskDir: string; planPath: string;
  phase: { number: number; title: string }; branch: string | null; verification?: PlanPhase["verification"];
  /** What planPath is; default plan. It decides the skill. */
  document?: PhaseDocument["kind"];
};
/** The skill that implements a plan or a structure outline. */
export const implementSkill = (kind: PhaseDocument["kind"]) => (kind === "outline" ? "implement-outline" : "implement-plan");
/** The step of an implementation session: `implement p<phase>`, without a phase `implement`. */
export const implementStep = (phase?: number) => (phase === undefined ? "implement" : `implement p${phase}`);
/** The session name: `<slug>: <step>`. */
export const sessionName = (slug: string, phase?: number) => `${slug}: ${implementStep(phase)}`;

export type Launch = {
  host: string; label: string; cwd: string; command: string; args: string[];
  prompt: string; attached: string[]; notes: string[];
};

/** Hosts the toolkit generates for; every host opens in the documentation repository. */
export const LAUNCH_HOSTS: Readonly<Record<string, { label: string }>> = Object.freeze({
  "claude-code": { label: "Claude Code" },
  "copilot-vscode": { label: "Copilot in VS Code" },
  "codex-cli": { label: "Codex CLI" },
});

/** One line for the session's first prompt: plan, phase, task folder, worktrees, checks. */
export function sessionPrompt(
  { slug, planPath, phase, taskDir, branch, worktrees, verification, document = "plan" }: Omit<LaunchContext, "docRepo"> & Required<Pick<LaunchContext, "verification">>,
) {
  const parts = [`Task ${slug}: implement phase ${phase.number} (${phase.title}) of ${planPath} with /${implementSkill(document)}.`];
  parts.push(`Task folder: ${taskDir}; record progress and status there.`);
  parts.push(`Edit code only in the attached worktrees ${worktrees.map((item) => `${item.path} (${item.repository})`).join(", ")} on branch ${branch}; commit code per worktree and task files separately in the documentation repository.`);
  parts.push("This session runs in the documentation repository: the code repositories' own instructions do not load, so read them in each worktree and run the plan's verification commands there.");
  if (verification.length) {
    parts.push(`Verification: ${verification.map((item) => `${item.repository}: ${item.command}`).join("; ")}.`);
  }
  return parts.join(" ");
}

/**
 * How to open the implementation session; pure, starts nothing. Every host opens in
 * the documentation repository (its skills load there) and attaches the phase
 * worktrees: Claude Code `claude '<prompt>' --add-dir <worktree>... --name '<slug>: implement p<n>'`, Copilot in VS
 * Code `code . --add <worktree>...` (the prompt is printed for the chat), Codex CLI
 * `codex '<prompt>' --add-dir <worktree>...` (prompt first, as for Claude Code, so a
 * multi-value --add-dir cannot take it as a directory). The runtime result of the attachment is
 * recorded in docs/host-compatibility.md.
 * @param host claude-code | copilot-vscode | codex-cli
 */
export function launchCommand(
  host: string, { slug, worktrees, docRepo, taskDir, planPath, phase, branch, verification = [], document }: LaunchContext,
): Launch {
  const profile = LAUNCH_HOSTS[host];
  if (!profile) throw new TaskError(`unknown host: ${host} (choices: ${Object.keys(LAUNCH_HOSTS).join(", ")})`);
  if (!worktrees.length) throw new TaskError("task start needs at least one phase worktree");
  const prompt = sessionPrompt({ slug, planPath, phase, taskDir, branch, worktrees, verification, document });
  const attached = worktrees.map((item) => item.path);
  const checks = verification.length
    ? verification.map((item) => `${item.repository}: ${item.command}`)
    : ["the plan names no verification commands for this phase"];
  const notes = [
    "the session opens in the documentation repository; code worktrees are attached, never the session folder",
    `code-repo checks come from the plan: ${checks.join("; ")}`,
  ];
  const base = { host, label: profile.label, cwd: docRepo, prompt, attached };
  if (host === "claude-code") {
    return { ...base, command: "claude", args: [prompt, ...attached.flatMap((path) => ["--add-dir", path]), "--name", sessionName(slug, phase.number)], notes };
  }
  if (host === "copilot-vscode") {
    return {
      ...base, command: "code", args: [".", ...attached.flatMap((path) => ["--add", path])],
      notes: [...notes, `first prompt for the session: ${prompt}`],
    };
  }
  return { ...base, command: "codex", args: [prompt, ...attached.flatMap((path) => ["--add-dir", path])], notes };
}

/** The launch as one shell line: cd <cwd> && <command> <args>. */
export function launchLine(launch: Launch) {
  return `cd ${shellWord(launch.cwd)} && ${[launch.command, ...launch.args].map(shellWord).join(" ")}`;
}
