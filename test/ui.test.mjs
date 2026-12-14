// Prompt layer (lib/ui): key sequences on a virtual terminal, NO_COLOR, plain
// fallback without a TTY, Ctrl+C cleanup, and a PTY smoke test of the CLI via
// util-linux `script` (skipped with a visible reason where it is unavailable).
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { CancelledError, UiError, createUi } from "../lib/ui/index.mjs";
import { box, colorDiff, createSpinner, middleEllipsis } from "../lib/ui/render.mjs";
import { CURSOR_HIDE, CURSOR_SHOW, hasColorCodes, interruptible, stripAnsi, styler } from "../lib/ui/terminal.mjs";
import { runProcess } from "../lib/process.mjs";
import { gitEnv, makeRemote } from "./fixtures/workspace-repos.mjs";
import { EventEmitter } from "node:events";

const BIN = fileURLToPath(new URL("../bin/agentic-toolkit.mjs", import.meta.url));
const KEYS = { up: "\x1b[A", down: "\x1b[B", enter: "\r", space: " ", ctrlC: "\x03", backspace: "\x7f" };
const ESCAPE = /\x1b/;

/** Virtual terminal: TTY-flagged streams, recorded raw-mode switches and output. */
function virtualTerminal({ tty = true, env = {} } = {}) {
  const stdin = new PassThrough();
  const raw = [];
  let output = "";
  const stdout = new Writable({
    write(chunk, _encoding, callback) {
      output += chunk.toString();
      callback();
    },
  });
  if (tty) {
    stdin.isTTY = true;
    stdin.setRawMode = (mode) => raw.push(mode);
    stdout.isTTY = true;
    stdout.columns = 80;
  }
  const ui = createUi({ stdin, stdout, env });
  return { ui, raw, type: (...keys) => stdin.write(keys.join("")), end: () => stdin.end(), output: () => output };
}

const HOSTS = ["claude-code", "codex-cli", "copilot-vscode"];

