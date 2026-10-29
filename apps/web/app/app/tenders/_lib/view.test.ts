import { describe, expect, it } from 'vitest';
import {
  fieldsOf,
  gapGroups,
  gapLine,
  inLaneView,
  inTenderView,
  laneViewCounts,
  mappingFromChoice,
  markupOf,
  parseLaneView,
  parseTenderView,
  placeOf,
  priceText,
  stepOf,
  tenderOutline,
  tenderSteps,
} from './view';

// The tender screens' words and the mapping read back from the review form.

describe('tender view', () => {
  it.each([
    ['parsing', false, 1],
    ['mapping_review', false, 1],
    ['pricing', false, 2],
    ['review', true, 3],
    ['completed', true, 4],
    ['failed', false, 1],
    ['failed', true, 3],
  ] as const)('%s (lanes: %s) is step %s', (status, lanes, step) => expect(stepOf(status, lanes)).toBe(step));

  it('reads the confirmed mapping: one price column has no band, several are banded by header', () => {
    const headers = ['From', 'To', 'Min', '+45 kg', 'Notes'];
    expect(
      mappingFromChoice(
        {
          name: 'Air',
          include: true,
          headerRow: 0,
          fields: { 0: 'origin', 1: 'destination', 2: 'price', 3: 'price', 4: '' },
          defaultMode: 'air',
        },
        headers,
      ),
    ).toEqual({
      sheet: 'Air',
      headerRow: 0,
      columns: { origin: 0, destination: 1 },
      prices: [
        { column: 2, band: 'Min' },
        { column: 3, band: '+45 kg' },
      ],
      defaultMode: 'air',
    });
    const one = mappingFromChoice(
      {
        name: 'Sea',
        include: true,
        headerRow: 2,
        fields: { 0: 'origin', 1: 'destination', 2: 'mode', 3: 'price', x: 'origin' },
        defaultMode: 'sea_fcl',
      },
      ['A', 'B', 'C', 'D'],
    );
    expect(one.prices).toEqual([{ column: 3, band: null }]);
    expect(one.defaultMode).toBeNull();
    expect(fieldsOf(one)).toEqual({ 0: 'origin', 1: 'destination', 2: 'mode', 3: 'price' });
  });

  it('prices, markups and gap words', () => {
    expect(priceText([{ band: null, sellMinor: 230_300 }], 'USD')).toBe('USD 2,303');
    expect(
      priceText(
        [
          { band: 'Min', sellMinor: 34_200 },
          { band: '+45', sellMinor: 1_106 },
        ],
        'AED',
      ),
    ).toBe('Min AED 342 · +45 AED 11.06');
    expect(priceText([], 'USD')).toBeNull();
    expect(markupOf(230_300, 202_000)).toBe(14);
    expect(markupOf(100, null)).toBeNull();
  });
});

describe('the tenders list', () => {
  it('open holds everything not sent yet, a stopped tender too', () => {
    expect(inTenderView('open', 'review')).toBe(true);
    expect(inTenderView('open', 'failed')).toBe(true);
    expect(inTenderView('open', 'completed')).toBe(false);
    expect(inTenderView('sent', 'completed')).toBe(true);
    expect(inTenderView('sent', 'pricing')).toBe(false);
    expect(inTenderView('all', 'completed')).toBe(true);
    expect(parseTenderView('sent')).toBe('sent');
    expect(parseTenderView('nonsense')).toBe('open');
    expect(parseTenderView(undefined)).toBe('open');
  });

  it('outlines the lanes: the mode, the port most lanes go into, the price unit', () => {
    expect(
      tenderOutline(
        [
          { mode: 'sea_fcl', destinationCode: 'AEJEA', lanes: 140 },
          { mode: 'sea_fcl', destinationCode: 'AEKHL', lanes: 8 },
          { mode: 'sea_fcl', destinationCode: null, lanes: 2 },
        ],
        'USD',
      ),
    ).toEqual({ modes: 'Sea FCL', into: 'into Jebel Ali', prices: 'USD per container' });
    // Several modes: no unit; no port has half the lanes: none named.
    expect(
      tenderOutline(
        [
          { mode: 'air', destinationCode: 'AEDXB', lanes: 4 },
          { mode: 'sea_lcl', destinationCode: 'AEJEA', lanes: 3 },
          { mode: null, destinationCode: 'AEKHL', lanes: 3 },
        ],
        'AED',
      ),
    ).toEqual({ modes: 'Air, Sea LCL', into: null, prices: 'AED' });
    // Before pricing there are no lanes yet.
    expect(tenderOutline([], null)).toEqual({ modes: null, into: null, prices: null });
  });
});

