// The two time limits of a session, both in active time: the session limit starts again
// with restart() (progress), the idle limit with output(). onExpire is called once, for the
// limit that is reached first. Waiting for quota stops both counts, at most for the
// announced time, so that a session that hangs afterwards still ends.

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

export type Limit = "session" | "idle";

export function startTimeLimit(
  clock: Clock, { sessionMs, idleMs }: { sessionMs: number; idleMs: number }, onExpire: (limit: Limit) => void,
) {
  let active = 0;
  let waited = 0;
  /** Active time since the last restart() and since the last output(). */
  let used = 0;
  let silent = 0;
  let longestSilence = 0;
  let since = clock.now();
  let paused = false;
  /** Expired or stopped: no timer is started any more. */
  let over = false;
  let cancel = () => {};

  const settle = () => {
    const now = clock.now();
    const passed = now - since;
    since = now;
    if (paused) {
      waited += passed;
      return;
    }
    active += passed;
    used += passed;
    silent += passed;
    longestSilence = Math.max(longestSilence, silent);
  };
  const expire = () => {
    settle();
    over = true;
    onExpire(sessionMs - used <= idleMs - silent ? "session" : "idle");
  };
  const arm = () => {
    cancel();
    if (!over) cancel = clock.after(Math.max(0, Math.min(sessionMs - used, idleMs - silent)), expire);
  };
  const resume = () => {
    if (over || !paused) return;
    settle();
    paused = false;
    arm();
  };
  arm();
  return {
    /** Stop counting until resume(), at most for ms. */
    pause(ms: number) {
      if (over) return;
      settle();
      paused = true;
      cancel();
      cancel = clock.after(ms, resume);
    },
    resume,
    /** The session did something: the idle limit starts again. */
    output() {
      if (over) return;
      settle();
      silent = 0;
      if (!paused) arm();
    },
    /** The session made progress: the session limit starts again. */
    restart() {
      if (over) return;
      settle();
      used = 0;
      if (!paused) arm();
    },
    /** End the count; active and waited time and the longest silence in milliseconds. */
    stop() {
      settle();
      over = true;
      cancel();
      return { active, waited, longestSilence };
    },
  };
}
