// Stand-in for claude: plays the steps of its first argument, a JSON list.
//   { line: {…} }    print an event          { text: "…" }    print a raw line
//   { sleep: ms }    wait                    { detach: file } start a process that left the
//   { stderr: "…" }  print to stderr                          session, write its pid to file
//   { exit: code }   end now                 { ignoreTerm: true }  survive SIGTERM
//   { pid: file }    write the own pid to file
//   { write: [file, text] }          write a file
//   { run: [program, ...args] }      run a command; exit 9 if it fails
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

for (const step of JSON.parse(process.argv[2])) {
  if (step.line) process.stdout.write(`${JSON.stringify(step.line)}\n`);
  if (step.text) process.stdout.write(`${step.text}\n`);
  if (step.stderr) process.stderr.write(`${step.stderr}\n`);
  if (step.write) writeFileSync(step.write[0], step.write[1]);
  if (step.run) {
    const [program, ...args] = step.run;
    const done = spawnSync(program, args, { stdio: ["ignore", "ignore", "inherit"] });
    if (done.status !== 0) process.exit(9);
  }
  if (step.pid) writeFileSync(step.pid, String(process.pid));
  if (step.ignoreTerm) process.on("SIGTERM", () => {});
  if (step.detach) {
    // detached is setsid: a group and session of its own; inherited stdout stays open.
    const child = spawn("sleep", ["60"], { detached: true, stdio: ["ignore", "inherit", "ignore"] });
    child.unref();
    writeFileSync(step.detach, String(child.pid));
  }
  if (step.sleep) await new Promise((done) => setTimeout(done, step.sleep));
  if (step.exit !== undefined) process.exit(step.exit);
}
