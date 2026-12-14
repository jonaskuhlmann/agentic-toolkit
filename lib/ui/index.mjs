// Prompt layer for the installer: TUI on a terminal, plain prompts otherwise.
import { plainPrompts, tuiPrompts } from "./prompts.mjs";
import { box, colorDiff, createSpinner, stepHeader } from "./render.mjs";
import { CancelledError, UiError, colorEnabled, interruptible, isInteractive, styler } from "./terminal.mjs";

export { CancelledError, UiError };

/**
 * Create the prompt layer for the given streams.
 * Without a TTY on both streams the prompts read lines and print no ANSI codes;
 * NO_COLOR keeps the TUI but disables colors.
 * @returns {{tty: boolean, color: boolean, style: ReturnType<typeof styler>,
 *   select: Function, multiSelect: Function, input: Function, confirm: Function, editList: Function,
 *   spinner: (message: string) => ReturnType<typeof createSpinner>, step: Function, box: Function,
 *   interruptible: (work: (signal: AbortSignal) => Promise<any>) => Promise<any>,
 *   diff: (text: string) => string, out: (text: string) => void, close: () => void}}
 */
export function createUi({ stdin = process.stdin, stdout = process.stdout, env = process.env } = {}) {
  const tty = isInteractive({ stdin, stdout });
  const color = colorEnabled({ tty, env });
  const style = styler(color);
  const prompts = tty ? tuiPrompts({ stdin, stdout, style }) : plainPrompts({ stdin, stdout });
  const out = (text) => stdout.write(text);
  return {
    tty,
    color,
    style,
    select: (options) => prompts.select(options),
    multiSelect: (options) => prompts.multiSelect(options),
    input: (options) => prompts.input(options),
    confirm: (options) => prompts.confirm(options),
    editList: (options) => prompts.editList(options),
    spinner: (message) => createSpinner({ stdout, tty, style }).start(message),
    /** Progress header on a terminal; plain output keeps the 1.0.0 transcript unchanged. */
    step: (index, total, label) => {
      if (tty) out(stepHeader(style, index, total, label));
    },
    /** On a terminal the box fits its width; plain output keeps every line whole. */
    box: (lines, options) => out(box(lines, { ...options, columns: tty ? stdout.columns || 80 : undefined })),
    /** Await work(signal) so that Ctrl+C cancels it like a prompt (CancelledError). */
    interruptible: (work) => interruptible(work),
    diff: (text) => colorDiff(style, text),
    out,
    close: () => prompts.close(),
  };
}
