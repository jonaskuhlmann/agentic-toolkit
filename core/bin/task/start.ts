// `start` opens the implementation session of a Documentation Repo task: it runs the
// check (exit 2 opens nothing), takes the current phase (the first phase with an unchecked
// box, or --phase) of the latest plan, or of the latest structure outline without a plan,
// requires every repository of the phase's `Repositories:` line to be bound, and opens the
// team host. --print prints the command and changes nothing; otherwise the task state
// moves to implementing before the host starts. run.ts reads the task with the same steps.

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import { ScriptError } from "../shared/errors.ts";
import { entryExists, isObject, realOrSelf } from "../shared/files.ts";
import type { Out } from "../shared/output.ts";
import { SLUG } from "../shared/task-slug.ts";
import { readSetting } from "../shared/team-settings.ts";
import type { WorkspaceContext } from "../workspace/context.ts";
import { mainRootOf } from "./bind.ts";
import { CHECK_EXIT, MARKS, runCheck } from "./check-run.ts";
import { loadWorkspaceModule } from "./check.ts";
import { TaskError, TaskUsageError } from "./errors.ts";
import { implementStep, launchCommand, launchLine } from "./launch.ts";
import { appendEntry, localIso } from "./session-map.ts";
import { parsePlanPhases, phaseDocument, selectPhase } from "./plan-phases.ts";
import type { PlanPhase } from "./plan-phases.ts";
import { changeStatus } from "./status-command.ts";
import { CLOSED, readStatus, taskDirectoryOf, workingRoot } from "./status.ts";

/** The team host: hosts[0] of .agentic-toolkit/project.json, else host of local.json. */
export function teamHost(root: string): string {
  const project = readSetting(root, "project.json");
  if (project !== null) {
    if (!isObject(project) || !Array.isArray(project.hosts) || project.hosts.length !== 1 || typeof project.hosts[0] !== "string") {
      throw new TaskError(".agentic-toolkit/project.json must list exactly one host in hosts");
    }
    return project.hosts[0];
  }
  const local = readSetting(root, "local.json");
  if (!isObject(local) || typeof local.host !== "string") {
    throw new TaskError("no team host: .agentic-toolkit/project.json is missing and local.json names no host");
  }
  return local.host;
}

type Command = "start" | "run";

/**
 * The task as start and run read it from the documentation repository: workspace, binding,
 * plan or outline and its phases. Throws TaskError naming the next step when something is missing.
 */
export async function prepareTask(cwd: string, slug: string, command: Command) {
  const root = workingRoot(cwd);
  const main = mainRootOf(root);
  const workspace = await loadWorkspaceModule();
  if (!workspace) throw new TaskError(`task ${command} needs .agentic-toolkit/bin/workspace.ts (workspace location)`);
  let context: WorkspaceContext;
  try {
    context = workspace.loadContext(main);
  } catch (error) {
    if (!(error instanceof ScriptError)) throw error;
    throw new TaskError(`task ${command} needs a team workspace: ${error.message}`);
  }
  if (context.self.role !== "documentation" || realOrSelf(root) !== realOrSelf(main)) {
    throw new TaskError(
      `task ${command} opens the code worktrees of a Documentation Repo task; run it from the Documentation Repo's checkout` +
      (context.self.role === "documentation" ? "" : " (this workspace has no documentation repository; open the task worktree directly)"),
    );
  }
  const taskDirectory = taskDirectoryOf(root, slug);
  const read = readStatus(taskDirectory);
  if (read.source !== "file") throw new TaskError(`tasks/${slug}/ has no status.json; create it with: task.ts status ${slug} --init`);
  if (CLOSED.includes(read.status.state)) throw new TaskError(`task is ${read.status.state}; no implementation session is opened`);
  const document = phaseDocument(taskDirectory);
  if (!document) {
    throw new TaskError(`tasks/${slug}/ has no plan (NN-plan-<name>.md) or structure outline (NN-structure-outline-<name>.md); write a plan with /create-plan`);
  }
  const planPath = join(taskDirectory, document.name);
  const phases = parsePlanPhases(readFileSync(planPath, "utf8"));
  return { command, root, main, context, slug, taskDirectory, document, planPath, phases, binding: read.status.binding };
}

type Task = Awaited<ReturnType<typeof prepareTask>>;

/** selectPhase with the document named in the error. */
export function choosePhase({ slug, document, phases }: Task, number?: number) {
  try {
    return selectPhase(phases, number);
  } catch (error) {
    if (error instanceof ScriptError) throw new TaskError(`tasks/${slug}/${document.name}: ${error.message}`);
    throw error;
  }
}

/** The repositories of a phase: a Repositories: line, and every one it names bound to the task. */
export function phaseRepositories({ command, slug, document, binding }: Task, phase: PlanPhase) {
  const where = `phase ${phase.number} of tasks/${slug}/${document.name}`;
  if (phase.repositories === null) {
    throw new TaskError(`${where} has no Repositories: line; add it (${document.kind === "plan" ? "iterate-plan" : "iterate-structure-outline"}) so task ${command} knows which worktrees to open`);
  }
  const unbound = phase.repositories.filter((name) => !binding.repositories.includes(name));
  if (unbound.length) {
    throw new TaskError(
      `${where} names ${unbound.join(", ")}, not bound to the task; create the worktree first: ` +
      unbound.map((name) => `bun .agentic-toolkit/bin/worktree.ts ${slug} --repo ${name}`).join("; "),
    );
  }
  return phase.repositories;
}

