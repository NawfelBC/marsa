import { describe, expect, it } from 'vitest';
import {
  busiestDay,
  crewShares,
  replyAgainstBaseline,
  resultsPeriod,
  speedCallout,
  splitDuration,
  winRateBySpeed,
} from './results';

const q = (minutes: number | null, outcome: 'won' | 'lost') => ({
  firstReplySeconds: minutes === null ? null : minutes * 60,
  outcome,
});

describe('win rate by reply speed', () => {
  it('buckets quotes under 30 min, 30 min – 4 h and over 4 h; won ÷ (won + lost)', () => {
    const quotes = [
      ...Array.from({ length: 17 }, () => q(12, 'won')),
      ...Array.from({ length: 33 }, () => q(20, 'lost')),
      q(29.9, 'won'),
      q(30, 'lost'),
      q(240, 'won'),
      q(241, 'lost'),
      q(600, 'lost'),
      q(null, 'won'),
    ];
    const b = winRateBySpeed(quotes);
    expect(b.map((x) => [x.key, x.won, x.lost])).toEqual([
      ['fast', 18, 33],
      ['medium', 1, 1],
      ['slow', 0, 2],
    ]);
    expect(b[0]!.rate).toBeCloseTo(18 / 51);
    expect(b[1]!.rate).toBe(0.5);
  });

  it('no decided quote in a bucket: no rate, never 0%', () => {
    expect(winRateBySpeed([]).map((b) => b.rate)).toEqual([null, null, null]);
  });

  it('the callout only when both ends have enough quotes and the slow end won at least once', () => {
    const many = (n: number, minutes: number, won: number) =>
      Array.from({ length: n }, (_, i) => q(minutes, i < won ? 'won' : 'lost'));
    const b = winRateBySpeed([...many(20, 10, 7), ...many(20, 300, 2)]);
    expect(speedCallout(b)).toBe('Replying in minutes wins 4× more often than replying after 4 hours.');
    expect(speedCallout(winRateBySpeed([...many(20, 10, 7), ...many(3, 300, 1)]))).toBeNull();
    expect(speedCallout(winRateBySpeed([...many(20, 10, 7), ...many(20, 300, 0)]))).toBeNull();
    expect(speedCallout(winRateBySpeed([...many(20, 10, 6), ...many(20, 300, 4)]))).toBe(
      'Replying in minutes wins 1.5× more often than replying after 4 hours.',
    );
  });
});

describe('the before-Marsa baseline', () => {
  it('14 min against 3 h 20 min is 14× faster', () => {
    expect(replyAgainstBaseline(840, 12_000)).toEqual({
      now: '14 min',
      before: '3 h 20 min',
      faster: '14× faster',
    });
  });

  it('is hidden without a measured baseline, never invented', () => {
    expect(replyAgainstBaseline(840, undefined)).toBeNull();
    expect(replyAgainstBaseline(840, 'not_measured')).toBeNull();
    expect(replyAgainstBaseline(null, 12_000)).toBeNull();
  });

  it('splits a duration into its number and unit', () => {
    expect(splitDuration('14 min')).toEqual(['14', 'min']);
    expect(splitDuration('3 h 20 min')).toEqual(['3 h 20', 'min']);
    expect(splitDuration('2 h')).toEqual(['2', 'h']);
  });
});

describe('work by crew member and the busiest day', () => {
  it('top five and "Others (4)", shares in whole percent', () => {
    const rows = [
      ['oc', 1840],
      ['do', 864],
      ['ap', 212],
      ['cs', 196],
      ['po', 94],
      ['sc', 90],
      ['cos', 70],
      ['sa', 46],
      ['pr', 0],
      ['x', 0],
      ['y', 0],
      ['z', 0],
      ['w', 0],
    ] as const;
    const s = crewShares(rows.map(([key, tasks]) => ({ key, label: key, tasks })));
    expect(s.map((x) => [x.label, x.tasks, x.percent])).toEqual([
      ['oc', 1840, 54],
      ['do', 864, 25],
      ['ap', 212, 6],
      ['cs', 196, 6],
      ['po', 94, 3],
      ['Others (3)', 206, 6],
    ]);
    expect(crewShares([])).toEqual([]);
  });

  it('busiest day', () => {
    expect(
      busiestDay([
        { date: '2026-10-19', tasks: 612 },
        { date: '2026-10-22', tasks: 640 },
      ]),
    ).toEqual({ date: '2026-10-22', tasks: 640 });
    expect(busiestDay([{ date: '2026-10-19', tasks: 0 }])).toBeNull();
  });
});

describe('periods', () => {
  const now = new Date('2026-10-27T05:46:00Z'); // Tue 27 Oct 09:46 Dubai
  it('the last full week, the month so far, since go-live', () => {
    const w = resultsPeriod('week', now, 'Asia/Dubai', '2026-09-22');
    expect([w.start.toISOString(), w.end.toISOString(), w.label]).toEqual([
      '2026-10-18T20:00:00.000Z',
      '2026-10-25T20:00:00.000Z',
      'Week 43 · 19–25 Oct',
    ]);
    expect(resultsPeriod('month', now, 'Asia/Dubai', '2026-09-22').label).toBe('October');
    expect(resultsPeriod('all', now, 'Asia/Dubai', '2026-09-22').label).toBe('Since go-live · 22 Sept');
  });
});

describe('results: the quieter cases', () => {
  it('no baseline, a non-numeric one or no median says nothing; a small gain has no "faster"', () => {
    expect(replyAgainstBaseline(null, 12_000)).toBeNull();
    expect(replyAgainstBaseline(600, 'spot_checks')).toBeNull();
    expect(replyAgainstBaseline(600, 0)).toBeNull();
    expect(replyAgainstBaseline(600, 700)).toMatchObject({ faster: null });
  });

  it('a duration without a unit stays whole; no crew tasks means no shares; an empty period has no busiest day', () => {
    expect(splitDuration('—')).toEqual(['—', '']);
    expect(crewShares([{ key: 'a', label: 'A', tasks: 0 }])).toEqual([]);
    expect(busiestDay([{ date: '2026-10-27', tasks: 0 }])).toBeNull();
    expect(busiestDay([])).toBeNull();
  });

  it('since go-live before the go-live date starts today', () => {
    const p = resultsPeriod('all', new Date('2026-10-27T05:46:00Z'), 'Asia/Dubai', '2026-11-05');
    expect(p.label).toBe('Since go-live · 27 Oct');
  });
});
