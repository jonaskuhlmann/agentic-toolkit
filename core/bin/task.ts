#!/usr/bin/env bun
// Read and advance the status of a task, installed by agentic-toolkit setup as
// .agentic-toolkit/bin/task.ts with its modules in task/ and shared/. Node standard
// library only.
//
// usage: bun .agentic-toolkit/bin/task.ts status <slug>
//        bun .agentic-toolkit/bin/task.ts status <slug> --init [--responsible <name>] [--assignees <a,b>]
//        bun .agentic-toolkit/bin/task.ts status <slug> [--state <state>] [--responsible <name>] [--assignees <a,b>]
//        bun .agentic-toolkit/bin/task.ts bind <slug> [<repository>] [--branch <branch>] [--rebind]
//        bun .agentic-toolkit/bin/task.ts check <slug> [--fix]
//        bun .agentic-toolkit/bin/task.ts start <slug> [--phase <n>] [--print]
//        bun .agentic-toolkit/bin/task.ts run <slug> [--phase <n>] [--json]
//        bun .agentic-toolkit/bin/task.ts use <slug|number> [--step <step>] [--session <id>]
//        bun .agentic-toolkit/bin/task.ts list
//        bun .agentic-toolkit/bin/task.ts hook          (Claude Code hook; reads JSON on stdin)

import { parseArgs } from "node:util";

import { ScriptError, errorMessage } from "./shared/errors.ts";
import type { Out } from "./shared/output.ts";
import { SLUG } from "./shared/task-slug.ts";
import { bind, bindMirrors, prepareBind } from "./task/bind.ts";
import type { PreparedBind } from "./task/bind.ts";
import { runCheck } from "./task/check-run.ts";
import { TaskError, TaskUsageError } from "./task/errors.ts";
import { collectTasks } from "./task/list.ts";
import { listText } from "./task/list-text.ts";
import { runExit, runText } from "./task/run-text.ts";
import { runImplement } from "./task/run.ts";
import { hookRoot, runHookCommand } from "./task/session-hook.ts";
import { runUse } from "./task/session-use.ts";
import { runStart } from "./task/start.ts";
import { changeStatus } from "./task/status-command.ts";
import type { StatusChange } from "./task/status-command.ts";
import { STATES, isState, taskDirectoryOf, validIdentity, validRepositoryName, workingRoot } from "./task/status.ts";
export { branchPrefix } from "./shared/team-settings.ts";
export { bind, bindMirrors, prepareBind } from "./task/bind.ts";
export { compareVersions } from "./task/check-git.ts";
export { CHECK_EXIT, runCheck } from "./task/check-run.ts";
export { TaskError } from "./task/errors.ts";
export { collectTasks } from "./task/list.ts";
export { listText } from "./task/list-text.ts";
export { launchCommand, launchLine } from "./task/launch.ts";
export { latestPlan, parsePlanPhases, phaseDocument, selectPhase } from "./task/plan-phases.ts";
export { parsePrompt } from "./task/session-call.ts";
export { runHook } from "./task/session-hook.ts";
export { runUse } from "./task/session-use.ts";
export { runImplement } from "./task/run.ts";
export { resolveTarget } from "./task/session-task.ts";
export { runStart } from "./task/start.ts";
export { LIFECYCLE, STATES, localDate, transition, validateStatus } from "./task/status.ts";

const USAGE =
  "usage: task.ts status <slug> [--init] [--state <state>] [--responsible <name>] [--assignees <a,b>]\n" +
  "       task.ts bind <slug> [<repository>] [--branch <branch>] [--rebind]\n" +
  "       task.ts check <slug> [--fix]\n" +
  "       task.ts start <slug> [--phase <n>] [--print]\n" +
  "       task.ts run <slug> [--phase <n>] [--json]\n" +
  "       task.ts use <slug|number> [--step <step>] [--session <id>]\n" +
  "       task.ts list\n" +
  "       task.ts hook\n";

export const COMMANDS = ["status", "bind", "check", "start", "run", "use", "list"] as const;

