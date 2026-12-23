// Output building blocks: progress header, box, colored diff lines and spinner.
// Each takes a styler; with color disabled the output is plain text.
import { CancelledError, interruptible, stripAnsi } from "./terminal.ts";
import type { Output, Style } from "./terminal.ts";

/** Progress header, for example "Step 3/8 · Repositories". */
export function stepHeader(style: Style, index: number, total: number, label: string): string {
  return `${style.bold(`Step ${index}/${total}`)} ${style.dim("·")} ${style.cyan(label)}\n`;
}

const MIN_BOX_WIDTH = 20;

/** Cut text to at most width characters, keeping its start and end ("a…z"). */
export function middleEllipsis(text: string, width: number): string {
  if (text.length <= width) return text;
  if (width <= 1) return text.slice(0, width);
  const head = Math.ceil((width - 1) / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - (width - 1 - head))}`;
}

/**
 * Wrap one line to rows of at most width characters: at the last space that keeps
 * at least half a row, else hard (long paths). Continuation rows are indented by
 * two spaces. No character is dropped; colors of a wrapped line are dropped.
 */
export function wrapLine(line: string, width: number): string[] {
  const rows: string[] = [];
  let rest = stripAnsi(line);
  let room = width;
  while (rest.length > room) {
    const space = rest.lastIndexOf(" ", room);
    const cut = space >= Math.floor(room / 2) ? space : room;
    rows.push(`${rows.length ? "  " : ""}${rest.slice(0, cut)}`);
    rest = rest.slice(cut).replace(/^ /, "");
    room = width - 2;
  }
  rows.push(`${rows.length ? "  " : ""}${rest}`);
  return rows;
}

/**
 * Frame lines in a box; plain ASCII so it renders in every terminal font.
 * With columns (a terminal width) the frame stays within columns - 1 characters:
 * longer lines wrap inside the frame and a long title is shortened in the middle.
 * Without columns (plain output) the box is as wide as its longest line.
 */
export function box(lines: string[], { title, columns }: { title?: string; columns?: number } = {}): string {
  const natural = Math.max(title ? stripAnsi(title).length + 2 : 0, ...lines.map((line) => stripAnsi(line).length));
  const width = columns ? Math.min(natural, Math.max(MIN_BOX_WIDTH, columns - 5)) : natural;
  const rows = lines.flatMap((line) => (stripAnsi(line).length > width ? wrapLine(line, width) : [line]));
  const heading = title && stripAnsi(title).length + 2 > width ? middleEllipsis(stripAnsi(title), width - 2) : title;
  const pad = (line: string) => `${line}${" ".repeat(width - stripAnsi(line).length)}`;
  const top = heading ? `+- ${heading} ${"-".repeat(width - stripAnsi(heading).length - 1)}+` : `+${"-".repeat(width + 2)}+`;
  return `${[top, ...rows.map((line) => `| ${pad(line)} |`), `+${"-".repeat(width + 2)}+`].join("\n")}\n`;
}

/** Color the lines of a unified diff: additions green, removals red, hunk headers cyan. */
export function colorDiff(style: Style, diff: string): string {
  return diff.replace(/^.*$/gm, (line) => {
    if (line.startsWith("+++") || line.startsWith("---")) return style.bold(line);
    if (line.startsWith("+")) return style.green(line);
    if (line.startsWith("-")) return style.red(line);
    if (line.startsWith("@@")) return style.cyan(line);
    return line;
  });
}

const FRAMES = ["|", "/", "-", "\\"];

export type Spinner = {
  start(message: string): Spinner;
  /** Print text (complete lines) above the spinner line. */
  log(output: string): void;
  /** Await work(signal); Ctrl+C aborts the signal and stops the spinner as cancelled. */
  run<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T>;
  stop(final?: string, options?: { ok?: boolean; mark?: string }): void;
};

/**
 * Spinner for long-running asynchronous work. On a terminal it animates one
 * line; otherwise it prints the start text once and the final line.
 * run(work) lets Ctrl+C interrupt the work (CancelledError, see interruptible);
 * log(text) prints output lines above the animated line.
 */
export function createSpinner({
  stdout,
  tty,
  style,
  interval = 100,
  signals = process,
}: {
  stdout: Output;
  tty: boolean;
  style: Style;
  interval?: number;
  signals?: NodeJS.EventEmitter;
}): Spinner {
  let timer: ReturnType<typeof setInterval> | null = null;
  let frame = 0;
  let text = "";
  const draw = () => stdout.write(`\r\x1b[K${style.cyan(FRAMES[frame % FRAMES.length])} ${text}`);
  return {
    start(message: string) {
      text = message;
      if (!tty) {
        stdout.write(`${message}\n`);
        return this;
      }
      draw();
      timer = setInterval(() => {
        frame += 1;
        draw();
      }, interval);
      timer.unref?.();
      return this;
    },
    log(output: string) {
      if (!output) return;
      if (!tty) {
        stdout.write(output);
        return;
      }
      stdout.write(`\r\x1b[K${output}${output.endsWith("\n") ? "" : "\n"}`);
      if (timer) draw();
    },
    async run<T>(work: (signal: AbortSignal) => Promise<T>) {
      try {
        return await interruptible(work, { signals });
      } catch (error) {
        if (error instanceof CancelledError) this.stop(text, { ok: false, mark: "cancelled:" });
        throw error;
      }
    },
    stop(final = "", { ok = true, mark: label }: { ok?: boolean; mark?: string } = {}) {
      const active = timer !== null;
      if (timer) clearInterval(timer);
      timer = null;
      const mark = ok ? style.green("ok") : style.red(label ?? "failed");
      if (tty) {
        if (active || final) stdout.write(`\r\x1b[K${final ? `${mark} ${final}\n` : ""}`);
      } else if (final) stdout.write(`${final}\n`);
    },
  };
}