describe('a tender’s lanes', () => {
  it('names the place and keeps what the customer wrote when it differs', () => {
    expect(placeOf('AEJEA', 'JEA')).toEqual({ name: 'Jebel Ali', written: 'JEA' });
    expect(placeOf('AEJEA', ' jebel  ali ')).toEqual({ name: 'Jebel Ali', written: null });
    expect(placeOf(null, 'TBA')).toEqual({ name: '"TBA"', written: null });
    // A code outside the bundled table keeps the customer's words.
    expect(placeOf('ZZXXX', 'Somewhere')).toEqual({ name: 'Somewhere', written: null });
  });

  const lane = (over: Record<string, unknown> = {}) => ({
    source: 'rate_sheet',
    edited: false,
    notes: 'MSC · valid to 2 November 2026',
    sellPriceMinor: 110_000,
    costPriceMinor: 100_000,
    gapReason: null as string | null,
    ...over,
  });

  it('puts each lane in its views and counts them', () => {
    const lanes = [
      lane(),
      lane({ sellPriceMinor: 104_000, edited: true }),
      lane({ source: 'manual', costPriceMinor: null, edited: true }),
      lane({ source: 'gap', gapReason: 'no_rate', sellPriceMinor: null, costPriceMinor: null, notes: null }),
      lane({
        source: 'gap',
        gapReason: 'no_rate',
        sellPriceMinor: null,
        costPriceMinor: null,
        notes: 'Asked partners (RR-1041) · No rate for this lane',
      }),
    ];
    expect(laneViewCounts(lanes, 5)).toEqual({
      all: 5,
      priced: 3,
      gaps: 2,
      asked: 1,
      low_margin: 1,
      edited: 2,
    });
    // Exactly at the floor is not low; a zero cost has no markup.
    expect(inLaneView('low_margin', lane({ sellPriceMinor: 105_000 }), 5)).toBe(false);
    expect(inLaneView('low_margin', lane({ costPriceMinor: 0 }), 5)).toBe(false);
    expect(parseLaneView('gaps')).toBe('gaps');
    expect(parseLaneView('low')).toBe('all');
  });

  it('groups the gaps by reason, what partners can price first', () => {
    const groups = gapGroups([
      { id: 1, gapReason: 'location_unclear' },
      { id: 2, gapReason: 'no_rate' },
      { id: 3, gapReason: 'unsupported_equipment' },
      { id: 4, gapReason: 'no_rate' },
      { id: 5, gapReason: 'something_new' },
    ]);
    expect(groups.map((g) => [g.title, g.lanes.map((l) => l.id)])).toEqual([
      ['No rate on file', [2, 4]],
      ['Equipment we don’t price', [3]],
      ['Place unclear', [1]],
      ['Other', [5]],
    ]);
    expect(gapGroups([])).toEqual([]);
  });

  it('says why a lane is a gap, and once partners were asked', () => {
    expect(gapLine({ gapReason: 'no_rate', notes: 'No rate for this lane' })).toEqual({
      text: 'No rate for this lane',
      tone: 'warn',
      detail: null,
    });
    expect(
      gapLine({
        gapReason: 'expired_rate',
        notes: 'Rate expired · Rate expired 2026-10-01 · same lane as row 4',
      }),
    ).toEqual({ text: 'Rate expired', tone: 'warn', detail: 'Rate expired 2026-10-01 · same lane as row 4' });
    expect(gapLine({ gapReason: 'location_unclear', notes: null }).tone).toBe('crit');
    expect(
      gapLine({ gapReason: 'no_rate', notes: 'Asked partners (RR-1041) · No rate for this lane' }),
    ).toEqual({
      text: 'Asked partners (RR-1041)',
      tone: 'info',
      detail: null,
    });
  });
});

describe('the tender’s steps', () => {
  const base = { laneCount: 150, pricedCount: 138, gapCount: 12, hasLanes: true, submitting: false };
  const view = (steps: ReturnType<typeof tenderSteps>) => steps.map((s) => [s.state, s.meta]);

  it('in review: columns and pricing done, the gaps now', () => {
    expect(view(tenderSteps({ ...base, status: 'review' }))).toEqual([
      ['done', 'Suggested columns confirmed'],
      ['done', '138 of 150 from your rates'],
      ['now', '12 lanes need a person'],
      ['todo', 'Manager approves the cover email'],
    ]);
  });

  it('while reading, checking columns, pricing, submitting and once sent', () => {
    expect(tenderSteps({ ...base, status: 'parsing', hasLanes: false })[0]).toMatchObject({
      state: 'now',
      meta: 'Reading the file',
    });
    expect(tenderSteps({ ...base, status: 'mapping_review', laneCount: 1, hasLanes: false })[0]!.meta).toBe(
      '1 lane found: check the columns',
    );
    expect(
      tenderSteps({ ...base, status: 'pricing', pricedCount: 40, gapCount: 2, hasLanes: false })[1],
    ).toMatchObject({ state: 'now', meta: '42 of 150 done' });
    const ready = tenderSteps({ ...base, status: 'review', gapCount: 0, pricedCount: 150, submitting: true });
    expect(ready[2]!.meta).toBe('Every lane priced');
    expect(ready[3]!.meta).toBe('The cover email waits for approval');
    expect(view(tenderSteps({ ...base, status: 'completed', gapCount: 1 }))).toEqual([
      ['done', 'Suggested columns confirmed'],
      ['done', '138 of 150 from your rates'],
      ['done', '1 lane sent unpriced'],
      ['done', 'Sent with the cover email'],
    ]);
  });
});