/** The task's worktrees of these repositories; all of them must exist. */
export function taskWorktrees({ context, slug }: Task, repositories: string[]) {
  const worktrees = repositories.map((repository) => ({ repository, path: join(context.workspaceRoot, "worktrees", repository, slug) }));
  const missing = worktrees.filter((item) => !entryExists(item.path));
  if (missing.length) throw new TaskError(`worktree missing at ${missing.map((item) => item.path).join(", ")}; run task.ts check ${slug} --fix`);
  return worktrees;
}

/**
 * Everything start needs after a passing check: the task, one phase, its worktrees, the
 * host and the launch.
 */
export async function prepareStart(cwd: string, slug: string, { phase: number, command = "start" }: { phase?: number; command?: Command } = {}) {
  const task = await prepareTask(cwd, slug, command);
  const { root, main, context, taskDirectory, document, planPath, binding } = task;
  const chosen = choosePhase(task, number);
  const repositories = phaseRepositories(task, chosen);
  if (!repositories.length) {
    throw new TaskError(`phase ${chosen.number} of tasks/${slug}/${document.name} changes no code repository (Repositories: none); work on it in the documentation repository`);
  }
  const worktrees = taskWorktrees(task, repositories);
  const host = teamHost(main);
  const launch = launchCommand(host, {
    slug, worktrees, docRepo: main, taskDir: taskDirectory, planPath,
    phase: chosen, branch: binding.branch, verification: chosen.verification, document: document.kind,
  });
  const shown = (path: string) => {
    const rest = relative(context.workspaceRoot, path);
    return rest && !rest.startsWith("..") && !isAbsolute(rest) ? rest.split("\\").join("/") : path;
  };
  return { root, main, slug, taskDirectory, planName: document.name, document, phase: chosen, worktrees, branch: binding.branch, host, launch, shown, docName: context.self.name };
}

export function describeStart(prepared: Awaited<ReturnType<typeof prepareStart>>, out: Out) {
  const { slug, planName, document, phase, worktrees, branch, launch, shown, docName } = prepared;
  out(`task start: ${slug}\n`);
  out(`  ${MARKS.ok} ${document.kind} ${planName}, phase ${phase.number} "${phase.title}"   repos: ${worktrees.map((item) => item.repository).join(", ")}\n`);
  out(`  ${MARKS.ok} ${worktrees.length > 1 ? "worktrees" : "worktree"} on branch ${branch}\n`);
  out(`  \u2192 ${launch.label} in the documentation repository ${docName}\n`);
  for (const path of launch.attached) out(`    + attached: ${shown(path)}/\n`);
  for (const note of launch.notes) out(`    ${note}\n`);
}

/**
 * Run the check, then open the implementation session (or print its command).
 * The check's exit 2 stops before anything opens. Without print, the task state moves
 * to implementing (never back) before the host starts. Claude Code gets a session id chosen
 * here, and the link to the task is written before the start, so it works without the hook.
 * out receives the command with print; info receives the report (stderr with print).
 */
export async function runStart(cwd: string, slug: string, {
  phase,
  print = false,
  out = (text) => process.stdout.write(text),
  info = print ? (text) => process.stderr.write(text) : out,
  spawn = spawnSync,
  now = new Date(),
  newSessionId = randomUUID,
}: { phase?: number; print?: boolean; out?: Out; info?: Out; spawn?: typeof spawnSync; now?: Date; newSessionId?: () => string } = {}) {
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  const checked = await runCheck(cwd, slug, { out: info });
  if (checked === CHECK_EXIT.block) {
    info("task start: stopped by the check; nothing was opened\n");
    return CHECK_EXIT.block;
  }
  const prepared = await prepareStart(cwd, slug, { phase });
  describeStart(prepared, info);
  const line = launchLine(prepared.launch);
  if (print) {
    out(`${line}\n`);
    return 0;
  }
  changeStatus({
    root: prepared.root, slug, taskDirectory: prepared.taskDirectory,
    init: false, state: "implementing", responsible: undefined, assignees: undefined,
  }, { out: info, now });
  let { launch } = prepared;
  if (launch.host === "claude-code") {
    const session = newSessionId();
    try {
      // no title field: the name is already set by --name
      appendEntry(prepared.main, {
        at: localIso(now), session, kind: "task", slug,
        step: implementStep(prepared.phase.number),
      });
    } catch (error) {
      info(`warning: cannot record the session link in .agentic-toolkit/sessions.jsonl: ${error instanceof Error ? error.message : String(error)}\n`);
    }
    launch = { ...launch, args: [...launch.args, "--session-id", session] };
  }
  const openLine = launchLine(launch);
  info(`opening: ${openLine}\n`);
  const result = spawn(launch.command, launch.args, { cwd: launch.cwd, stdio: "inherit" });
  if (result.error) {
    throw new TaskError(`cannot start ${launch.command}: ${result.error.message}; run it yourself: ${openLine}`);
  }
  return result.status ?? 0;
}
