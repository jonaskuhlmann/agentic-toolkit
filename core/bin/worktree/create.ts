// Never deletes or overwrites: an existing path stops the run, configured files are
// copied only when missing, and an existing task directory is left untouched. For the
// workspace location it first syncs the workspace repositories with the sibling
// workspace.ts (a failure creates nothing) and pins the reference commits in
// tasks/<slug>/refs.lock.
//
// With a documentation repository the code worktree gets no tasks/; the task artifacts,
// refs.lock and the binding (written with the sibling task.ts) stay in the documentation
// repository's tasks/<slug>/.
//
// Without one (single repository), the new worktree gets tasks/<slug>/. When its
// status.json exists there (committed on the starting ref), the script records
// binding.branch with task.ts (repositories stay empty), so `task.ts check` can verify
// this worktree; without status.json it only hints. The main checkout's own copy of
// status.json, when present, gets the same binding, so the check also blocks from there.

import { spawnSync } from "node:child_process";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

import { ScriptError, errorMessage } from "../shared/errors.ts";
import { entryExists } from "../shared/files.ts";
import type { Out } from "../shared/output.ts";
import type { PreparedBind } from "../task/bind.ts";
import { WorktreeError } from "./errors.ts";
import { gitOrFail, resolveStart } from "./plan.ts";
import type { CreatePlan } from "./plan.ts";
import { taskCall, workspaceCall } from "./siblings.ts";
import type { TaskModule } from "./siblings.ts";

export function describe(planned: CreatePlan, out: Out) {
  out(`repository: ${planned.root}\n`);
  if (planned.documentationRoot) out(`documentation repository: ${planned.documentationRoot} (stays on its branch)\n`);
  out(`location: ${planned.location}\n`);
  out(`worktree: ${planned.path}\n`);
  out(
    planned.branchExists
      ? `branch: reuse existing ${planned.branch} (git worktree add ${planned.path} ${planned.branch})\n`
      : `branch: create ${planned.branch} from ${planned.from} (${planned.startCommit})\n`,
  );
  if (planned.task) {
    out(`task directory: none in the code worktree; task artifacts stay in the documentation repository's tasks/${planned.slug}/\n`);
    out(`binding: tasks/${planned.slug}/status.json binds ${planned.repository} on branch ${planned.branch}\n`);
  } else {
    out(`task directory: tasks/${planned.slug}/ (created when missing)\n`);
    if (planned.singleBinding?.recorded) {
      out(`binding: tasks/${planned.slug}/status.json gets binding.branch ${planned.branch} in the new worktree and, when present, in the main checkout\n`);
    } else if (planned.singleBinding) {
      out(`binding: not recorded, tasks/${planned.slug}/status.json is not on ${planned.from}; create it with: bun .agentic-toolkit/bin/task.ts status ${planned.slug} --init\n`);
    }
  }
  for (const relative of planned.copy) out(`copy when missing: ${relative}\n`);
  for (const command of planned.commands) out(`run in worktree: ${command}\n`);
  if (planned.workspace) {
    const where = planned.task ? "the documentation repository's " : "";
    out(`before creation: sync workspace ${planned.workspace.context.workspaceRoot} (clone missing, fast-forward existing)\n`);
    out(`after creation: pin reference commits in ${where}tasks/${planned.slug}/refs.lock (kept when present)\n`);
  } else if (planned.location === "workspace") {
    out("workspace sync and refs.lock: skipped (--no-sync)\n");
  }
}

/** Copy configured files that are missing in the worktree; never overwrite. */
export function copyFiles(planned: Pick<CreatePlan, "root" | "path" | "copy">, out: Out) {
  const failures: string[] = [];
  for (const relative of planned.copy) {
    const source = join(planned.root, ...relative.split("/"));
    const destination = join(planned.path, ...relative.split("/"));
    if (!entryExists(source) || !lstatSync(source).isFile()) {
      out(`skipped copy (no regular file in repository): ${relative}\n`);
      continue;
    }
    if (entryExists(destination)) {
      out(`skipped copy (exists in worktree): ${relative}\n`);
      continue;
    }
    try {
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(source, destination, constants.COPYFILE_EXCL);
      out(`copied: ${relative}\n`);
    } catch (error) {
      failures.push(relative);
      out(`failed copy: ${relative}: ${errorMessage(error)}\n`);
    }
  }
  return failures;
}

/**
 * Record binding.branch (no repository) in the new worktree's tasks/<slug>/status.json.
 * Returns false when the binding could not be recorded although it should have been
 * (the worktree stays); a missing status.json only prints the next step.
 */
