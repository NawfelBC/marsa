import { describe, expect, it } from 'vitest';
import { decisionSplit, moneyProtected, onTrack, waitedText, type Catch } from './home';
import { zonedTime } from './time';

const TZ = 'Asia/Dubai';
const now = zonedTime('2026-10-27', '09:46', TZ);
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

describe('decision bar', () => {
  it('splits the 7 demo decisions into 3 quotes, 2 documents and 2 invoices; the oldest waited 1 h', () => {
    const split = decisionSplit(
      [
        { kind: 'send_quote', createdAt: ago(4) },
        { kind: 'send_quote', createdAt: ago(48) },
        { kind: 'send_followup', createdAt: ago(60) },
        { kind: 'resolve_mismatch', createdAt: ago(12) },
        { kind: 'send_chase', createdAt: ago(31) },
        { kind: 'post_supplier_invoice', createdAt: ago(25) },
        { kind: 'post_supplier_invoice', createdAt: ago(66) },
      ],
      now,
    );
    expect(split.total).toBe(7);
    expect(split.groups.map((g) => g.label)).toEqual(['3 quotes', '2 documents', '2 invoices']);
    expect(waitedText(split.oldestMinutes!)).toBe('1 h');
  });

  it('nothing waiting: no groups, no age', () => {
    expect(decisionSplit([], now)).toEqual({ total: 0, groups: [], oldestMinutes: null });
  });

  it.each([
    [0, '1 min'],
    [25, '25 min'],
    [61, '1 h'],
    [47 * 60, '47 h'],
    [72 * 60, '3 days'],
  ])('%i minutes → %s', (m, text) => expect(waitedText(m)).toBe(text));
});

describe('shipments on track (the Needs attention rule)', () => {
  it('138 of 142 when 4 need attention', () => {
    const rows = Array.from({ length: 142 }, (_, i) => ({ needsAttention: i < 4 }));
    expect(onTrack(rows)).toEqual({ active: 142, onTrack: 138, attention: 4 });
    expect(onTrack([])).toEqual({ active: 0, onTrack: 0, attention: 0 });
  });
});

describe('money protected: sums of linked catches, nothing estimated', () => {
  const c = (kind: Catch['kind'], amountMinor: number, at: Date, href = '/app/invoices/x'): Catch => ({
    kind,
    amountMinor,
    at,
    href,
    caption: 'x',
  });
  const catches = [
    c('overcharge', 215_000, ago(29)),
    c('overcharge', 97_000, ago(101)),
    c('unbilled', 41_000, ago(5), '/app/shipments/KCS-10301'),
    // Yesterday 23:30 Dubai: not today, but this month.
    c('overcharge', 50_000, zonedTime('2026-10-26', '23:30', TZ)),
    // Last month: neither.
    c('unbilled', 99_000, zonedTime('2026-09-30', '12:00', TZ)),
  ];

  it('today, the month, the breakdown and the items each amount is made of', () => {
    const m = moneyProtected(catches, now, TZ);
    expect(m.today).toBe(353_000);
    expect(m.month).toBe(403_000);
    expect(m.byKind).toEqual({ overcharge: 312_000, unbilled: 41_000, free_time: 0 });
    expect(m.items.map((i) => i.amountMinor)).toEqual([41_000, 215_000, 97_000]);
    expect(m.items.reduce((s, i) => s + i.amountMinor, 0)).toBe(m.today);
  });

  it('30 days ending today, zero on quiet days', () => {
    const m = moneyProtected(catches, now, TZ);
    expect(m.daily).toHaveLength(30);
    expect(m.daily.at(-1)).toEqual({ date: '2026-10-27', amountMinor: 353_000 });
    expect(m.daily.at(-2)).toEqual({ date: '2026-10-26', amountMinor: 50_000 });
    expect(m.daily[0]!.date).toBe('2026-09-28');
    expect(m.daily.find((d) => d.date === '2026-09-30')?.amountMinor).toBe(99_000);
  });

  it('a day with nothing caught reads AED 0 today, the month carries the tile', () => {
    const m = moneyProtected([c('overcharge', 50_000, zonedTime('2026-10-26', '10:00', TZ))], now, TZ);
    expect([m.today, m.month, m.items]).toEqual([0, 50_000, []]);
  });
});
