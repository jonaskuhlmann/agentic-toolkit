// Ends running sessions when the calling process ends: Claude has a process group of its
// own, so Ctrl+C or a signal to the caller does not reach it. SIGKILL and a power cut leave
// no time for this; Claude then runs on without a time limit.

import { constants } from "node:os";

type Session = {
  /** Begin to end the session; it calls leave() when nothing is left. */
  stop(signal: NodeJS.Signals): void;
  /** End everything at once, without waiting. */
  kill(): void;
};

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const running = new Map<Session, { left: Promise<void>; done: () => void }>();
let stopping: NodeJS.Signals | null = null;

/** The signal that is ending this process; no new session may start then. */
export const stoppedBy = () => stopping;

function onExit() {
  for (const session of running.keys()) session.kill();
}

function onSignal(signal: NodeJS.Signals) {
  // A second Ctrl+C does not wait; the exit event ends the sessions.
  if (stopping) process.exit(128 + constants.signals[signal]);
  stopping = signal;
  // Ask now: a handler of the caller may be gone when the sessions have ended.
  const handled = process.listenerCount(signal) > 1;
  for (const session of running.keys()) session.stop(signal);
  void Promise.all([...running.values()].map(({ left }) => left)).then(() => {
    unlisten();
    // Without a handler of the caller the signal does what it would have done without us.
    if (handled) stopping = null;
    else process.kill(process.pid, signal);
  });
}

function unlisten() {
  process.off("exit", onExit);
  for (const signal of SIGNALS) process.off(signal, onSignal);
}

/** Register a session; call the result when it has ended. */
export function enter(session: Session): () => void {
  if (!running.size) {
    process.on("exit", onExit);
    // First in line, so that onSignal still sees a once() handler of the caller.
    for (const signal of SIGNALS) process.prependListener(signal, onSignal);
  }
  let done = () => {};
  const left = new Promise<void>((resolve) => { done = resolve; });
  running.set(session, { left, done });
  return () => {
    running.delete(session);
    done();
    if (!running.size && !stopping) unlisten();
  };
}