describe("TUI on a virtual terminal", () => {
  test("select moves with arrow keys, wraps and returns the highlighted value", async () => {
    const term = virtualTerminal();
    // down ×3 wraps to the first entry, up wraps to the last, up again reaches codex-cli
    term.type(KEYS.down, KEYS.down, KEYS.down, KEYS.up, KEYS.up, KEYS.enter);
    const value = await term.ui.select({ message: "host", choices: HOSTS, initial: "claude-code" });
    assert.equal(value, "codex-cli");
    assert.deepEqual(term.raw, [true, false], "raw mode entered and restored");
    assert.ok(term.output().lastIndexOf(CURSOR_SHOW) > term.output().indexOf(CURSOR_HIDE), "cursor hidden, then shown");
    assert.ok(hasColorCodes(term.output()), "colors on a TTY without NO_COLOR");
    term.ui.close();
  });

  test("select accepts a choice shortcut key", async () => {
    const term = virtualTerminal();
    term.type("e");
    const value = await term.ui.select({
      message: "Store?",
      choices: [{ value: "yes", key: "y" }, { value: "edit", key: "e" }, { value: "no", key: "n" }],
      initial: "yes",
    });
    assert.equal(value, "edit");
    term.ui.close();
  });

  test("multiSelect toggles with space and a, confirms with Enter", async () => {
    const term = virtualTerminal();
    term.type(KEYS.space, KEYS.down, KEYS.down, KEYS.space, KEYS.enter);
    assert.deepEqual(await term.ui.multiSelect({ message: "repos", choices: ["a", "b", "c"] }), ["a", "c"]);
    term.type("a", KEYS.enter);
    assert.deepEqual(await term.ui.multiSelect({ message: "repos", choices: ["a", "b", "c"], initial: ["b"] }), ["a", "b", "c"]);
    term.type("a", KEYS.enter);
    assert.deepEqual(await term.ui.multiSelect({ message: "repos", choices: ["a", "b"], initial: ["a", "b"] }), []);
    term.ui.close();
  });

  test("input edits text, accepts defaults and cancels a blank required value", async () => {
    const term = virtualTerminal();
    term.type("abc", KEYS.backspace, KEYS.enter);
    assert.equal(await term.ui.input({ message: "name" }), "ab");
    term.type(KEYS.enter);
    assert.equal(await term.ui.input({ message: "branch", initial: "main" }), "main");
    term.type(KEYS.enter);
    assert.equal(await term.ui.input({ message: "more", optional: true }), "");
    term.type(KEYS.enter);
    await assert.rejects(term.ui.input({ message: "target directory" }), (error) => {
      assert.ok(error instanceof CancelledError);
      assert.equal(error.message, "cancelled; missing target directory");
      return true;
    });
    term.ui.close();
  });

  test("confirm answers y, n and Enter for the default", async () => {
    const term = virtualTerminal();
    term.type("y");
    assert.equal(await term.ui.confirm({ message: "Apply?" }), true);
    term.type("n");
    assert.equal(await term.ui.confirm({ message: "Apply?", initial: true }), false);
    term.type(KEYS.enter);
    assert.equal(await term.ui.confirm({ message: "Apply?" }), false);
    term.ui.close();
  });

  test("editList collects lines until a blank one", async () => {
    const term = virtualTerminal();
    term.type("npm ci", KEYS.enter, "npm test", KEYS.enter, KEYS.enter);
    assert.deepEqual(await term.ui.editList({ message: (index) => `command ${index}` }), ["npm ci", "npm test"]);
    term.ui.close();
  });

  test("keys typed ahead in one chunk reach the following prompts", async () => {
    const term = virtualTerminal();
    term.type(KEYS.down, KEYS.enter, "y");
    assert.equal(await term.ui.select({ message: "host", choices: HOSTS }), "codex-cli");
    assert.equal(await term.ui.confirm({ message: "Apply?" }), true);
    term.ui.close();
  });

  test("Ctrl+C cancels, restores raw mode and shows the cursor", async () => {
    const term = virtualTerminal();
    term.type(KEYS.down, KEYS.ctrlC);
    await assert.rejects(term.ui.select({ message: "host", choices: HOSTS }), CancelledError);
    assert.deepEqual(term.raw, [true, false]);
    const output = term.output();
    assert.ok(output.lastIndexOf(CURSOR_SHOW) > output.lastIndexOf(CURSOR_HIDE), "cursor shown after cancel");
    assert.match(stripAnsi(output), /host › cancelled/);
    term.ui.close();
  });

  test("NO_COLOR keeps key navigation but emits no color codes", async () => {
    const term = virtualTerminal({ env: { NO_COLOR: "1" } });
    assert.equal(term.ui.tty, true);
    assert.equal(term.ui.color, false);
    term.type(KEYS.down, KEYS.enter, KEYS.space, KEYS.enter, "y");
    assert.equal(await term.ui.select({ message: "host", choices: HOSTS }), "codex-cli");
    assert.deepEqual(await term.ui.multiSelect({ message: "repos", choices: ["a", "b"] }), ["a"]);
    assert.equal(await term.ui.confirm({ message: "Apply?" }), true);
    term.ui.step(1, 3, "Host");
    term.ui.out(term.ui.diff("--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n"));
    assert.equal(hasColorCodes(term.output()), false);
    assert.match(term.output(), /Step 1\/3 · Host/);
    term.ui.close();
  });
});

