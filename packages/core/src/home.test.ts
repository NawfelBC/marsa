import { describe, expect, it } from 'vitest';
import {
  attentionTone,
  comingUp,
  crewQuiet,
  decideDoor,
  doorOrder,
  finishedLine,
  monthSpark,
  moneyProtected,
  onTrack,
  waitedText,
  watchDoor,
  type Catch,
  type ComingRow,
} from './home';
import { needsAttention } from './shipments';
import { zonedTime } from './time';

const TZ = 'Asia/Dubai';
const now = zonedTime('2026-10-27', '09:46', TZ);
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

describe('door order (per role)', () => {
  it.each([
    ['owner', ['protected', 'decide', 'watch']],
    ['manager', ['decide', 'watch', 'protected']],
    ['staff', ['decide', 'watch', 'protected']],
    ['operator', ['decide', 'watch', 'protected']],
  ] as const)('%s sees %o', (role, order) => expect(doorOrder(role)).toEqual(order));
});

describe('Decide', () => {
  it('the 7 demo decisions: "7 waiting · decisions for you · oldest 1 h"', () => {
    const door = decideDoor(
      [4, 48, 60, 12, 31, 25, 66].map((m) => ({ createdAt: ago(m) })),
      now,
    );
    expect(door).toMatchObject({
      quiet: false,
      value: '7',
      unit: 'waiting',
      label: 'decisions for you',
      sub: 'oldest 1 h',
    });
  });

  it('one decision reads singular', () => {
    expect(decideDoor([{ createdAt: ago(3) }], now)).toMatchObject({
      value: '1',
      label: 'decision for you',
      sub: 'oldest 3 min',
    });
  });

  it('nothing waiting: "All caught up"', () => {
    expect(decideDoor([], now)).toMatchObject({ quiet: true, value: 'All caught up', unit: null, sub: null });
  });

  it.each([
    [0, '1 min'],
    [25, '25 min'],
    [61, '1 h'],
    [47 * 60, '47 h'],
    [72 * 60, '3 days'],
  ])('%i minutes → %s', (m, text) => expect(waitedText(m)).toBe(text));
});

describe('Watch: the Needs attention rule', () => {
  const s = (urgency: 1 | 2 | 3 | 4 | 5 | null) => ({ urgency });

  it('138 of 142 on track when 4 need attention', () => {
    const states = Array.from({ length: 142 }, (_, i) => s(i < 4 ? ((i + 1) as 1 | 2 | 3 | 4) : null));
    const track = onTrack(states);
    expect(track).toEqual({ active: 142, onTrack: 138, attention: 4 });
    expect(watchDoor(track)).toMatchObject({
      quiet: false,
      value: '4',
      unit: 'of 142',
      label: 'shipments need attention',
      phoneLabel: 'need attention',
      sub: '138 on track',
    });
  });

  it('counts exactly what needsAttention counts (a low-severity mismatch is on track)', () => {
    const states = [s(1), s(2), s(3), s(4), s(5), s(null)];
    expect(onTrack(states).attention).toBe(states.filter(needsAttention).length);
    expect(onTrack(states)).toEqual({ active: 6, onTrack: 2, attention: 4 });
  });

  it('one shipment reads singular', () => {
    expect(watchDoor({ active: 9, onTrack: 8, attention: 1 })).toMatchObject({
      label: 'shipment needs attention',
      phoneLabel: 'needs attention',
    });
  });

  it('nothing needs attention: "All 142 on track"', () => {
    expect(watchDoor({ active: 142, onTrack: 142, attention: 0 })).toMatchObject({
      quiet: true,
      before: 'All',
      value: '142',
      unit: 'on track',
      sub: null,
    });
  });

  it('no active shipments at all', () => {
    expect(watchDoor(onTrack([]))).toMatchObject({ quiet: true, value: '0', label: 'no active shipments' });
  });

  it.each([
    [{ urgency: 1, tone: 'crit' }, 'crit'],
    [{ urgency: 2, tone: 'warn' }, 'warn'],
    [{ urgency: 3, tone: 'accent' }, 'info'],
    [{ urgency: 4, tone: 'warn' }, 'warn'],
    [{ urgency: 4, tone: 'crit' }, 'crit'],
  ] as const)('the tone of %o is %s', (state, tone) => expect(attentionTone(state)).toBe(tone));
});

