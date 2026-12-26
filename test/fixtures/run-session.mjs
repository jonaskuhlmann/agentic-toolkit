// A factory of its own process, so that a test can stop it: starts one session with the
// stand-in for claude. Arguments: folder, steps as JSON, what to do once the session runs
// ("wait", "throw", "exit", or "handler" for a caller with its own SIGTERM handler).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { runSession } from "../../core/bin/factory/session.ts";

const [root, steps, then] = process.argv.slice(2);
const FAKE = fileURLToPath(new URL("fake-claude.mjs", import.meta.url));
// once: the handler is gone when the session has ended, and still the caller decides.
if (then === "handler") process.once("SIGTERM", () => {});
if (then === "throw" || then === "exit") {
  const poll = setInterval(() => {
    if (!existsSync(join(root, "detached.pid"))) return;
    clearInterval(poll);
    if (then === "exit") process.exit(3);
    throw new Error("the factory broke");
  }, 20);
}
// No top-level await: Bun would hold an uncaught error back until it ends.
runSession({
  prompt: "x", cwd: root, worktrees: [], slot: 1, limits: { sessionMinutes: 5, idleMinutes: 5, quotaWaitMinutes: 5 }, log: join(root, "log.jsonl"),
}, { spawn: (_command, _args, options) => spawn(process.execPath, [FAKE, steps], options) }).then((result) => console.log(JSON.stringify(result)));
