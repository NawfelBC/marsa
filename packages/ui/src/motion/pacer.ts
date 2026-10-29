// The pacing queue (FEATURES-WOW §0, §1, §7): real events arrive in bursts (13 crew members at 5 events
// a second); people read at a human pace. Events wait in a FIFO per channel (a crew lane, the hero
// caption, "Just finished") and are shown one at a time: a channel changes at most once per
// `channelGapMs`, and two changes anywhere on the page are always at least `globalGapMs` apart, so
// nothing flickers and nothing animates at the same moment. Order within a channel is never changed and
// nothing is invented; a channel that falls too far behind is collapsed by its own rule (e.g. jump to
// the newest task), never sped up.

export interface PacerTimers {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface PacerOptions<T> {
  /** Minimum time between two changes on the whole page (≤ 2 per second at 500). */
  globalGapMs?: number;
  /** Minimum time between two changes of one channel (a lane advances one step every ~3 s). */
  channelGapMs?: number | ((channel: string) => number);
  /** Called when a channel's queue grows past `maxQueue`: returns the queue to keep (same order). */
  collapse?: (queue: T[], channel: string) => T[];
  maxQueue?: number;
  onShow: (channel: string, item: T) => void;
  timers?: PacerTimers;
}

export interface Pacer<T> {
  push(channel: string, item: T): void;
  /** Items waiting, all channels. */
  size(): number;
  stop(): void;
}

const browserTimers: PacerTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

export function createPacer<T>(options: PacerOptions<T>): Pacer<T> {
  const timers = options.timers ?? browserTimers;
  const globalGap = options.globalGapMs ?? 500;
  const channelGap = (c: string) =>
    typeof options.channelGapMs === 'function' ? options.channelGapMs(c) : (options.channelGapMs ?? 3000);
  const maxQueue = options.maxQueue ?? 12;
  const queues = new Map<string, T[]>();
  const lastShown = new Map<string, number>();
  let lastAny = -Infinity;
  let timer: unknown = null;
  let stopped = false;

  const readyAt = (channel: string) =>
    Math.max((lastShown.get(channel) ?? -Infinity) + channelGap(channel), lastAny + globalGap);

  const pump = () => {
    timer = null;
    if (stopped) return;
    const now = timers.now();
    // The channel that has waited longest among those allowed to change now: fair across lanes.
    let pick: string | null = null;
    let next = Infinity;
    for (const [channel, queue] of queues) {
      if (queue.length === 0) continue;
      const at = readyAt(channel);
      if (at <= now) {
        if (pick === null || (lastShown.get(channel) ?? -Infinity) < (lastShown.get(pick) ?? -Infinity))
          pick = channel;
      } else next = Math.min(next, at);
    }
    if (pick !== null) {
      const item = queues.get(pick)!.shift()!;
      lastShown.set(pick, now);
      lastAny = now;
      options.onShow(pick, item);
      schedule();
      return;
    }
    if (next < Infinity) timer = timers.setTimeout(pump, next - now);
  };

  const schedule = () => {
    if (timer !== null || stopped) return;
    let earliest = Infinity;
    for (const [channel, queue] of queues)
      if (queue.length > 0) earliest = Math.min(earliest, readyAt(channel));
    if (earliest === Infinity) return;
    timer = timers.setTimeout(pump, Math.max(0, earliest - timers.now()));
  };

  return {
    push(channel, item) {
      if (stopped) return;
      let queue = queues.get(channel) ?? [];
      queue.push(item);
      if (queue.length > maxQueue && options.collapse) queue = options.collapse(queue, channel);
      queues.set(channel, queue);
      schedule();
    },
    size() {
      let n = 0;
      for (const q of queues.values()) n += q.length;
      return n;
    },
    stop() {
      stopped = true;
      if (timer !== null) timers.clearTimeout(timer);
      queues.clear();
    },
  };
}
