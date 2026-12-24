// Counts the active time of a session and calls onExpire once it reaches the limit.
// Waiting for quota stops the count, at most for the announced time, so that a session
// that hangs afterwards still ends.

export type Clock = {
  now(): number;
  /** Run fn after ms; returns the cancel function. */
  after(ms: number, fn: () => void): () => void;
};

export const systemClock: Clock = {
  now: () => performance.now(),
  after(ms, fn) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
};

export function startTimeLimit(clock: Clock, limitMs: number, onExpire: () => void) {
  let active = 0;
  let waited = 0;
  let since = clock.now();
  let paused = false;
  let cancel = clock.after(limitMs, onExpire);

  const settle = () => {
    const now = clock.now();
    if (paused) waited += now - since;
    else active += now - since;
    since = now;
  };
  const resume = () => {
    if (!paused) return;
    settle();
    paused = false;
    cancel();
    cancel = clock.after(Math.max(0, limitMs - active), onExpire);
  };
  return {
    /** Stop counting until resume(), at most for ms. */
    pause(ms: number) {
      settle();
      paused = true;
      cancel();
      cancel = clock.after(ms, resume);
    },
    resume,
    /** End the count; active and waited time in milliseconds. */
    stop() {
      settle();
      cancel();
      return { active, waited };
    },
  };
}