describe("plain fallback without a TTY", () => {
  test("prompts read lines with the 1.0.0 wording and print no ANSI codes", async () => {
    const term = virtualTerminal({ tty: false });
    assert.equal(term.ui.tty, false);
    term.type("\n", "codex-cli\n", "e\n", "y\n", "\n", "a, b\n", "x\n", "\n", "dir\n");
    assert.equal(await term.ui.select({ message: "host", choices: HOSTS, initial: "copilot-vscode" }), "copilot-vscode");
    assert.equal(await term.ui.select({ message: "host", choices: HOSTS, initial: "copilot-vscode" }), "codex-cli");
    const bootstrap = {
      message: "Store?",
      choices: [{ value: "yes", key: "y" }, { value: "edit", key: "e" }, { value: "no", key: "n" }],
      plain: "Store these bootstrap steps? [y]es / [e]dit / [n]o, store none: ",
      fallback: "no",
    };
    assert.equal(await term.ui.select(bootstrap), "edit");
    assert.equal(await term.ui.confirm({ message: "Apply this operation to the selected target?" }), true);
    assert.equal(await term.ui.confirm({ message: "Apply?" }), false);
    assert.deepEqual(await term.ui.multiSelect({ message: "repos", choices: ["a", "b", "c"] }), ["a", "b"]);
    assert.deepEqual(await term.ui.editList({ message: (index) => `command ${index}` }), ["x"]);
    assert.equal(await term.ui.input({ message: "target directory" }), "dir");
    term.ui.step(1, 2, "ignored without a TTY");
    term.ui.out(term.ui.diff("-a\n+b\n"));
    const output = term.output();
    assert.ok(output.includes("host [copilot-vscode] (choices: claude-code, codex-cli, copilot-vscode; Enter accepts the default): "));
    assert.ok(output.includes("Store these bootstrap steps? [y]es / [e]dit / [n]o, store none: "));
    assert.ok(output.includes("Apply this operation to the selected target? [y/N] "));
    assert.ok(output.includes("command 1 (blank to finish): "));
    assert.ok(output.includes("target directory (blank cancels): "));
    assert.doesNotMatch(output, ESCAPE);
    term.ui.close();
  });

  test("unsupported answers, blank required values and end of input stop the prompt", async () => {
    const term = virtualTerminal({ tty: false });
    term.type("nearby\n", "\n");
    await assert.rejects(
      term.ui.select({ message: "worktree location", choices: ["repo", "home"], initial: "repo" }),
      (error) => error instanceof UiError && error.message === "unsupported worktree location: nearby",
    );
    await assert.rejects(term.ui.input({ message: "target directory" }), CancelledError);
    term.end();
    await assert.rejects(term.ui.input({ message: "anything" }), (error) => error instanceof UiError && /EOF/.test(error.message));
    term.ui.close();
  });
});

