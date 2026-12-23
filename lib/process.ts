// Asynchronous child processes without a shell, cancellable through an AbortSignal.
// On POSIX the child runs in its own process group, so cancelling terminates the
// child together with the processes it started (git clone helpers, the git calls
// of the workspace script); a child that ignores SIGTERM is killed after a grace period.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";

const GROUP = process.platform !== "win32";

function terminate(child: ChildProcess, signal: NodeJS.Signals) {
  try {
    // The group may outlive its leader (helpers still holding the pipes open).
    if (GROUP) {
      if (child.pid !== undefined) process.kill(-child.pid, signal);
    } else if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  } catch {
    // already gone
  }
}

export type ProcessResult = {
  status: number | null;
  stdout: string;
  stderr: string;
  cancelled: boolean;
  error?: Error;
};

export type ProcessOptions = {
  cwd?: string;
  /** Abort terminates the child (and its group). */
  signal?: AbortSignal;
  /** Receives stdout chunks as they arrive. */
  onStdout?: (text: string) => void;
  /** Receives stderr chunks as they arrive. */
  onStderr?: (text: string) => void;
  /** Milliseconds between SIGTERM and SIGKILL. */
  grace?: number;
};

/** Run command with args; resolve after the child closed. */
export function runProcess(
  command: string,
  args: string[],
  { cwd, signal, onStdout, onStderr, grace = 2000 }: ProcessOptions = {},
): Promise<ProcessResult> {
  return new Promise((resolvePromise) => {
    if (signal?.aborted) {
      resolvePromise({ status: null, stdout: "", stderr: "", cancelled: true });
      return;
    }
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: GROUP });
    let stdout = "";
    let stderr = "";
    let cancelled = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    let failure: Error | undefined;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      onStdout?.(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      onStderr?.(chunk);
    });
    const onAbort = () => {
      cancelled = true;
      terminate(child, "SIGTERM");
      killTimer = setTimeout(() => terminate(child, "SIGKILL"), grace);
      killTimer.unref?.();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    let settled = false;
    const settle = (result: ProcessResult) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      if (killTimer) clearTimeout(killTimer);
      resolvePromise(result);
    };
    child.on("error", (error) => {
      failure = error;
      // A child that could not start emits no close event on every Node version.
      if (child.pid === undefined) settle({ status: null, stdout, stderr, cancelled, error });
    });
    child.on("close", (status) => {
      // A detached group may outlive the child: stop what it left behind.
      if (cancelled && GROUP) {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        } catch {
          // group already gone
        }
      }
      settle({ status, stdout, stderr, cancelled, ...(failure && { error: failure }) });
    });
  });
}