describe('Protected: sums of linked catches, nothing estimated', () => {
  const c = (kind: Catch['kind'], amountMinor: number, at: Date, href = '/app/invoices/x'): Catch => ({
    kind,
    amountMinor,
    at,
    href,
    source: `${kind}:${amountMinor}`,
    caption: 'x',
  });
  const catches = [
    c('overcharge', 215_000, ago(29), '/app/invoices/a'),
    c('overcharge', 97_000, ago(101), '/app/invoices/b'),
    c('unbilled', 41_000, ago(5), '/app/shipments/KCS-10301'),
    // Yesterday 23:30 Dubai: not today, but this month.
    c('overcharge', 50_000, zonedTime('2026-10-26', '23:30', TZ)),
    // The 1st of the month at 00:10 Dubai (still September in UTC): this month.
    c('unbilled', 20_000, zonedTime('2026-10-01', '00:10', TZ)),
    // Last month: neither.
    c('unbilled', 99_000, zonedTime('2026-09-30', '12:00', TZ)),
  ];

  it('today and the month are plain sums; every item of today keeps its link', () => {
    const m = moneyProtected(catches, now, TZ);
    expect(m.today).toBe(353_000);
    expect(m.month).toBe(423_000);
    expect(m.items.map((i) => i.href)).toEqual([
      '/app/shipments/KCS-10301',
      '/app/invoices/a',
      '/app/invoices/b',
    ]);
    expect(m.items.reduce((n, i) => n + i.amountMinor, 0)).toBe(m.today);
  });

  it('the month by day: the 1st to today, zero on quiet days, adding up to the month', () => {
    const m = moneyProtected(catches, now, TZ);
    expect(m.daily).toHaveLength(27);
    expect(m.daily[0]).toEqual({ date: '2026-10-01', amountMinor: 20_000 });
    expect(m.daily.at(-2)).toEqual({ date: '2026-10-26', amountMinor: 50_000 });
    expect(m.daily.at(-1)).toEqual({ date: '2026-10-27', amountMinor: 353_000 });
    expect(m.daily.reduce((n, d) => n + d.amountMinor, 0)).toBe(m.month);
  });

  it('nothing caught today reads AED 0 today; the month still carries its figure', () => {
    const m = moneyProtected([c('overcharge', 50_000, zonedTime('2026-10-26', '10:00', TZ))], now, TZ);
    expect([m.today, m.month, m.items]).toEqual([0, 50_000, []]);
    expect(moneyProtected([], now, TZ)).toMatchObject({ today: 0, month: 0, items: [] });
  });

  it("a catch after the business clock's now (a demo clock behind real time) counts as today", () => {
    const m = moneyProtected([c('overcharge', 1_000, zonedTime('2026-10-28', '08:00', TZ))], now, TZ);
    expect([m.today, m.month, m.items.length]).toEqual([1_000, 1_000, 1]);
    expect(m.daily.at(-1)).toEqual({ date: '2026-10-27', amountMinor: 1_000 });
  });

  it('free-time fees count only as linked catches, never for a warning on its own', () => {
    const m = moneyProtected([c('free_time', 35_000, ago(5), '/app/shipments/KCS-10232')], now, TZ);
    expect([m.today, m.items[0]!.href]).toEqual([35_000, '/app/shipments/KCS-10232']);
  });
});

describe('the month sparkline', () => {
  it('rises with the running total and ends at the top right', () => {
    const s = monthSpark([{ amountMinor: 100 }, { amountMinor: 0 }, { amountMinor: 300 }]);
    expect(s.line).toBe('M4 65 L124 65 L244 14');
    expect(s.end).toEqual({ x: 244, y: 14 });
    expect(s.area).toBe('M4 65 L124 65 L244 14 L244 92 L4 92 Z');
  });

  it('a month with nothing caught is flat along the bottom', () => {
    expect(monthSpark([{ amountMinor: 0 }, { amountMinor: 0 }]).line).toBe('M4 82 L244 82');
  });

  it('the 1st of the month still draws a line', () => {
    expect(monthSpark([{ amountMinor: 500 }]).line).toBe('M4 82 L244 14');
    expect(monthSpark([]).line).toBe('M4 82 L244 82');
  });
});