/** A parsed command line. */
export type Command =
  | { help?: undefined; command: "start"; cwd: string; slug: string; phase: number | undefined; print: boolean }
  | { help?: undefined; command: "run"; cwd: string; slug: string; phase: number | undefined; json: boolean }
  | { help?: undefined; command: "use"; cwd: string; target: string; step: string | undefined; session: string | undefined }
  | { help?: undefined; command: "list"; cwd: string }
  | { help?: undefined; command: "check"; cwd: string; slug: string; fix: boolean }
  | { help?: undefined; command: "bind"; bind: PreparedBind }
  | ({ help?: undefined; command: "status" } & StatusChange);

export function parseAssignees(value: string) {
  const names = value.split(",").map((name) => name.trim()).filter(Boolean);
  for (const name of names) {
    if (!validIdentity(name)) throw new TaskUsageError(`invalid assignee: ${JSON.stringify(name)}`);
  }
  if (new Set(names).size !== names.length) throw new TaskUsageError("assignees must be unique");
  return names;
}

/** Parse the command line; return the planned status, bind, check, start or run command. */
export function plan(argv: string[], cwd = process.cwd()): Command | { help: true } {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        init: { type: "boolean", default: false },
        state: { type: "string" },
        responsible: { type: "string" },
        assignees: { type: "string" },
        branch: { type: "string" },
        rebind: { type: "boolean", default: false },
        fix: { type: "boolean", default: false },
        phase: { type: "string" },
        print: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        step: { type: "string" },
        session: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new TaskUsageError(errorMessage(error));
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  const [word, ...rest] = positionals;
  const command = COMMANDS.find((name) => name === word);
  if (!command) throw new TaskUsageError(word ? `unknown command: ${word}` : "a command is required");
  if (values.json && command !== "run") throw new TaskUsageError("--json applies only to run");
  if (command === "list") {
    if (rest.length !== 0 || values.init || values.rebind || values.fix || values.print || values.phase !== undefined ||
      [values.state, values.responsible, values.assignees, values.branch, values.step, values.session].some((value) => value !== undefined)) {
      throw new TaskUsageError("list takes no arguments");
    }
    return { command, cwd };
  }
  if (command === "use") {
    if (rest.length !== 1) throw new TaskUsageError("use requires exactly one task slug or number");
    if (values.init || values.rebind || values.fix || values.print || values.phase !== undefined ||
      [values.state, values.responsible, values.assignees, values.branch].some((value) => value !== undefined)) {
      throw new TaskUsageError("use takes only --step and --session");
    }
    return { command, cwd, target: rest[0], step: values.step, session: values.session ?? (process.env.CLAUDE_CODE_SESSION_ID || undefined) };
  }
  if (values.step !== undefined || values.session !== undefined) throw new TaskUsageError("--step and --session apply only to use");
  if (command === "start" || command === "run") {
    if (rest.length !== 1) throw new TaskUsageError(`${command} requires exactly one task slug`);
    if (values.init || values.rebind || values.fix || (command === "run" && values.print) ||
      [values.state, values.responsible, values.assignees, values.branch].some((value) => value !== undefined)) {
      throw new TaskUsageError(command === "start" ? "start takes only --phase and --print" : "run takes only --phase and --json");
    }
    if (values.phase !== undefined && !/^[1-9]\d*$/.test(values.phase)) throw new TaskUsageError("--phase requires a phase number");
    const [slug] = rest;
    if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
    const phase = values.phase === undefined ? undefined : Number(values.phase);
    return command === "start" ? { command, cwd, slug, phase, print: values.print } : { command, cwd, slug, phase, json: values.json };
  }
  if (values.phase !== undefined || values.print) throw new TaskUsageError("--phase applies only to start and run, --print only to start");
  if (command === "check") {
    if (rest.length !== 1) throw new TaskUsageError("check requires exactly one task slug");
    if (values.init || values.rebind || [values.state, values.responsible, values.assignees, values.branch].some((value) => value !== undefined)) {
      throw new TaskUsageError("check takes only --fix");
    }
    const [slug] = rest;
    if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
    return { command, cwd, slug, fix: values.fix };
  }
  if (values.fix) throw new TaskUsageError("--fix applies only to check");
  if (command === "bind") {
    if (rest.length < 1 || rest.length > 2) throw new TaskUsageError("bind requires a task slug and, in a documentation workspace, a repository name");
    if (values.init || values.state !== undefined || values.responsible !== undefined || values.assignees !== undefined) {
      throw new TaskUsageError("bind takes only --branch and --rebind");
    }
    if (values.branch !== undefined && (!values.branch || values.branch.startsWith("-"))) {
      throw new TaskUsageError("--branch requires a branch name");
    }
    const [slug, repository = null] = rest;
    if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
    if (repository !== null && !validRepositoryName(repository)) throw new TaskUsageError(`invalid repository name: ${JSON.stringify(repository)}`);
    if (values.rebind && values.branch === undefined) throw new TaskUsageError("--rebind requires --branch with the new branch");
    return { command, bind: prepareBind(workingRoot(cwd), slug, repository, { branch: values.branch, rebind: values.rebind }) };
  }
  if (values.branch !== undefined || values.rebind) throw new TaskUsageError("--branch and --rebind apply only to bind");
  if (rest.length !== 1) throw new TaskUsageError("status requires exactly one task slug");
  const [slug] = rest;
  if (!SLUG.test(slug)) throw new TaskUsageError("task slug must be lowercase kebab-case using letters and digits, optionally led by a Jira issue key (KEY-111-short-title)");
  if (values.init && values.state !== undefined) throw new TaskUsageError("--init starts at captured and takes no --state");
  if (values.state !== undefined && !isState(values.state)) {
    throw new TaskUsageError(`unknown state: ${values.state} (choices: ${STATES.join(", ")})`);
  }
  if (values.responsible !== undefined && !validIdentity(values.responsible)) {
    throw new TaskUsageError(`invalid responsible: ${JSON.stringify(values.responsible)}`);
  }
  const assignees = values.assignees === undefined ? undefined : parseAssignees(values.assignees);
  const root = workingRoot(cwd);
  const taskDirectory = taskDirectoryOf(root, slug);
  return {
    command,
    root,
    slug,
    taskDirectory,
    init: values.init,
    state: values.state,
    responsible: values.responsible,
    assignees,
  };
}