describe("render helpers", () => {
  test("colored diff lines only with color enabled", () => {
    const diff = "--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n c\n";
    assert.equal(colorDiff(styler(false), diff), diff);
    const colored = colorDiff(styler(true), diff);
    assert.match(colored, /\x1b\[31m-a\x1b\[39m/);
    assert.match(colored, /\x1b\[32m\+b\x1b\[39m/);
    assert.match(colored, /\n c\n$/);
  });

  test("box frames lines at equal width", () => {
    const lines = box(["one", "three"], { title: "Summary" }).trimEnd().split("\n");
    assert.equal(new Set(lines.map((line) => line.length)).size, 1, lines.join("\n"));
    assert.match(lines[1], /^\| one +\|$/);
  });

  test("box clamps to the terminal width and wraps long lines without losing characters", () => {
    const path = `/tmp/${"very-long-folder-name/".repeat(6)}repos/app`;
    const lines = [`git clone --branch main -- file://${path}.git ${path}`, "short line"];
    const framed = box(lines, { title: "Stage 1 · structure", columns: 60 }).trimEnd().split("\n");
    assert.ok(framed.every((line) => line.length <= 59), framed.join("\n"));
    assert.equal(new Set(framed.map((line) => line.length)).size, 1, "equal frame width");
    const content = framed.slice(1, -1).map((line) => line.slice(2, -2).trim()).join(" ");
    assert.equal(content.replace(/\s+/g, ""), lines.join("").replace(/\s+/g, ""), "every character kept");
    assert.match(framed[0], /^\+- Stage 1 · structure -+\+$/);
  });

  test("the workspace introduction renders inside an 80-column terminal without wrapping", () => {
    const text = readFileSync(new URL("../lib/templates/workspace-intro.txt", import.meta.url), "utf8").trimEnd().split("\n");
    const framed = box(text, { title: "Your team workspace", columns: 80 }).trimEnd().split("\n");
    assert.ok(framed.every((line) => line.length <= 79), framed.join("\n"));
    assert.equal(framed.length, text.length + 2, "no line wrapped");
    assert.match(framed.join("\n"), /Documentation Repo[\s\S]*Source repositories[\s\S]*Reference repositories[\s\S]*worktrees\//);
  });

  test("box without a width keeps every line whole; a long title is shortened in the middle", () => {
    const long = "x".repeat(150);
    assert.ok(box([long]).includes(`| ${long} |`));
    const framed = box(["a"], { title: `T${"-".repeat(100)}Z`, columns: 30 }).split("\n");
    assert.ok(framed[0].length <= 29 && framed[0].includes("…") && framed[0].includes("Z"), framed[0]);
    assert.equal(middleEllipsis("abcdefghij", 5), "ab…ij");
  });

  test("ui.box clamps on a TTY and prints full lines without one", () => {
    const long = `create folder /tmp/${"nested/".repeat(20)}team`;
    const tty = virtualTerminal();
    tty.ui.box([long], { title: "Stage 1 · structure" });
    assert.ok(tty.output().trimEnd().split("\n").every((line) => line.length <= 79));
    let plain = "";
    const ui = createUi({ stdin: new PassThrough(), stdout: { write: (text) => { plain += text; } }, env: {} });
    ui.box([long], { title: "Stage 1 · structure" });
    assert.ok(plain.includes(`| ${long} |`), plain);
    tty.ui.close();
    ui.close();
  });

  test("spinner.run turns SIGINT into CancelledError and aborts the work", async () => {
    let output = "";
    const signals = new EventEmitter();
    const stdout = { write: (text) => { output += text; } };
    const spinner = createSpinner({ stdout, tty: true, style: styler(false), signals }).start("querying x");
    let aborted = false;
    const pending = spinner.run((signal) => new Promise((resolve) => {
      signal.addEventListener("abort", () => {
        aborted = true;
        resolve("late");
      });
    }));
    signals.emit("SIGINT");
    await assert.rejects(pending, CancelledError);
    assert.ok(aborted);
    assert.equal(signals.listenerCount("SIGINT"), 0, "SIGINT listener removed");
    assert.match(output, /cancelled: querying x\n$/);
  });

  test("spinner.log prints lines above the animated line", () => {
    let output = "";
    const stdout = { write: (text) => { output += text; } };
    const spinner = createSpinner({ stdout, tty: true, style: styler(false) }).start("syncing");
    spinner.log("cloned: a\n");
    spinner.stop("done");
    assert.match(output, /\r\x1b\[Kcloned: a\n\r\x1b\[K. syncing/);
  });

  test("an interrupted child process is terminated", async () => {
    const signals = new EventEmitter();
    let pid;
    const pending = interruptible((signal) => runProcess(process.execPath, ["-e", "console.log(process.pid); setInterval(() => {}, 1000)"], {
      signal,
      onStdout: (text) => {
        pid = Number(text.trim());
        signals.emit("SIGINT");
      },
    }), { signals });
    await assert.rejects(pending, CancelledError);
    assert.ok(pid > 0);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "child terminated");
  });

  test("spinner prints plain start and final lines without a TTY", () => {
    let output = "";
    const stdout = { write: (text) => { output += text; } };
    createSpinner({ stdout, tty: false, style: styler(false) }).start("Cloning x").stop("Cloned x");
    assert.equal(output, "Cloning x\nCloned x\n");
  });
});

describe("CLI without a TTY", () => {
  let scratch;
  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-ui-")));
  });
  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  test("piped interactive setup prints no ANSI escape sequences (AC-20 part)", () => {
    const root = join(scratch, "project");
    execFileSync("git", ["init", "-q", "-b", "main", root]);
    writeFileSync(join(root, ".gitignore"), "build/\n");
    // host, mode, location (defaults); no details, .gitignore diff, apply (nothing detected: no bootstrap question)
    const result = spawnSync(process.execPath, [BIN, root], { input: "\n\n\nn\ny\ny\n", encoding: "utf8", env: { ...process.env, FORCE_COLOR: "1" } });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^\+\.agentic-toolkit\/local\.json$/m, "diff shown");
    assert.doesNotMatch(result.stdout + result.stderr, ESCAPE);
  });
});

// PTY smoke test (AC-19): util-linux `script` gives the CLI a real pseudo-terminal.
const scriptCheck = process.platform === "linux" ? spawnSync("script", ["--version"], { encoding: "utf8" }) : null;
const ptySkip = process.platform !== "linux"
  ? "PTY smoke test needs util-linux script on Linux"
  : scriptCheck.error || scriptCheck.status !== 0 || !/util-linux/.test(scriptCheck.stdout)
    ? "util-linux script is not available; PTY smoke test not run"
    : false;

/**
 * Run the CLI in a pseudo-terminal; each step waits for its pattern in the
 * output and then sends its keys. Resolves with the exit status and output.
 */
function runInPty(args, steps, env, timeout = 20000) {
  const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
  const command = [process.execPath, BIN, ...args].map(quote).join(" ");
  return new Promise((resolve, reject) => {
    const child = spawn("script", ["-qec", command, "/dev/null"], { env, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let next = 0;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`PTY run timed out at step ${next}; output:\n${output}`));
    }, timeout);
    const advance = () => {
      while (next < steps.length && steps[next].waitFor.test(output.slice(steps[next].from ?? 0))) {
        const step = steps[next];
        next += 1;
        if (next < steps.length) steps[next].from = output.length;
        child.stdin.write(step.send);
      }
    };
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
      advance();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (status) => {
      clearTimeout(timer);
      child.stdin.destroy();
      resolve({ status, output, completedSteps: next });
    });
  });
}

