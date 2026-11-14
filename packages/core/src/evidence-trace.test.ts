import { describe, expect, it } from 'vitest';
import { draftSegments, quoteTraces, tracedCount, type QuoteTraceInput } from './evidence-trace';

const q1194: QuoteTraceInput = {
  currency: 'AED',
  request: {
    fromName: 'Hassan Al Majid',
    bodyText:
      'Hi, pls quote air freight DXB to Frankfurt, 3 pallets 120x80x100 cm, total 420 kg, spare parts, ready Thursday. Thanks',
  },
  evidence: {
    grossWeight: { value: 420, quote: 'total 420 kg' },
    readyDate: { value: '2026-10-29', quote: 'ready Thursday' },
    commodity: { value: 'spare parts', quote: 'not in the email' },
  },
  chargeable: { kg: 480, working: '3 × 120×80×100 cm ÷ 6,000' },
  options: [
    {
      id: 'A',
      label: 'Option A · direct, 1 day',
      routing: 'direct',
      transitDays: 1,
      totalMinor: 669_200,
      markupPercent: 14,
      rateRefs: ['r1'],
      lines: [],
    },
    {
      id: 'B',
      label: 'Option B · via Doha, 2 days',
      routing: 'via Doha',
      transitDays: 2,
      totalMinor: 581_600,
      markupPercent: 14,
      rateRefs: ['r2'],
      lines: [],
    },
  ],
  rates: [
    {
      id: 'r1',
      lane: 'DXB → FRA · direct',
      price: 'AED 9.20 / kg',
      validTo: '2026-10-31',
      sheet: 'Air rate sheet Oct v3',
    },
    {
      id: 'r2',
      lane: 'DXB → FRA · via DOH',
      price: 'AED 7.60 / kg',
      validTo: '2026-10-31',
      sheet: 'Air rate sheet Oct v3',
    },
  ],
  validUntil: '2026-10-31',
  margin: { label: 'Standard margin · Al Majid floor 10%', floorPercent: 10 },
  localCharges: [{ code: 'DOC', name: 'Origin handling and documents', amount: 'AED 350' }],
  customer: {
    name: 'Al Majid Trading',
    quotesThisYear: 31,
    won: 12,
    wonPercent: 39,
    usuallyPicks: 'cheapest',
  },
};

const draft = [
  'Dear Mr. Hassan,',
  'Thank you for your enquiry. For 3 pallets, 420 kg (480 kg chargeable), Dubai to Frankfurt:',
  'Option A, direct, 1 day: AED 6,692 all-in',
  'Option B, via Doha, 2 days: AED 5,816 all-in',
  'Rates are valid until 31 October, subject to space.',
  'Please confirm and we will book for Thursday.',
].join('\n');

describe('quote traces (Approvals §8, Replay §2)', () => {
  it.each([
    ['3 × 120×80×100 cm ÷ 6,000', 'Chargeable weight computed from the dimensions'],
    [
      '2 × 50×40×30 cm ÷ 6,000 = 20 kg; actual 420 kg is higher',
      'Chargeable weight: the actual weight, heavier than the volume weight',
    ],
    ['20,000 kg actual', 'Chargeable weight: the actual weight (no dimensions given)'],
  ])('says where the chargeable weight came from (B282): %s', (working, note) => {
    const { items } = quoteTraces({ ...q1194, chargeable: { kg: 480, working } });
    expect(items.find((i) => i.id === 'chargeable')?.note).toBe(note);
  });

  it('builds the sources from stored evidence only; a phrase not in the email is dropped', () => {
    const { sources } = quoteTraces(q1194);
    expect(sources.map((s) => s.id)).toEqual(['email', 'calc', 'rates', 'margin', 'charges', 'customer']);
    expect(sources[0]!.rows.map((r) => r.phrase)).toEqual(['total 420 kg', 'ready Thursday']);
  });

  it('marks the draft’s numbers; 3 pallets and 120x80x100 are not traced here, so the count says so', () => {
    const { items } = quoteTraces(q1194);
    const seg = draftSegments(draft, items);
    expect(seg.filter((s) => s.traceId).map((s) => s.text)).toEqual([
      '420 kg',
      '480 kg',
      '1 day',
      'AED 6,692',
      '2 days',
      'AED 5,816',
      '31 October',
      'Thursday',
    ]);
    expect(seg.map((s) => s.text).join('')).toBe(draft);
    expect(tracedCount(seg)).toEqual({ traced: 7, total: 8 });
  });

  it('never marks inside a longer number, and an edited draft just loses its marks', () => {
    const seg = draftSegments('It weighs 1420 kg in total, 420 kg net', [
      { id: 'g', text: '420 kg', sourceId: 'email', rowId: 'x', note: '' },
    ]);
    expect(seg.filter((s) => s.traceId).map((s) => s.text)).toEqual(['420 kg']);
    expect(seg.find((s) => s.traceId)!.text).toBe('420 kg');
    expect(draftSegments('No numbers left', quoteTraces(q1194).items)).toEqual([{ text: 'No numbers left' }]);
    expect(tracedCount([{ text: 'No numbers left' }])).toEqual({ traced: 0, total: 0 });
  });

  it('reads the seeded shape too (string values: "420 kg", "Thu 29 Oct")', () => {
    const { items } = quoteTraces({
      ...q1194,
      evidence: {
        grossWeight: { value: '420 kg', quote: '420 kg' },
        readyDate: { value: 'Thu 29 Oct', quote: 'Thursday' },
      },
    });
    expect(items.filter((i) => i.sourceId === 'email').map((i) => i.text)).toEqual(['420 kg', 'Thursday']);
  });

  it('without evidence (an older draft) there are no sources and no marks', () => {
    const bare = quoteTraces({
      ...q1194,
      request: null,
      evidence: {},
      chargeable: null,
      rates: [],
      margin: null,
      localCharges: [],
      customer: null,
    });
    expect(bare).toEqual({ sources: [], items: [] });
  });
});

describe('draft marks at the edges of the text', () => {
  it('a number at the very start and the very end is marked; nothing left over makes no tail', () => {
    const items = [
      { id: 'a', text: '420 kg', sourceId: 's', rowId: 'r', note: '' },
      { id: 'b', text: 'AED 5,816', sourceId: 's', rowId: 'r', note: '' },
    ];
    expect(draftSegments('420 kg for AED 5,816', items)).toEqual([
      { text: '420 kg', traceId: 'a' },
      { text: ' for ' },
      { text: 'AED 5,816', traceId: 'b' },
    ]);
    // Found only inside a longer number: never marked.
    expect(draftSegments('1420 kg', [items[0]!])).toEqual([{ text: '1420 kg' }]);
  });
});