describe('Coming up', () => {
  const at = (date: string, time: string) => zonedTime(date, time, TZ);
  const row = (over: Partial<ComingRow> & Pick<ComingRow, 'ref'>): ComingRow => ({
    id: over.ref,
    mode: 'sea_fcl',
    stage: 'in_transit',
    keyDate: { kind: 'none', at: null },
    state: { urgency: null, tone: 'ok' },
    destinationName: 'Jebel Ali',
    customerName: null,
    freeTime: null,
    quote: null,
    ...over,
  });
  // The demo: Tue 27 Oct 09:46.
  const demo: ComingRow[] = [
    row({ ref: 'KCS-10256', keyDate: { kind: 'eta', at: at('2026-10-28', '06:53') } }),
    row({
      ref: 'KCS-10342',
      stage: 'documents_pending',
      destinationName: 'Mundra',
      keyDate: { kind: 'etd', at: at('2026-10-30', '18:00') },
      state: { urgency: 2, tone: 'warn' },
    }),
    row({
      ref: 'KCS-10377',
      mode: 'air',
      stage: 'quoted',
      destinationName: 'Frankfurt',
      customerName: 'Al Majid Trading LLC',
      keyDate: { kind: 'ready', at: at('2026-10-29', '09:00') },
      state: { urgency: 3, tone: 'accent' },
      quote: { number: 'Q-1194', href: '/app/quotes/q1' },
    }),
    row({
      ref: 'KCS-10232',
      stage: 'arrived',
      freeTime: { label: '2 days free', tone: 'warn', container: 'MSKU4821930', daysLeft: 2 },
    }),
    row({
      ref: 'KCS-10318',
      keyDate: { kind: 'eta', at: at('2026-10-29', '06:00') },
      state: { urgency: 1, tone: 'crit' },
    }),
  ];

  it('the demo: urgent arrival, free time, the attention sailing, then the quote ready date', () => {
    expect(comingUp(demo, now, TZ)).toEqual([
      {
        key: 'kd-KCS-10318',
        tone: 'crit',
        subject: 'KCS-10318',
        text: 'arrives Jebel Ali',
        when: 'Thu 29',
        deadline: false,
        href: '/app/shipments/KCS-10318',
      },
      {
        key: 'ft-KCS-10232',
        tone: 'warn',
        subject: 'MSKU4821930',
        text: 'free time ends',
        when: 'in 2 days',
        deadline: true,
        href: '/app/shipments/KCS-10232',
      },
      {
        key: 'kd-KCS-10342',
        tone: 'info',
        subject: 'KCS-10342',
        text: 'sails to Mundra',
        when: 'Fri 30',
        deadline: false,
        href: '/app/shipments/KCS-10342',
      },
      {
        key: 'rd-KCS-10377',
        tone: 'info',
        subject: 'Q-1194',
        text: 'Al Majid cargo ready',
        when: 'Thu 29',
        deadline: false,
        href: '/app/quotes/q1',
      },
    ]);
  });

  it('the phone takes the first three; on-track arrivals fill free places, soonest first', () => {
    expect(comingUp(demo, now, TZ, { limit: 3 }).map((i) => i.subject)).toEqual([
      'KCS-10318',
      'MSKU4821930',
      'KCS-10342',
    ]);
    expect(
      comingUp(demo, now, TZ, { limit: 6 })
        .map((i) => i.subject)
        .slice(4),
    ).toEqual(['KCS-10256']);
  });

  it('free time over or on its last day comes first, in red', () => {
    const items = comingUp(
      [
        ...demo,
        row({
          ref: 'KCS-10299',
          freeTime: { label: '1 day over', tone: 'crit', container: 'TGHU1234567', daysLeft: -1 },
        }),
      ],
      now,
      TZ,
    );
    expect(items[0]).toMatchObject({ subject: 'TGHU1234567', tone: 'crit', when: '1 day over' });
  });

  it('leaves out what is past, beyond a week, unknown free time and road positions', () => {
    const items = comingUp(
      [
        row({ ref: 'PAST', keyDate: { kind: 'eta', at: ago(1) } }),
        row({ ref: 'FAR', keyDate: { kind: 'eta', at: at('2026-11-03', '10:00') } }),
        row({ ref: 'ROAD', mode: 'road', keyDate: { kind: 'location', at: null } }),
        row({ ref: 'UNKNOWN', freeTime: { label: 'Free time unknown', tone: 'muted' } }),
      ],
      now,
      TZ,
    );
    expect(items).toEqual([]);
  });

  it('air and road leave for; a quote without a number reads its ref; no customer, no name', () => {
    const items = comingUp(
      [
        row({
          ref: 'A',
          mode: 'air',
          destinationName: 'Almaty',
          keyDate: { kind: 'etd', at: at('2026-10-28', '03:00') },
        }),
        row({ ref: 'B', stage: 'quoted', keyDate: { kind: 'ready', at: at('2026-10-28', '04:00') } }),
      ],
      now,
      TZ,
    );
    expect(items.map((i) => `${i.subject} ${i.text}`)).toEqual(['B cargo ready', 'A leaves for Almaty']);
  });
});