export function recordSingleBinding(planned: CreatePlan, top: string, taskDirectory: string, out: Out) {
  const init = `bun .agentic-toolkit/bin/task.ts status ${planned.slug} --init`;
  const bindCommand = `bun .agentic-toolkit/bin/task.ts bind ${planned.slug} --branch ${planned.branch}`;
  if (!existsSync(join(taskDirectory, "status.json"))) {
    out(`binding not recorded: tasks/${planned.slug}/status.json does not exist in the new worktree; create it with: ${init}, then: ${bindCommand}\n`);
    return true;
  }
  const module = planned.singleBinding?.module;
  if (!module) {
    out(`binding not recorded: .agentic-toolkit/bin/task.ts is not installed; rerun agentic-toolkit setup\nWorktree created; record the binding with: ${bindCommand}\n`);
    return false;
  }
  try {
    const prepared = taskCall(module, () => module.prepareBind(top, planned.slug, null, { branch: planned.branch }));
    taskCall(module, () => module.bind(prepared, { out }));
    if (module.bindMirrors && taskCall(module, () => module.bindMirrors(prepared, { out }))) return false;
  } catch (error) {
    if (!(error instanceof ScriptError)) throw error;
    out(`binding not recorded: ${error.message}\nWorktree created; record the binding with: ${bindCommand}\n`);
    return false;
  }
  return true;
}

export function execute(
  planned: CreatePlan,
  { out = (text) => process.stdout.write(text), stdio = "inherit" }: { out?: Out; stdio?: "inherit" | "pipe" | "ignore" } = {},
) {
  describe(planned, out);
  if (planned.dryRun) {
    out("Dry run; nothing changed.\n");
    return 0;
  }
  if (planned.workspace) {
    const failures = workspaceCall(planned.workspace, (workspace, context) => workspace.sync(context, { out }));
    if (failures) {
      out("Workspace sync failed; no branch or worktree was created. Resolve the listed repositories and rerun, or pass --no-sync.\n");
      return 1;
    }
    // The sync may have fast-forwarded the starting branch; start from its new commit.
    if (!planned.branchExists) planned = { ...planned, startCommit: resolveStart(planned.root, planned.from) };
  }
  let task: { module: TaskModule; prepared: PreparedBind } | null = null;
  if (planned.task) {
    // The sync may have brought a teammate's binding: check again before creating.
    const { module, prepared: { root, repository } } = planned.task;
    const { slug, branch } = planned;
    task = { module, prepared: taskCall(module, () => module.prepareBind(root, slug, repository, { branch })) };
  }
  if (entryExists(planned.path)) throw new WorktreeError(`worktree path already exists; nothing changed: ${planned.path}`);
  mkdirSync(dirname(planned.path), { recursive: true });
  // Only a branch that does not exist yet has a start commit.
  if (planned.startCommit === null) {
    gitOrFail(planned.root, "worktree", "add", planned.path, planned.branch);
  } else {
    gitOrFail(planned.root, "worktree", "add", "-b", planned.branch, planned.path, planned.startCommit);
  }
  const top = realpathSync(gitOrFail(planned.path, "rev-parse", "--show-toplevel"));
  const branch = gitOrFail(planned.path, "branch", "--show-current");
  if (top !== realpathSync(planned.path) || branch !== planned.branch) {
    throw new WorktreeError(`created worktree verification failed: root=${top}, branch=${branch}`);
  }
  out(`created worktree: ${top} on branch ${branch}\n`);

  let taskDirectory;
  if (task) {
    // Task artifacts stay in the documentation repository; the code worktree gets no tasks/.
    const { module, prepared } = task;
    taskDirectory = join(prepared.root, "tasks", planned.slug);
    try {
      taskCall(module, () => module.bind(prepared, { out }));
    } catch (error) {
      if (!(error instanceof ScriptError)) throw error;
      out(`binding not recorded: ${error.message}\nWorktree created; record the binding with: ` +
        `bun .agentic-toolkit/bin/task.ts bind ${planned.slug} ${planned.repository} --branch ${planned.branch}\n`);
      return 1;
    }
  } else {
    taskDirectory = join(top, "tasks", planned.slug);
    if (entryExists(taskDirectory)) {
      out(`task directory exists, unchanged: tasks/${planned.slug}/\n`);
    } else {
      mkdirSync(taskDirectory, { recursive: true });
      out(`created task directory: tasks/${planned.slug}/\n`);
    }
    if (!recordSingleBinding(planned, top, taskDirectory, out)) return 1;
  }
  if (planned.workspace) {
    try {
      workspaceCall(planned.workspace, (workspace, context) => workspace.lock(context, taskDirectory, { out }));
    } catch (error) {
      if (!(error instanceof ScriptError)) throw error;
      out(`refs.lock not written: ${error.message}\nWorktree created; pin the references with: bun .agentic-toolkit/bin/workspace.ts lock tasks/${planned.slug}\n`);
      return 1;
    }
  }

  const failedCopies = copyFiles({ ...planned, path: top }, out);
  for (const command of planned.commands) {
    out(`running in worktree: ${command}\n`);
    const result = spawnSync(command, { cwd: top, shell: true, stdio });
    if (result.error || result.status !== 0) {
      out(`command failed (${result.error ? result.error.message : `exit ${result.status}`}): ${command}\n`);
      out("Worktree created; remaining commands were not run.\n");
      return 1;
    }
  }
  if (failedCopies.length) {
    out("Worktree created; some configured files were not copied.\n");
    return 1;
  }
  out(`Worktree ready: ${top}\n`);
  return 0;
}