/** The main checkout the session files belong to. */
function rootOfSessions(cwd: string) {
  try {
    return hookRoot(null, process.env, cwd);
  } catch {
    throw new TaskError("not inside a Git working tree");
  }
}

/** With json, stdout carries the result only and the report goes to stderr. */
async function executeRun({ cwd, slug, phase, json }: Extract<Command, { command: "run" }>, out: Out, now: Date) {
  const info: Out = json ? (text) => process.stderr.write(text) : out;
  const result = await runImplement(cwd, slug, { phase }, { out: info, now });
  out(json ? `${JSON.stringify(result)}\n` : runText(slug, result));
  return runExit(result);
}

/** Run a planned command; return the exit code (a promise for check, start and run). */
export function execute(planned: Command, { out = (text) => process.stdout.write(text), now = new Date() }: { out?: Out; now?: Date } = {}) {
  if (planned.command === "list") {
    out(listText(collectTasks(rootOfSessions(planned.cwd))));
    return 0;
  }
  if (planned.command === "use") {
    return runUse(rootOfSessions(planned.cwd), { target: planned.target, step: planned.step, session: planned.session, out, now });
  }
  if (planned.command === "check") return runCheck(planned.cwd, planned.slug, { fix: planned.fix, out });
  if (planned.command === "start") return runStart(planned.cwd, planned.slug, { phase: planned.phase, print: planned.print, out, now });
  if (planned.command === "run") return executeRun(planned, out, now);
  if (planned.command === "bind") {
    bind(planned.bind, { out, now });
    return bindMirrors(planned.bind, { out, now }) ? 1 : 0;
  }
  return changeStatus(planned, { out, now });
}

export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  // The hook has its own way out: exit 2 would drop the person's input or block a skill.
  if (argv[0] === "hook") return runHookCommand();
  try {
    const planned = plan(argv, cwd);
    if (planned.help) {
      process.stdout.write(USAGE);
      return 0;
    }
    return await execute(planned);
  } catch (error) {
    if (error instanceof ScriptError) {
      process.stderr.write(`${error instanceof TaskUsageError ? USAGE : ""}task: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exitCode = await main();