describe('Coming up: edge cases', () => {
  const at = (date: string, time: string) => zonedTime(date, time, TZ);
  const base = {
    mode: 'sea_fcl' as const,
    stage: 'in_transit' as const,
    state: { urgency: null, tone: 'ok' as const },
    customerName: null,
    quote: null,
  };

  it('free time with no container or day count reads the ref and the chip', () => {
    const [item] = comingUp(
      [
        {
          ...base,
          id: 'x',
          ref: 'KCS-1',
          keyDate: { kind: 'none', at: null },
          destinationName: null,
          freeTime: { label: 'Last free day', tone: 'warn' },
        },
      ],
      now,
      TZ,
    );
    expect(item).toMatchObject({ subject: 'KCS-1', when: 'Last free day', deadline: true });
  });

  it('free time already over reads "ended"', () => {
    const [item] = comingUp(
      [
        {
          ...base,
          id: 'x',
          ref: 'KCS-1',
          keyDate: { kind: 'none', at: null },
          destinationName: null,
          freeTime: { label: '3 days over', tone: 'crit', container: 'TGHU1234567', daysLeft: -3 },
        },
      ],
      now,
      TZ,
    );
    expect(`${item!.subject} ${item!.text} · ${item!.when}`).toBe(
      'TGHU1234567 free time ended · 3 days over',
    );
  });

  it("a cargo-ready date earlier today is still coming up; yesterday's is not", () => {
    const ready = (ref: string, when: Date) => ({
      ...base,
      id: ref,
      ref,
      stage: 'quoted' as const,
      keyDate: { kind: 'ready' as const, at: when },
      destinationName: null,
      freeTime: null,
    });
    const items = comingUp(
      [ready('TODAY', at('2026-10-27', '08:00')), ready('YESTERDAY', at('2026-10-26', '17:00'))],
      now,
      TZ,
    );
    expect(items.map((i) => `${i.subject} · ${i.when}`)).toEqual(['TODAY · Tue 27']);
  });

  it('no destination: just the verb; same time: by ref', () => {
    const when = { kind: 'eta' as const, at: at('2026-10-28', '10:00') };
    const items = comingUp(
      [
        { ...base, id: 'b', ref: 'KCS-B', keyDate: when, destinationName: null, freeTime: null },
        { ...base, id: 'a', ref: 'KCS-A', keyDate: when, destinationName: null, freeTime: null },
      ],
      now,
      TZ,
    );
    expect(items.map((i) => `${i.subject} ${i.text}`)).toEqual(['KCS-A arrives', 'KCS-B arrives']);
  });
});

describe('Just finished', () => {
  it.each([
    [null, true],
    [ago(61), true],
    [ago(60), false],
    [ago(4), false],
  ])('last task %s → quiet %s', (last, quiet) => expect(crewQuiet(last, now)).toBe(quiet));

  it.each([
    [
      'quote.draft',
      'Q-1194 · Al Majid Trading · Air DXB → FRA',
      'waiting',
      'drafted Q-1194 · Al Majid Trading · Air DXB → FRA',
    ],
    ['document.check', 'KCS-10342 · 3 documents', 'waiting', 'checked KCS-10342 · 3 documents'],
    [
      'invoice.check',
      'Supplier invoice · INV-20931 · Gulf Line Haulage',
      'waiting',
      'checked supplier invoice · INV-20931 · Gulf Line Haulage',
    ],
    [
      'message.process',
      'Draft B/L MEDU8810342 for approval from MSC · 1 attachment',
      'done',
      'read draft B/L MEDU8810342 for approval from MSC · 1 attachment',
    ],
    ['rates.request', 'Nairobi door delivery', 'done', 'requested rates for Nairobi door delivery'],
    ['quote.draft', 'Q-1200 · Horizon Foods', 'failed', 'stopped on Q-1200 · Horizon Foods'],
    ['something.new', 'Al Noor Trading', 'done', 'finished Al Noor Trading'],
  ])('%s "%s" (%s) → %s', (kind, title, status, line) =>
    expect(finishedLine({ kind, title, status })).toBe(line),
  );
});
