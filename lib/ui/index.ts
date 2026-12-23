// Prompt layer for the installer: TUI on a terminal, plain prompts otherwise.
import { plainPrompts, tuiPrompts } from "./prompts.ts";
import type { Prompts } from "./prompts.ts";
import { box, colorDiff, createSpinner, stepHeader } from "./render.ts";
import type { Spinner } from "./render.ts";
import { CancelledError, UiError, colorEnabled, interruptible, isInteractive, styler } from "./terminal.ts";
import type { Input, Output, Style } from "./terminal.ts";

export { CancelledError, UiError };

export type Ui = Prompts & {
  tty: boolean;
  color: boolean;
  style: Style;
  spinner: (message: string) => Spinner;
  step: (index: number, total: number, label: string) => void;
  box: (lines: string[], options?: { title?: string }) => void;
  interruptible: <T>(work: (signal: AbortSignal) => Promise<T>) => Promise<T>;
  diff: (text: string) => string;
  out: (text: string) => void;
};

/**
 * Create the prompt layer for the given streams.
 * Without a TTY on both streams the prompts read lines and print no ANSI codes;
 * NO_COLOR keeps the TUI but disables colors.
 */
export function createUi({
  stdin = process.stdin,
  stdout = process.stdout,
  env = process.env,
}: { stdin?: Input; stdout?: Output; env?: NodeJS.ProcessEnv } = {}): Ui {
  const tty = isInteractive({ stdin, stdout });
  const color = colorEnabled({ tty, env });
  const style = styler(color);
  const prompts = tty ? tuiPrompts({ stdin, stdout, style }) : plainPrompts({ stdin, stdout });
  const out = (text: string) => stdout.write(text);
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
