// A clock abstraction so that tests and the demo can fake "now" (CLAUDE.md conventions).

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** A clock frozen at `at` (or advanced manually), for tests. */
export function fixedClock(
  at: Date | string,
): Clock & { set(next: Date | string): void; advanceMs(ms: number): void } {
  let current = new Date(at);
  return {
    now: () => new Date(current),
    set: (next) => {
      current = new Date(next);
    },
    advanceMs: (ms) => {
      current = new Date(current.getTime() + ms);
    },
  };
}