describe("PTY smoke test", { skip: ptySkip }, () => {
  let scratch;
  let root;
  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-pty-")));
    root = join(scratch, "project");
    execFileSync("git", ["init", "-q", "-b", "main", root]);
  });
  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  test("arrow-key host selection and confirm complete setup without color under NO_COLOR", async () => {
    const env = { ...process.env, NO_COLOR: "1", TERM: "xterm" };
    const result = await runInPty([root, "--no-worktree"], [
      { waitFor: /Enter select/, send: KEYS.up },
      { waitFor: /> codex-cli/, send: KEYS.enter },
      { waitFor: /Show the details\?/, send: "n" },
      { waitFor: /Write these toolkit files now\?/, send: "y" },
    ], env);
    assert.equal(result.completedSteps, 4, result.output);
    assert.equal(result.status, 0, result.output);
    assert.equal(JSON.parse(readFileSync(join(root, ".agentic-toolkit/local.json"), "utf8")).host, "codex-cli");
    assert.match(result.output, /Setup complete for /);
    // progress header on a terminal (R18): host, settings, toolkit files, finish
    assert.match(result.output, /Step 1\/4 · Host[\s\S]*Step 3\/4 · Toolkit files[\s\S]*Step 4\/4 · Finish/);
    assert.equal(hasColorCodes(result.output), false, "NO_COLOR: no color codes");
    assert.doesNotMatch(result.output, /operation \(setup or generate\)/);
  });

  test("Ctrl+C before approval cancels without writes and restores the cursor", async () => {
    const env = { ...process.env, TERM: "xterm" };
    delete env.NO_COLOR;
    const result = await runInPty([root, "--no-worktree"], [
      { waitFor: /Enter select/, send: KEYS.down },
      { waitFor: /Enter select/, send: KEYS.ctrlC },
    ], env);
    assert.equal(result.status, 2, result.output);
    assert.match(result.output, /cancelled \(Ctrl\+C\); no target files written/);
    assert.ok(result.output.lastIndexOf(CURSOR_SHOW) > result.output.lastIndexOf(CURSOR_HIDE), "cursor shown again");
    assert.equal(existsSync(join(root, ".agentic-toolkit")), false);
    assert.equal(existsSync(join(root, ".gitignore")), false);
  });
});

/**
 * A git wrapper on PATH that hangs (sleep) for the given git subcommand and records
 * the sleeping process id; every other call runs the real git. No network.
 */
