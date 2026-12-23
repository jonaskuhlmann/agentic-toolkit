// Asynchronous child processes without a shell, cancellable through an AbortSignal.
// On POSIX the child runs in its own process group, so cancelling terminates the
// child together with the processes it started (git clone helpers, the git calls
// of the workspace script); a child that ignores SIGTERM is killed after a grace period.
import { spawn } from "node:child_process";

const GROUP = process.platform !== "win32";

function terminate(child, signal) {
  try {
    // The group may outlive its leader (helpers still holding the pipes open).
    if (GROUP) process.kill(-child.pid, signal);
    else if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  } catch {
    // already gone
  }
}

/**
 * Run command with args; resolve after the child closed.
 * @param {string} command
 * @param {string[]} args
 * @param {object} [options]
 * @param {string} [options.cwd]
 * @param {AbortSignal} [options.signal] abort terminates the child (and its group)
 * @param {(text: string) => void} [options.onStdout] receives stdout chunks as they arrive
 * @param {(text: string) => void} [options.onStderr] receives stderr chunks as they arrive
 * @param {number} [options.grace] milliseconds between SIGTERM and SIGKILL
 * @returns {Promise<{status: number|null, stdout: string, stderr: string, cancelled: boolean, error?: Error}>}
 */
export function runProcess(command, args, { cwd, signal, onStdout, onStderr, grace = 2000 } = {}) {
  return new Promise((resolvePromise) => {
    if (signal?.aborted) {
      resolvePromise({ status: null, stdout: "", stderr: "", cancelled: true });
      return;
    }
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: GROUP });
    let stdout = "";
    let stderr = "";
    let cancelled = false;
    let killTimer = null;
    let failure;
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
    const settle = (result) => {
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
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // group already gone
        }
      }
      settle({ status, stdout, stderr, cancelled, ...(failure && { error: failure }) });
    });
  });
}
