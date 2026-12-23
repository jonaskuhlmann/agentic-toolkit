// Terminal primitives for the dependency-free TUI: TTY and color detection,
// ANSI styling, a queued raw-mode key reader and a redrawable output region.
// Raw mode and the cursor are always restored (prompt end, error, SIGINT, exit).
import { emitKeypressEvents } from "node:readline";

const SGR = /\x1b\[[0-9;]*m/g;
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

export const CURSOR_HIDE = "\x1b[?25l";
export const CURSOR_SHOW = "\x1b[?25h";
const CLEAR_DOWN = "\x1b[J";

/** Raised when the user cancels a prompt (Ctrl+C, SIGINT) or leaves a required value blank. */
export class CancelledError extends Error {}

/** Raised for prompt input that cannot be used (end of input, unsupported answer). */
export class UiError extends Error {}

/**
 * Run asynchronous work that Ctrl+C may interrupt outside a prompt (R18): while it
 * runs, SIGINT aborts the signal handed to work instead of killing the process.
 * work must end soon after the abort (for example by terminating its child
 * process); then CancelledError is thrown, as for Ctrl+C at a prompt.
 * @template T
 * @param {(signal: AbortSignal) => Promise<T>} work
 * @param {{signals?: NodeJS.EventEmitter}} [options] SIGINT source (tests)
 * @returns {Promise<T>}
 */
export async function interruptible(work, { signals = process } = {}) {
  const controller = new AbortController();
  const onSigint = () => controller.abort();
  signals.on("SIGINT", onSigint);
  try {
    const result = await work(controller.signal);
    if (controller.signal.aborted) throw new CancelledError("cancelled (Ctrl+C)");
    return result;
  } catch (error) {
    if (controller.signal.aborted && !(error instanceof CancelledError)) throw new CancelledError("cancelled (Ctrl+C)");
    throw error;
  } finally {
    signals.removeListener("SIGINT", onSigint);
  }
}

/** True when both streams are terminals; only then is the TUI used. */
export function isInteractive({ stdin, stdout }) {
  return Boolean(stdin?.isTTY && stdout?.isTTY);
}

/** Colors only on a terminal and only while NO_COLOR is absent (https://no-color.org). */
export function colorEnabled({ tty, env = {} }) {
  return Boolean(tty) && !("NO_COLOR" in env);
}

const CODES = {
  bold: [1, 22], dim: [2, 22], red: [31, 39], green: [32, 39], yellow: [33, 39], cyan: [36, 39], gray: [90, 39],
};

/** Style functions; with color disabled each returns its text unchanged. */
export function styler(enabled) {
  return Object.fromEntries(Object.entries(CODES).map(([name, [open, close]]) => [
    name,
    enabled ? (text) => `\x1b[${open}m${text}\x1b[${close}m` : (text) => `${text}`,
  ]));
}

export function stripAnsi(text) {
  return text.replace(ANSI, "");
}

export function hasColorCodes(text) {
  return new RegExp(SGR.source).test(text);
}

/** Terminal rows a line occupies at the given width (wrapped lines count once per row). */
function rowsOf(line, columns) {
  return Math.max(1, Math.ceil(stripAnsi(line).length / columns));
}

/**
 * Raw-mode session on a TTY. Keys go into a queue so typed-ahead keys are never
 * lost between prompts; stdin flows only while a prompt waits for a key.
 */
export function createTerminal({ stdin, stdout }) {
  const queue = [];
  let waiter = null;
  let listening = false;
  let rawActive = false;
  let cursorHidden = false;
  let rows = 0;

  const onKeypress = (sequence, key = {}) => {
    const entry = { sequence: sequence ?? "", name: key.name, ctrl: Boolean(key.ctrl), meta: Boolean(key.meta), shift: Boolean(key.shift) };
    if (waiter) {
      const resolve = waiter;
      waiter = null;
      resolve(entry);
    } else {
      queue.push(entry);
    }
  };

  const restore = () => {
    if (rawActive) {
      try {
        stdin.setRawMode?.(false);
      } catch {
        // stream already closed
      }
      rawActive = false;
    }
    if (cursorHidden) {
      stdout.write(CURSOR_SHOW);
      cursorHidden = false;
    }
  };
  const onExit = () => restore();
  const onSigint = () => {
    restore();
    onKeypress("\x03", { name: "c", ctrl: true });
  };

  return {
    columns: () => stdout.columns || 80,
    /** Enter raw mode for one prompt. */
    begin({ hideCursor = true } = {}) {
      if (!listening) {
        emitKeypressEvents(stdin);
        stdin.on("keypress", onKeypress);
        listening = true;
      }
      if (stdin.setRawMode && !rawActive) {
        stdin.setRawMode(true);
        rawActive = true;
      }
      if (hideCursor && !cursorHidden) {
        stdout.write(CURSOR_HIDE);
        cursorHidden = true;
      }
      process.once("exit", onExit);
      process.on("SIGINT", onSigint);
      rows = 0;
      stdin.resume();
    },
    /** Leave raw mode, show the cursor and stop reading until the next prompt. */
    end() {
      restore();
      process.removeListener("exit", onExit);
      process.removeListener("SIGINT", onSigint);
      stdin.pause();
    },
    nextKey() {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve) => {
        waiter = resolve;
      });
    },
    /** Replace the region drawn by the previous render with these lines. */
    render(lines) {
      const columns = stdout.columns || 80;
      const back = rows > 1 ? `\x1b[${rows - 1}A` : "";
      stdout.write(`\r${back}${CLEAR_DOWN}${lines.join("\n")}`);
      rows = lines.reduce((sum, line) => sum + rowsOf(line, columns), 0);
    },
    /** Draw the final lines and move below them. */
    finish(lines) {
      this.render(lines);
      stdout.write("\n");
      rows = 0;
    },
    close() {
      restore();
      if (listening) {
        stdin.removeListener("keypress", onKeypress);
        listening = false;
      }
      stdin.pause();
    },
  };
}
