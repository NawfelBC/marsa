import { describe, expect, it } from 'vitest';
import { createPacer, type PacerTimers } from './pacer';

/** A fake clock driving the pacer's timers by hand. */
function fakeTimers() {
  let now = 0;
  let pending: Array<{ at: number; fn: () => void; id: number }> = [];
  let ids = 0;
  const timers: PacerTimers = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = ++ids;
      pending.push({ at: now + ms, fn, id });
      return id;
    },
    clearTimeout: (h) => {
      pending = pending.filter((p) => p.id !== h);
    },
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      pending.sort((a, b) => a.at - b.at);
      const next = pending[0];
      if (!next || next.at > end) break;
      pending.shift();
      now = next.at;
      next.fn();
    }
    now = end;
  };
  return { timers, advance };
}

describe('pacer', () => {
  it('shows a burst one item at a time, a lane at most every 3 s, the page at most every 500 ms', () => {
    const { timers, advance } = fakeTimers();
    const shown: Array<[number, string, number]> = [];
    const pacer = createPacer<number>({
      timers,
      channelGapMs: 3000,
      globalGapMs: 500,
      onShow: (c, item) => shown.push([timers.now(), c, item]),
    });
    // 13 lanes × 5 events arriving in the same instant (5 events/s for a second each).
    for (let lane = 0; lane < 13; lane++) for (let i = 0; i < 5; i++) pacer.push(`lane-${lane}`, i);
    advance(60_000);
    expect(shown).toHaveLength(65);
    // Never two changes at the same moment, never more than 2 per second.
    for (let i = 1; i < shown.length; i++)
      expect(shown[i]![0] - shown[i - 1]![0]).toBeGreaterThanOrEqual(500);
    // Each lane keeps its order and its 3 s spacing.
    for (let lane = 0; lane < 13; lane++) {
      const mine = shown.filter(([, c]) => c === `lane-${lane}`);
      expect(mine.map(([, , item]) => item)).toEqual([0, 1, 2, 3, 4]);
      for (let i = 1; i < mine.length; i++)
        expect(mine[i]![0] - mine[i - 1]![0]).toBeGreaterThanOrEqual(3000);
    }
  });

  it('shows the first event at once and is fair between lanes', () => {
    const { timers, advance } = fakeTimers();
    const shown: string[] = [];
    const pacer = createPacer<string>({ timers, onShow: (c) => shown.push(c) });
    pacer.push('a', 'x');
    pacer.push('a', 'y');
    pacer.push('b', 'z');
    advance(0);
    expect(shown).toEqual(['a']);
    advance(500);
    expect(shown).toEqual(['a', 'b']);
    advance(3000);
    expect(shown).toEqual(['a', 'b', 'a']);
    expect(pacer.size()).toBe(0);
  });

  it('collapses a lane that falls too far behind by its own rule, never reordering', () => {
    const { timers, advance } = fakeTimers();
    const shown: number[] = [];
    const pacer = createPacer<number>({
      timers,
      maxQueue: 3,
      collapse: (q) => q.slice(-2),
      onShow: (_c, i) => shown.push(i),
    });
    pacer.push('lane', 0);
    advance(0);
    for (let i = 1; i < 6; i++) pacer.push('lane', i);
    advance(30_000);
    expect(shown[0]).toBe(0);
    expect(shown).toEqual([...shown].sort((a, b) => a - b));
    expect(shown.at(-1)).toBe(5);
  });

  it('stops cleanly', () => {
    const { timers, advance } = fakeTimers();
    const shown: number[] = [];
    const pacer = createPacer<number>({ timers, onShow: (_c, i) => shown.push(i) });
    pacer.push('a', 1);
    pacer.push('a', 2);
    advance(0);
    pacer.stop();
    advance(10_000);
    expect(shown).toEqual([1]);
    pacer.push('a', 3);
    expect(pacer.size()).toBe(0);
  });
});
