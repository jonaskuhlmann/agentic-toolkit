// bun run test: every test file in a bun process of its own, several at a time. Tests in
// one file share its working directory and environment and still run one after another.
//   bun run test                     all files in test/
//   bun run test test/a.test.mjs …   only these
//   TEST_JOBS=4 bun run test         number of processes; default: the processors, at most 8
import { spawn } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const TEST_FILE = /[._](test|spec)\.[cm]?[jt]sx?$/;

const jobs = Number(process.env.TEST_JOBS ?? Math.min(8, availableParallelism()));
if (!Number.isInteger(jobs) || jobs < 1) {
  console.error("TEST_JOBS must be a whole number from 1");
  process.exit(2);
}

const named = process.argv.slice(2);
const files = named.length ? named : readdirSync(join(TOOLKIT, "test"), { recursive: true })
  .filter((name) => TEST_FILE.test(name)).map((name) => join("test", name));
const cwd = named.length ? process.cwd() : TOOLKIT;
const size = (file) => statSync(resolve(cwd, file), { throwIfNoEntry: false })?.size ?? 0;
// Large files first: they take longest, and a long one started last would run alone.
const queue = files.map((file) => ({ file, size: size(file) })).sort((a, b) => b.size - a.size);

const running = new Set();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => {
    for (const child of running) child.kill("SIGTERM");
    process.exit(1);
  });
}

/** Run one file; its output is kept together and returned with the counts. */
function runFile(file) {
  return new Promise((done) => {
    const from = performance.now();
    // An absolute path is a file to bun, never a name filter.
    const child = spawn(process.execPath, ["test", "--timeout", "60000", resolve(cwd, file)], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    running.add(child);
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    let ended = false;
    const end = (how, ok) => {
      if (ended) return;
      ended = true;
      running.delete(child);
      const count = (word) => Number(new RegExp(`^ *(\\d+) ${word}$`, "m").exec(output)?.[1] ?? 0);
      // Without this line the file ended early, for example with process.exit(0).
      const ran = Number(/^Ran (\d+) tests? across 1 file\./m.exec(output)?.[1] ?? 0);
      done({
        file, output, ran, pass: count("pass"), fail: count("fail"), skip: count("skip"), seconds: (performance.now() - from) / 1000,
        problem: ok && ran > 0 ? null : ok ? "ended without running its tests to the end" : how,
      });
    };
    child.once("error", (error) => end(error.message, false));
    child.once("close", (code, signal) => end(signal ? `signal ${signal}` : `exit ${code}`, code === 0));
  });
}

const start = performance.now();
const results = [];
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
  while (queue.length) {
    const result = await runFile(queue.shift().file);
    results.push(result);
    if (result.problem) console.log(`\n✗ ${result.file} (${result.problem})\n${result.output.trimEnd()}\n`);
    else console.log(`✓ ${result.file}  ${result.pass} pass${result.skip ? `, ${result.skip} skip` : ""}  ${result.seconds.toFixed(1)} s`);
  }
}));

const sum = (key) => results.reduce((total, result) => total + result[key], 0);
const red = results.filter(({ problem }) => problem);
console.log(`\n${sum("pass")} pass, ${sum("fail")} fail, ${sum("skip")} skip`);
console.log(`Ran ${sum("ran")} tests across ${results.length} files, ${jobs} at a time. [${((performance.now() - start) / 1000).toFixed(1)} s]`);
if (red.length) console.log(`Failed files:\n${red.map(({ file, problem }) => `  ${file} (${problem})`).join("\n")}`);
process.exit(red.length || !results.length ? 1 : 0);
