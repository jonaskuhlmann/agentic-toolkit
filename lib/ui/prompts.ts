// Prompt implementations: tuiPrompts (raw-mode keys on a TTY) and plainPrompts
// (line-based, the 1.0.0 wording). Both expose the same calls (type Prompts).
// Ctrl+C rejects with CancelledError; a blank required value cancels as well.
import { createInterface } from "node:readline";
import type { Interface } from "node:readline";

import { errorMessage } from "../../core/bin/shared/errors.ts";
import { CancelledError, UiError, createTerminal } from "./terminal.ts";
import type { Input, Key, Output, Style } from "./terminal.ts";

export type Choice<T extends string = string> = { value: T; label?: string; hint?: string; key?: string };

export type SelectOptions<T extends string = string> = {
  message: string;
  choices: readonly (T | Choice<T>)[];
  initial?: T;
  /** Question text of the plain prompt, replacing the generated one. */
  plain?: string;
  /** Plain prompt only: the answer for a blank or unknown input. */
  fallback?: T;
  /** Plain prompt only: what an unknown answer is called in the error. */
  unsupported?: string;
};
export type MultiSelectOptions = { message: string; choices: readonly (string | Choice)[]; initial?: string[] };
export type InputOptions = { message: string; initial?: string; optional?: boolean; hint?: string };
export type ConfirmOptions = { message: string; initial?: boolean };
export type EditListOptions = { message: (index: number) => string; hint?: string };

export type Prompts = {
  select<T extends string>(options: SelectOptions<T>): Promise<T>;
  multiSelect(options: MultiSelectOptions): Promise<string[]>;
  input(options: InputOptions): Promise<string>;
  confirm(options: ConfirmOptions): Promise<boolean>;
  editList(options: EditListOptions): Promise<string[]>;
  close(): void;
};

function normalize<T extends string>(choices: readonly (T | Choice<T>)[]): Choice<T>[] {
  return choices.map((choice) => (typeof choice === "string" ? { value: choice } : choice));
}
const labelOf = (choice: Choice) => choice.label ?? choice.value;

function cancelledMissing(message: string) {
  return new CancelledError(`cancelled; missing ${message}`);
}

/** Line-based prompts for pipes, files and dumb terminals; no ANSI output. */
export function plainPrompts({ stdin, stdout }: { stdin: Input; stdout: Output }): Prompts {
  let reader: Interface | null = null;
  let lines: AsyncIterator<string> | null = null;
  const ask = async (question: string) => {
    if (!lines) {
      reader = createInterface({ input: stdin, terminal: false });
      lines = reader[Symbol.asyncIterator]();
    }
    stdout.write(question);
    const { value, done } = await lines.next();
    if (done) throw new UiError("EOF when reading a line");
    return value;
  };
  const question = (
    message: string,
    { initial, listed = "", optional, hint }: { initial?: string; listed?: string; optional?: boolean; hint?: string } = {},
  ) => {
    if (initial !== undefined && initial !== "") return `${message} [${initial}] (${listed}Enter accepts the default): `;
    if (optional) return `${message} (${listed}${hint ?? "blank to finish"}): `;
    return `${message} (${listed}blank cancels): `;
  };

  return {
    async select<T extends string>({ message, choices, initial, plain, fallback, unsupported }: SelectOptions<T>) {
      const options = normalize(choices);
      const listed = `choices: ${options.map((choice) => choice.value).join(", ")}; `;
      const answer = (await ask(plain ?? question(message, { initial, listed }))).trim();
      if (!answer) {
        if (initial !== undefined) return initial;
        if (fallback !== undefined) return fallback;
        throw cancelledMissing(message);
      }
      const lower = answer.toLowerCase();
      const match = options.find((choice) => [choice.value, choice.key, choice.label].some((name) => name?.toLowerCase() === lower));
      if (match) return match.value;
      if (fallback !== undefined) return fallback;
      throw new UiError(`unsupported ${unsupported ?? message}: ${answer}`);
    },
    async multiSelect({ message, choices, initial = [] }: MultiSelectOptions) {
      const options = normalize(choices);
      const listed = `choices: ${options.map((choice) => choice.value).join(", ")}; comma-separated; `;
      const answer = (await ask(question(message, { initial: initial.join(", "), listed, optional: true, hint: "blank for none" }))).trim();
      if (!answer) return [...initial];
      const picked = [...new Set(answer.split(",").map((item) => item.trim()).filter(Boolean))];
      const unknown = picked.filter((item) => !options.some((choice) => choice.value === item));
      if (unknown.length) throw new UiError(`unsupported ${message}: ${unknown.join(", ")}`);
      return options.map((choice) => choice.value).filter((value) => picked.includes(value));
    },
    async input({ message, initial, optional = false, hint }: InputOptions) {
      const answer = (await ask(question(message, { initial, optional, hint }))).trim();
      if (answer) return answer;
      if (initial !== undefined && initial !== "") return initial;
      if (optional) return "";
      throw cancelledMissing(message);
    },
    async confirm({ message, initial = false }: ConfirmOptions) {
      const answer = (await ask(`${message} ${initial ? "[Y/n]" : "[y/N]"} `)).trim().toLowerCase();
      if (!answer) return initial;
      return answer === "y" || answer === "yes";
    },
    async editList({ message, hint = "blank to finish" }: EditListOptions) {
      const items: string[] = [];
      for (;;) {
        const item = (await ask(`${message(items.length + 1)} (${hint}): `)).trim();
        if (!item) return items;
        items.push(item);
      }
    },
    close() {
      reader?.close();
    },
  };
}

