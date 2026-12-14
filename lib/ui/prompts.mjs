// Prompt implementations: tuiPrompts (raw-mode keys on a TTY) and plainPrompts
// (line-based, the 1.0.0 wording). Both expose the same calls:
//   select({message, choices:[{value,label?,hint?,key?}], initial?, plain?, fallback?, unsupported?}) → value
//   multiSelect({message, choices, initial?: value[]}) → value[]
//   input({message, initial?, optional?, hint?}) → string
//   confirm({message, initial?: boolean}) → boolean
//   editList({message: (n) => string, hint?}) → string[]
// Ctrl+C rejects with CancelledError; a blank required value cancels as well.
import { createInterface } from "node:readline";

import { CancelledError, UiError, createTerminal } from "./terminal.mjs";

const normalize = (choices) => choices.map((choice) => (typeof choice === "string" ? { value: choice } : choice));
const labelOf = (choice) => choice.label ?? choice.value;

function cancelledMissing(message) {
  return new CancelledError(`cancelled; missing ${message}`);
}

/** Line-based prompts for pipes, files and dumb terminals; no ANSI output. */
export function plainPrompts({ stdin, stdout }) {
  let reader = null;
  let lines = null;
  const ask = async (question) => {
    if (!reader) {
      reader = createInterface({ input: stdin, terminal: false });
      lines = reader[Symbol.asyncIterator]();
    }
    stdout.write(question);
    const { value, done } = await lines.next();
    if (done) throw new UiError("EOF when reading a line");
    return value;
  };
  const question = (message, { initial, listed = "", optional, hint } = {}) => {
    if (initial !== undefined && initial !== "") return `${message} [${initial}] (${listed}Enter accepts the default): `;
    if (optional) return `${message} (${listed}${hint ?? "blank to finish"}): `;
    return `${message} (${listed}blank cancels): `;
  };

  return {
    async select({ message, choices, initial, plain, fallback, unsupported }) {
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
    async multiSelect({ message, choices, initial = [] }) {
      const options = normalize(choices);
      const listed = `choices: ${options.map((choice) => choice.value).join(", ")}; comma-separated; `;
      const answer = (await ask(question(message, { initial: initial.join(", "), listed, optional: true, hint: "blank for none" }))).trim();
      if (!answer) return [...initial];
      const picked = [...new Set(answer.split(",").map((item) => item.trim()).filter(Boolean))];
      const unknown = picked.filter((item) => !options.some((choice) => choice.value === item));
      if (unknown.length) throw new UiError(`unsupported ${message}: ${unknown.join(", ")}`);
      return options.map((choice) => choice.value).filter((value) => picked.includes(value));
    },
    async input({ message, initial, optional = false, hint }) {
      const answer = (await ask(question(message, { initial, optional, hint }))).trim();
      if (answer) return answer;
      if (initial !== undefined && initial !== "") return initial;
      if (optional) return "";
      throw cancelledMissing(message);
    },
    async confirm({ message, initial = false }) {
      const answer = (await ask(`${message} ${initial ? "[Y/n]" : "[y/N]"} `)).trim().toLowerCase();
      if (!answer) return initial;
      return answer === "y" || answer === "yes";
    },
    async editList({ message, hint = "blank to finish" }) {
      const items = [];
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

const isCancel = (key) => key.ctrl && key.name === "c";
const isSubmit = (key) => key.name === "return" || key.name === "enter";

/** Raw-mode prompts on a TTY: arrow keys, space, Enter; Ctrl+C cancels. */
export function tuiPrompts({ stdin, stdout, style }) {
  const terminal = createTerminal({ stdin, stdout });
  const help = (text) => style.dim(text);
  const title = (message) => `${style.cyan("?")} ${style.bold(message)}`;
  const answered = (message, value) => `${style.green("✔")} ${style.bold(message)} ${style.dim("›")} ${value}`;

  /** Run one prompt loop: draw(state) → lines, onKey(key) → {done, value} | undefined. */
  async function session({ message, hideCursor = true, draw, onKey, summary }) {
    const cancelled = (note) => terminal.finish([`${style.red("✖")} ${style.bold(message)} ${style.dim(`› ${note}`)}`]);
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
          cancelled(error.message);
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

  const prompts = {
    async select({ message, choices, initial }) {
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
        summary: (value) => answered(message, labelOf(options.find((choice) => choice.value === value))),
      });
    },
    async multiSelect({ message, choices, initial = [] }) {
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
    async input({ message, initial, optional = false, hint }) {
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
            if (shownDefault) return { done: true, value: initial };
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
    async confirm({ message, initial = false }) {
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
    async editList({ message, hint = "blank to finish" }) {
      const items = [];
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
