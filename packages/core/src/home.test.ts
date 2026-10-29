import { describe, expect, it } from 'vitest';
import {
  attentionIssue,
  attentionTone,
  decisionSplit,
  moneyProtected,
  needYou,
  needYouText,
  onTrack,
  waitedText,
  type Catch,
} from './home';
import { needsAttention } from './shipments';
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

describe('need you today: the attention reasons, split', () => {
  const s = (
    urgency: 1 | 2 | 3 | 4 | 5 | null,
    tone: 'crit' | 'warn' | 'accent' | 'ok' | 'muted' | 'info',
  ) => ({
    urgency,
    tone,
  });

  it('the demo: 1 urgent (missing document), 2 to check (mismatch, papers), 1 waiting on you (quote)', () => {
    const split = needYou([
      s(1, 'crit'),
      s(2, 'warn'),
      s(3, 'accent'),
      s(4, 'warn'),
      s(null, 'ok'),
      s(5, 'warn'),
    ]);
    expect(split).toEqual({ total: 4, urgent: 1, toCheck: 2, waiting: 1 });
    expect(needYouText(split)).toBe('1 urgent · 2 to check · 1 waiting on you');
  });

  it('counts only what needsAttention counts, so it agrees with the Shipments tab', () => {
    const states = [s(1, 'crit'), s(4, 'crit'), s(5, 'warn'), s(null, 'muted'), s(3, 'accent')];
    expect(needYou(states).total).toBe(states.filter(needsAttention).length);
  });

  it('a person-set blocked flag reads urgent; one free day left reads to check', () => {
    expect(needYou([s(4, 'crit'), s(4, 'warn')])).toEqual({ total: 2, urgent: 1, toCheck: 1, waiting: 0 });
  });

  it.each([
    [{ total: 0, urgent: 0, toCheck: 0, waiting: 0 }, 'Nothing needs you'],
    [{ total: 1, urgent: 0, toCheck: 0, waiting: 1 }, '1 waiting on you'],
    [{ total: 3, urgent: 3, toCheck: 0, waiting: 0 }, '3 urgent'],
    [{ total: 2, urgent: 0, toCheck: 2, waiting: 0 }, '2 to check'],
  ])('%o → %s', (split, text) => expect(needYouText(split)).toBe(text));

  it.each([
    [s(1, 'crit'), 'crit'],
    [s(2, 'warn'), 'warn'],
    [s(3, 'accent'), 'info'],
    [s(4, 'warn'), 'warn'],
    [s(4, 'crit'), 'crit'],
  ] as const)('card tone of %o is %s', (state, tone) => expect(attentionTone(state)).toBe(tone));

  it("the issue: the shipment's words, or the decision it waits for", () => {
    expect(attentionIssue({ urgency: 1, needs: 'Commercial invoice missing' })).toBe(
      'Commercial invoice missing',
    );
    expect(attentionIssue({ urgency: 3, needs: 'Quote awaiting approval' }, { quoteNumber: 'Q-1194' })).toBe(
      'Quote Q-1194 waiting for your approval',
    );
    expect(attentionIssue({ urgency: 3, needs: 'Chase awaiting approval' })).toBe(
      'Chase waiting for your approval',
    );
  });
});

describe('money protected: today, the month and the links of each catch', () => {
  it('every item keeps its link; the totals are the plain sums', () => {
    const items: Catch[] = [
      { kind: 'overcharge', amountMinor: 215_000, at: ago(27), href: '/app/invoices/a', caption: 'a' },
      { kind: 'overcharge', amountMinor: 97_000, at: ago(99), href: '/app/invoices/b', caption: 'b' },
    ];
    const m = moneyProtected(items, now, TZ);
    expect(m.today).toBe(312_000);
    expect(m.items.map((i) => i.href)).toEqual(['/app/invoices/a', '/app/invoices/b']);
    expect(m.today).toBe(m.items.reduce((n, i) => n + i.amountMinor, 0));
    expect(Object.values(m.byKind).reduce((n, v) => n + v, 0)).toBe(m.today);
  });

  it('free-time fees count only as linked catches; nothing is added for a warning on its own', () => {
    const m = moneyProtected(
      [
        {
          kind: 'free_time',
          amountMinor: 35_000,
          at: ago(5),
          href: '/app/shipments/KCS-10232',
          caption: 'f',
        },
      ],
      now,
      TZ,
    );
    expect(m.byKind).toEqual({ overcharge: 0, unbilled: 0, free_time: 35_000 });
    expect(moneyProtected([], now, TZ).today).toBe(0);
  });
});