const isCancel = (key: Key) => key.ctrl && key.name === "c";
const isSubmit = (key: Key) => key.name === "return" || key.name === "enter";

/** Raw-mode prompts on a TTY: arrow keys, space, Enter; Ctrl+C cancels. */
export function tuiPrompts({ stdin, stdout, style }: { stdin: Input; stdout: Output; style: Style }): Prompts {
  const terminal = createTerminal({ stdin, stdout });
  const help = (text: string) => style.dim(text);
  const title = (message: string) => `${style.cyan("?")} ${style.bold(message)}`;
  const answered = (message: string, value: string) => `${style.green("✔")} ${style.bold(message)} ${style.dim("›")} ${value}`;

  /** Run one prompt loop: draw() → lines, onKey(key) → {done, value} | undefined. */
  async function session<R>({
    message,
    hideCursor = true,
    draw,
    onKey,
    summary,
  }: {
    message: string;
    hideCursor?: boolean;
    draw: () => string[];
    onKey: (key: Key) => { done: true; value: R } | undefined;
    summary: (value: R) => string;
  }): Promise<R> {
    const cancelled = (note: string) => terminal.finish([`${style.red("✖")} ${style.bold(message)} ${style.dim(`› ${note}`)}`]);
    terminal.begin({ hideCursor });
    try {
      terminal.render(draw());
      for (;;) {
        const key = await terminal.nextKey();
        if (isCancel(key)) {
          cancelled("cancelled");
          throw new CancelledError("cancelled (Ctrl+C)");
        }
        let result;
        try {
          result = onKey(key);
        } catch (error) {
          cancelled(errorMessage(error));
          throw error;
        }
        if (result?.done) {
          terminal.finish([summary(result.value)]);
          return result.value;
        }
        terminal.render(draw());
      }
    } finally {
      terminal.end();
    }
  }

  const prompts: Prompts = {
    async select<T extends string>({ message, choices, initial }: SelectOptions<T>) {
      const options = normalize(choices);
      let cursor = Math.max(0, options.findIndex((choice) => choice.value === initial));
      return session({
        message,
        draw: () => [
          title(message),
          ...options.map((choice, index) => {
            const line = `${labelOf(choice)}${choice.hint ? ` ${style.dim(choice.hint)}` : ""}`;
            return index === cursor ? `${style.cyan(">")} ${style.cyan(line)}` : `  ${line}`;
          }),
          help("↑/↓ move · Enter select · Ctrl+C cancel"),
        ],
        onKey: (key) => {
          if (key.name === "up" || key.name === "k") cursor = (cursor - 1 + options.length) % options.length;
          else if (key.name === "down" || key.name === "j") cursor = (cursor + 1) % options.length;
          else if (isSubmit(key)) return { done: true, value: options[cursor].value };
          else {
            const shortcut = options.findIndex((choice) => choice.key && choice.key === key.sequence?.toLowerCase());
            if (shortcut >= 0) return { done: true, value: options[shortcut].value };
          }
          return undefined;
        },
        summary: (value) => answered(message, labelOf(options.find((choice) => choice.value === value) ?? { value })),
      });
    },
    async multiSelect({ message, choices, initial = [] }: MultiSelectOptions) {
      const options = normalize(choices);
      const selected = new Set(initial);
      let cursor = 0;
      return session({
        message,
        draw: () => [
          title(message),
          ...options.map((choice, index) => {
            const mark = selected.has(choice.value) ? style.green("[x]") : "[ ]";
            const line = `${mark} ${labelOf(choice)}${choice.hint ? ` ${style.dim(choice.hint)}` : ""}`;
            return index === cursor ? `${style.cyan(">")} ${line}` : `  ${line}`;
          }),
          help("↑/↓ move · Space toggle · a all/none · Enter confirm · Ctrl+C cancel"),
        ],
        onKey: (key) => {
          if (key.name === "up" || key.name === "k") cursor = (cursor - 1 + options.length) % options.length;
          else if (key.name === "down" || key.name === "j") cursor = (cursor + 1) % options.length;
          else if (key.name === "space") {
            const { value } = options[cursor];
            if (selected.has(value)) selected.delete(value);
            else selected.add(value);
          } else if (key.name === "a") {
            const all = selected.size === options.length;
            selected.clear();
            if (!all) for (const choice of options) selected.add(choice.value);
          } else if (isSubmit(key)) {
            return { done: true, value: options.map((choice) => choice.value).filter((value) => selected.has(value)) };
          }
          return undefined;
        },
        summary: (values) => answered(message, values.length ? values.join(", ") : style.dim("none")),
      });
    },
    async input({ message, initial, optional = false, hint }: InputOptions) {
      let text = "";
      const shownDefault = initial !== undefined && initial !== "" ? ` ${style.dim(`[${initial}]`)}` : "";
      const blank = shownDefault ? "Enter accepts the default" : optional ? (hint ?? "blank to finish") : "blank cancels";
      return session({
        message,
        hideCursor: false,
        draw: () => [`${title(message)}${shownDefault} ${style.dim(`(${blank})`)} ${text}`],
        onKey: (key) => {
          if (isSubmit(key)) {
            const value = text.trim();
            if (value) return { done: true, value };
            if (shownDefault && initial !== undefined) return { done: true, value: initial };
            if (optional) return { done: true, value: "" };
            throw cancelledMissing(message);
          }
          if (key.name === "backspace") text = text.slice(0, -1);
          else if (key.ctrl && key.name === "u") text = "";
          else if (!key.ctrl && !key.meta && key.sequence && !/[\x00-\x1f\x7f]/.test(key.sequence)) text += key.sequence;
          return undefined;
        },
        summary: (value) => answered(message, value || style.dim("none")),
      });
    },
    async confirm({ message, initial = false }: ConfirmOptions) {
      return session({
        message,
        draw: () => [`${title(message)} ${style.dim(initial ? "(Y/n)" : "(y/N)")}`],
        onKey: (key) => {
          if (key.name === "y") return { done: true, value: true };
          if (key.name === "n") return { done: true, value: false };
          if (isSubmit(key)) return { done: true, value: initial };
          return undefined;
        },
        summary: (value) => answered(message, value ? "yes" : "no"),
      });
    },
    async editList({ message, hint = "blank to finish" }: EditListOptions) {
      const items: string[] = [];
      for (;;) {
        const item = await prompts.input({ message: message(items.length + 1), optional: true, hint });
        if (!item) return items;
        items.push(item);
      }
    },
    close() {
      terminal.close();
    },
  };
  return prompts;
}