function hangingGit(scratch, subcommand) {
  const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const bin = join(scratch, "shim");
  const pidFile = join(scratch, "hanging.pid");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "git"), [
    "#!/bin/sh",
    `case " $* " in *" ${subcommand} "*) echo $$ > '${pidFile}'; exec sleep 30;; esac`,
    `exec '${real}' "$@"`,
    "",
  ].join("\n"));
  chmodSync(join(bin, "git"), 0o755);
  return { path: `${bin}:${process.env.PATH}`, pidFile };
}

function assertTerminated(pidFile) {
  assert.ok(existsSync(pidFile), "the hanging git process was started");
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, `git process ${pid} terminated`);
}

describe("PTY: Ctrl+C while a spinner runs (R18)", { skip: ptySkip }, () => {
  let scratch;
  let env;
  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "agentic-toolkit-pty-spin-")));
    mkdirSync(join(scratch, "home"));
    env = { ...gitEnv(join(scratch, "home")), TERM: "xterm", NO_COLOR: "1" };
  });
  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  test("during the default-branch query: cancel message, exit 2, git terminated", async () => {
    const target = join(scratch, "team");
    const remote = makeRemote(scratch, "lib-x", env);
    const shim = hangingGit(scratch, "ls-remote");
    const result = await runInPty([target, "--host", "claude-code", "--mode", "workspace", "--primary-name", "app", "--primary-role", "own"], [
      { waitFor: /Create these folders and repositories\?/, send: "y" },
      { waitFor: /add a workspace repository: URL/, send: `${pathToFileURL(remote.bare).href}\r` },
      // third spinner frame: the query has been running for a while
      { waitFor: /- querying the default branch of /, send: KEYS.ctrlC },
    ], { ...env, PATH: shim.path });
    assert.equal(result.completedSteps, 3, result.output);
    assert.equal(result.status, 2, result.output);
    assert.match(result.output, /cancelled: querying the default branch of /);
    assert.match(result.output, /cancelled \(Ctrl\+C\); no toolkit files written; the folders and repositories created before stay \(create folder /);
    assert.ok(result.output.lastIndexOf(CURSOR_SHOW) > result.output.lastIndexOf(CURSOR_HIDE), "cursor shown again");
    assertTerminated(shim.pidFile);
    assert.equal(existsSync(join(target, "repos", "app", ".agentic-toolkit")), false, "no toolkit files");
    // the structure box fits the terminal (80 columns without a reported size)
    const boxLines = stripAnsi(result.output).split(/\r?\n/).filter((line) => /^[+|]/.test(line));
    assert.ok(boxLines.length > 2 && boxLines.every((line) => line.length <= 79), boxLines.join("\n"));
  });

  test("during the workspace sync: streamed lines, cancel message, exit 2, clone terminated", async () => {
    const target = join(scratch, "team");
    const remote = makeRemote(scratch, "lib-x", env);
    const install = spawnSync(process.execPath, [BIN, target, "--host", "claude-code", "--mode", "workspace", "--primary-name", "app", "--primary-role", "own",
      "--workspace-repo", `lib-x=${pathToFileURL(remote.bare).href}`, "--non-interactive", "--authorize"], { encoding: "utf8", env });
    assert.equal(install.status, 0, install.stderr + install.stdout);
    rmSync(join(target, "refs", "lib-x"), { recursive: true, force: true });
    const shim = hangingGit(scratch, "clone");
    const result = await runInPty([target], [
      { waitFor: /Enter select/, send: "s" },
      // the line of the first repository arrives while the sync still runs; a few
      // spinner frames later the clone of lib-x hangs
      { waitFor: /new repository: app \(own\) \(this repository\)[^\n]*\n(?:[\s\S]*?syncing the workspace){4}/, send: KEYS.ctrlC },
    ], { ...env, PATH: shim.path });
    assert.equal(result.completedSteps, 2, result.output);
    assert.equal(result.status, 2, result.output);
    assert.match(result.output, /cancelled: syncing the workspace/);
    assert.match(result.output, /cancelled \(Ctrl\+C\); already done: workspace sync interrupted \(finished clones stay\); rerun: node \.agentic-toolkit\/bin\/workspace\.mjs sync/);
    assertTerminated(shim.pidFile);
  });
});
