import { describe, expect, it } from 'vitest';
import {
  customerAskedFrom,
  amountText,
  revisionNote,
  cardState,
  laneText,
  lostSummary,
  modeWord,
  pipelineColumn,
  pipelinePeriod,
  quoteHandledBy,
  routeText,
  weightText,
  winRate,
  winRateBySpeed,
  type PipelineQuote,
} from './pipeline';

const TZ = 'Asia/Dubai';
const now = new Date('2026-10-27T05:46:00Z'); // 09:46 in Dubai
const base: PipelineQuote = {
  status: 'sent',
  sentAt: null,
  outcomeAt: null,
  outcomeReason: null,
  followupCount: 0,
  handedToPersonReason: null,
  followupDrafted: false,
  customerReply: null,
  partnerRates: null,
};
const q = (over: Partial<PipelineQuote>): PipelineQuote => ({ ...base, ...over });

describe('pipeline columns (02 §2.9)', () => {
  it.each([
    ['extracting', 'drafted'],
    ['pricing', 'drafted'],
    ['needs_rates', 'drafted'],
    ['draft', 'drafted'],
    ['pending_approval', 'drafted'],
    ['sent', 'sent'],
    ['won', 'won'],
    ['lost', 'lost'],
    ['expired', null],
    ['cancelled', null],
  ] as const)('%s → %s', (status, column) => {
    expect(pipelineColumn(q({ status }))).toBe(column);
  });

  it('a sent quote moves to Followed up after a follow-up, a drafted one, or a customer reply', () => {
    expect(pipelineColumn(q({ followupCount: 1 }))).toBe('followed_up');
    expect(pipelineColumn(q({ followupDrafted: true }))).toBe('followed_up');
    expect(pipelineColumn(q({ customerReply: { at: now, summary: null } }))).toBe('followed_up');
    // A drafted follow-up on a won quote does not move it back.
    expect(pipelineColumn(q({ status: 'won', followupDrafted: true }))).toBe('won');
  });
});

describe('who a quote is with', () => {
  it.each([
    [{ status: 'needs_rates' }, 'procurement_officer'],
    [{ status: 'pending_approval', partnerRates: { replied: 3, asked: 4 } }, 'procurement_officer'],
    [{ status: 'pending_approval', partnerRates: { replied: 4, asked: 4 } }, 'pricing_officer'],
    [{ status: 'draft' }, 'pricing_officer'],
    [{ status: 'sent' }, 'pricing_officer'],
    [{ status: 'sent', followupDrafted: true }, 'sales_coordinator'],
    [{ status: 'won' }, 'sales_coordinator'],
    [{ status: 'lost' }, 'sales_coordinator'],
    [{ status: 'expired' }, 'sales_coordinator'],
  ] as const)('%o → %s', (over, role) => {
    expect(quoteHandledBy(q(over))).toBe(role);
  });
});

describe('card states', () => {
  const at = (iso: string) => new Date(iso);
  it.each<[string, Partial<PipelineQuote>, { label: string; tone: string; detail: string | null }]>([
    [
      'waiting for approval',
      { status: 'pending_approval' },
      { label: 'Waiting for approval', tone: 'accent', detail: null },
    ],
    [
      'partner rates partly in',
      { status: 'pending_approval', partnerRates: { replied: 3, asked: 4 } },
      { label: 'Waiting for partner rates', tone: 'muted', detail: '3 of 4 rates in' },
    ],
    [
      'all partner rates in, waiting for approval',
      { status: 'pending_approval', partnerRates: { replied: 4, asked: 4 } },
      { label: 'Waiting for approval', tone: 'accent', detail: '4 of 4 rates in' },
    ],
    [
      'rate requests not answered yet',
      { status: 'needs_rates', partnerRates: { replied: 0, asked: 4 } },
      { label: 'Waiting for partner rates', tone: 'muted', detail: '0 of 4 rates in' },
    ],
    [
      'rates not requested yet',
      { status: 'needs_rates' },
      { label: 'Waiting for partner rates', tone: 'muted', detail: null },
    ],
    [
      'handed to a person',
      { status: 'draft', handedToPersonReason: 'Hazardous cargo' },
      { label: 'With a person', tone: 'warn', detail: 'Hazardous cargo' },
    ],
    ['a draft', { status: 'draft' }, { label: 'Draft ready', tone: 'muted', detail: null }],
    [
      'partners asked because the lane’s rates expire (the reason is not a hand-over)',
      { status: 'needs_rates', handedToPersonReason: 'Rates for this lane expire Sat 31 Oct' },
      { label: 'Waiting for partner rates', tone: 'muted', detail: null },
    ],
    [
      'details missing, the question waiting for approval',
      { status: 'draft', customerAsked: 'drafted' },
      { label: 'Question for the customer', tone: 'accent', detail: 'Waiting for approval' },
    ],
    [
      'details missing, the question sent',
      { status: 'draft', customerAsked: 'sent' },
      { label: 'Waiting for the customer’s details', tone: 'muted', detail: null },
    ],
    ['being read', { status: 'extracting' }, { label: 'Being drafted', tone: 'muted', detail: null }],
    [
      'sent minutes ago',
      { sentAt: at('2026-10-27T05:30:00Z') },
      { label: 'Sent 16 min ago', tone: 'muted', detail: null },
    ],
    [
      'sent 2 h ago',
      { sentAt: at('2026-10-27T03:46:00Z') },
      { label: 'Sent 2 h ago', tone: 'muted', detail: null },
    ],
    [
      'sent yesterday',
      { sentAt: at('2026-10-26T12:00:00Z') },
      { label: 'Sent yesterday', tone: 'muted', detail: null },
    ],
    [
      'sent 3 days ago',
      { sentAt: at('2026-10-24T06:00:00Z') },
      { label: 'Sent 3 days ago', tone: 'muted', detail: null },
    ],
    [
      'follow-up drafted',
      { sentAt: at('2026-10-25T05:10:00Z'), followupDrafted: true },
      { label: 'Follow-up drafted', tone: 'accent', detail: 'No reply in 2 days' },
    ],
    [
      'customer asked for changes',
      {
        sentAt: at('2026-10-23T08:00:00Z'),
        customerReply: { at: now, summary: 'Customer asked for 2nd option' },
      },
      { label: 'Customer asked for 2nd option', tone: 'muted', detail: null },
    ],
    [
      'customer replied, no summary',
      { sentAt: at('2026-10-23T08:00:00Z'), customerReply: { at: now, summary: null } },
      { label: 'Customer replied', tone: 'muted', detail: null },
    ],
    [
      'followed up',
      { sentAt: at('2026-10-22T08:00:00Z'), followupCount: 1 },
      { label: 'Followed up', tone: 'muted', detail: 'No reply in 5 days' },
    ],
    [
      'booked today',
      { status: 'won', outcomeAt: at('2026-10-27T04:05:00Z') },
      { label: 'Booked today', tone: 'ok', detail: null },
    ],
    [
      'won earlier',
      { status: 'won', outcomeAt: at('2026-10-20T08:00:00Z') },
      { label: 'Won 20 Oct', tone: 'ok', detail: null },
    ],
    [
      'lost on price',
      { status: 'lost', outcomeAt: at('2026-10-20T08:00:00Z'), outcomeReason: 'price' },
      { label: 'Lost on price', tone: 'muted', detail: null },
    ],
    [
      'lost, no reason',
      { status: 'lost', outcomeAt: at('2026-10-20T08:00:00Z') },
      { label: 'Lost', tone: 'muted', detail: null },
    ],
  ])('%s', (_name, over, expected) => {
    expect(cardState(q(over), now, TZ)).toEqual(expected);
  });
});

describe('lane, weight and amount text', () => {
  it('the desktop route by names, and the mode word', () => {
    const lane = {
      mode: 'air' as const,
      originCode: 'AEDXB',
      originName: 'Dubai',
      destinationCode: 'DEFRA',
      destinationName: 'Frankfurt',
      cargo: {},
    };
    expect(routeText(lane)).toBe('Dubai → Frankfurt');
    expect(routeText({ ...lane, destinationName: null, cargo: { doorDelivery: true } })).toBe(
      'Dubai → DEFRA door',
    );
    expect(routeText({ ...lane, originCode: null, originName: null })).toBe('Route to confirm');
    expect(modeWord(lane)).toBe('Air');
    expect(modeWord({ mode: 'sea_lcl', cargo: {} })).toBe('LCL');
    expect(modeWord({ mode: 'sea_fcl', cargo: { packageType: 'breakbulk' } })).toBe('Breakbulk');
    expect(modeWord({ mode: null, cargo: {} })).toBeNull();
  });

  const lane = {
    mode: 'air' as const,
    originCode: 'AEDXB',
    originName: 'Dubai',
    destinationCode: 'DEFRA',
    destinationName: 'Frankfurt',
    cargo: {},
  };
  it.each([
    ['home airport by code, a long foreign name by code', lane, 'Air · DXB → FRA'],
    [
      'a short foreign name in full',
      {
        ...lane,
        originCode: 'CNSZX',
        originName: 'Shenzhen',
        destinationCode: 'AEDXB',
        destinationName: 'Dubai',
      },
      'Air · Shenzhen → DXB',
    ],
    [
      'sea by place names',
      {
        ...lane,
        mode: 'sea_fcl',
        originCode: 'AEJEA',
        originName: 'Jebel Ali',
        destinationCode: 'SADMM',
        destinationName: 'Dammam',
      },
      'Sea · Jebel Ali → Dammam',
    ],
    [
      'door delivery',
      {
        ...lane,
        mode: 'sea_fcl',
        originName: 'Jebel Ali',
        destinationName: 'Nairobi',
        cargo: { doorDelivery: true },
      },
      'Sea · Jebel Ali → Nairobi door',
    ],
    [
      'breakbulk',
      {
        ...lane,
        mode: 'sea_fcl',
        originName: 'Jebel Ali',
        destinationName: 'Dammam',
        cargo: { packageType: 'breakbulk' },
      },
      'Breakbulk · Jebel Ali → Dammam',
    ],
    [
      'LCL',
      { ...lane, mode: 'sea_lcl', originName: 'Jebel Ali', destinationName: 'Mombasa' },
      'LCL · Jebel Ali → Mombasa',
    ],
    [
      'road',
      { ...lane, mode: 'road', originName: 'Jebel Ali', destinationName: 'Riyadh' },
      'Road · Jebel Ali → Riyadh',
    ],
    [
      'no route yet',
      {
        ...lane,
        mode: null,
        originCode: null,
        originName: null,
        destinationCode: null,
        destinationName: null,
      },
      'Route to confirm',
    ],
    [
      'codes only',
      { ...lane, mode: 'road', originName: null, destinationName: null },
      'Road · AEDXB → DEFRA',
    ],
  ] as const)('%s', (_name, input, text) => {
    expect(laneText(input, 'AE')).toBe(text);
  });

  it.each([
    [480, '480 kg'],
    [1200, '1.2 t'],
    [1150, '1.2 t'],
    [1149, '1.1 t'],
    [18_400, '18.4 t'],
    [999.6, '1,000 kg'],
    [null, null],
    [0, null],
  ])('%s kg → %s', (kg, text) => {
    expect(weightText(kg)).toBe(text);
  });

  it('the amount of the recommended, then the selected, option', () => {
    const options = [
      { totalMinor: 669_200, currency: 'AED' },
      { totalMinor: 581_600, currency: 'AED', recommended: true },
    ];
    expect(amountText(options, null)).toBe('AED 5,816');
    expect(amountText(options, 0)).toBe('AED 6,692');
    expect(amountText([{ totalMinor: 496_000, currency: 'USD' }], null)).toBe('USD 4,960');
    expect(amountText([], null)).toBeNull();
    expect(amountText([{ label: 'no total' }], null)).toBeNull();
  });
});

describe('a quote revised as another', () => {
  const parent = [{ totalMinor: 1_019_100, currency: 'AED', recommended: true }];
  const child = [{ totalMinor: 1_074_188, currency: 'AED', recommended: true }];

  it.each([
    ['pending_approval', 'waiting for approval'],
    ['draft', 'being prepared'],
    ['pricing', 'being prepared'],
    ['sent', 'sent'],
    ['won', 'won'],
    ['lost', 'lost'],
    ['expired', 'expired'],
    ['cancelled', 'cancelled'],
  ] as const)('%s reads "%s"', (status, words) => {
    expect(
      revisionNote(
        { options: parent, selectedOptionIndex: null },
        { options: child, selectedOptionIndex: null, status },
      ).state,
    ).toBe(words);
  });

  it('the new price and what it adds, in the same currency', () => {
    expect(
      revisionNote(
        { options: parent, selectedOptionIndex: null },
        { options: child, selectedOptionIndex: null, status: 'pending_approval' },
      ),
    ).toMatchObject({ price: 'AED 10,741.88', change: 'AED 550.88 more' });
  });

  it('a lower price says less; the same price says nothing', () => {
    const lower = [{ totalMinor: 1_000_000, currency: 'AED' }];
    expect(
      revisionNote(
        { options: parent, selectedOptionIndex: null },
        { options: lower, selectedOptionIndex: null, status: 'sent' },
      ).change,
    ).toBe('AED 191 less');
    expect(
      revisionNote(
        { options: parent, selectedOptionIndex: null },
        { options: parent, selectedOptionIndex: null, status: 'sent' },
      ).change,
    ).toBeNull();
  });

  it('no change when the currencies differ or a price is missing', () => {
    const usd = [{ totalMinor: 300_000, currency: 'USD' }];
    expect(
      revisionNote(
        { options: parent, selectedOptionIndex: null },
        { options: usd, selectedOptionIndex: null, status: 'sent' },
      ),
    ).toMatchObject({ price: 'USD 3,000', change: null });
    expect(
      revisionNote(
        { options: [], selectedOptionIndex: null },
        { options: [], selectedOptionIndex: null, status: 'pricing' },
      ),
    ).toMatchObject({ price: null, change: null });
  });
});

describe('win rates and lost reasons', () => {
  const decided = (status: 'won' | 'lost' | 'expired', seconds: number | null, n: number) =>
    Array.from({ length: n }, () => ({ status, firstReplySeconds: seconds }));

  it('win rate is won over won, lost and expired', () => {
    expect(
      winRate([...decided('won', 600, 104), ...decided('lost', 600, 41), ...decided('expired', 600, 240)]),
    ).toBe(27);
    expect(winRate([])).toBeNull();
  });

  it('by reply speed: three bands, a band under 5 quotes has not enough data', () => {
    const rows = [
      ...decided('won', 600, 34),
      ...decided('lost', 900, 66),
      ...decided('won', 1800, 11),
      ...decided('expired', 7199, 39),
      ...decided('won', 7200, 1),
      ...decided('lost', 9000, 2),
      ...decided('won', null, 5),
    ];
    expect(winRateBySpeed(rows)).toEqual([
      { key: 'under_30', label: 'Under 30 min', decided: 100, won: 34, percent: 34 },
      { key: '30_120', label: '30 min – 2 h', decided: 50, won: 11, percent: 22 },
      { key: 'over_120', label: 'Over 2 h', decided: 3, won: 1, percent: null },
    ]);
  });

  it('lost reasons: the top two, by count', () => {
    const lost = [
      ...Array.from({ length: 24 }, () => 'price'),
      ...Array.from({ length: 9 }, () => 'transit_time'),
      ...Array.from({ length: 8 }, () => 'other'),
      null,
    ];
    expect(lostSummary(lost)).toBe('Top reason: price (24), then transit time (9)');
    expect(lostSummary(['service', 'service'])).toBe('Top reason: service (2)');
    expect(lostSummary([null])).toBeNull();
    expect(lostSummary([])).toBeNull();
  });
});

describe('the period control', () => {
  it('October so far against the whole of September', () => {
    const p = pipelinePeriod('month', now, TZ);
    expect(p.label).toBe('October');
    expect(p.previousLabel).toBe('September');
    expect(p.current.start.toISOString()).toBe('2026-09-30T20:00:00.000Z');
    expect(p.current.end).toEqual(now);
    expect(p.previous.start.toISOString()).toBe('2026-08-31T20:00:00.000Z');
    expect(p.previous.end.toISOString()).toBe('2026-09-30T20:00:00.000Z');
  });

  it('this week so far against the whole of last week', () => {
    const p = pipelinePeriod('week', now, TZ);
    expect(p.label).toBe('This week');
    expect(p.previousLabel).toBe('last week');
    expect(p.current.start.toISOString()).toBe('2026-10-25T20:00:00.000Z');
    expect(p.previous.start.toISOString()).toBe('2026-10-18T20:00:00.000Z');
    expect(p.previous.end.toISOString()).toBe('2026-10-25T20:00:00.000Z');
  });

  it('January compares with December of the year before', () => {
    const p = pipelinePeriod('month', new Date('2027-01-10T08:00:00Z'), TZ);
    expect(p.previousLabel).toBe('December');
    expect(p.previous.start.toISOString()).toBe('2026-11-30T20:00:00.000Z');
  });
});

describe('edge cases', () => {
  it('cards without the dates they usually have, expired and cancelled, unknown reasons', () => {
    expect(cardState(q({ status: 'expired' }), now, TZ).label).toBe('Expired');
    expect(cardState(q({ status: 'cancelled' }), now, TZ).label).toBe('Cancelled');
    expect(cardState(q({ status: 'won' }), now, TZ).label).toBe('Won');
    expect(cardState(q({}), now, TZ).label).toBe('Sent');
    expect(cardState(q({ sentAt: new Date(now.getTime() - 20_000) }), now, TZ).label).toBe('Sent just now');
    expect(cardState(q({ followupCount: 1 }), now, TZ)).toEqual({
      label: 'Followed up',
      tone: 'muted',
      detail: null,
    });
    expect(
      cardState(q({ sentAt: new Date('2026-10-26T05:00:00Z'), followupDrafted: true }), now, TZ).detail,
    ).toBe('No reply in 1 day');
    expect(cardState(q({ status: 'lost', outcomeReason: 'customs_delay' }), now, TZ).label).toBe(
      'Lost on customs delay',
    );
    expect(lostSummary(['customs_delay', 'service'])).toBe('Top reason: customs delay (1), then service (1)');
    expect(cardState(q({ status: 'pricing' }), now, TZ).label).toBe('Being drafted');
  });

  it('an option index past the options falls back to the recommended one', () => {
    expect(amountText([{ totalMinor: 100_000, currency: 'AED', recommended: true }], 3)).toBe('AED 1,000');
  });

  it('a long foreign name with a code that is not a UN/LOCODE stays a name', () => {
    expect(
      laneText(
        {
          mode: 'air',
          originCode: 'DXB',
          originName: 'Dubai International',
          destinationCode: null,
          destinationName: 'Johannesburg',
          cargo: {},
        },
        'AE',
      ),
    ).toBe('Air · Dubai International → Johannesburg');
  });
});

describe('customerAskedFrom (02 §3.6 step 3)', () => {
  it.each([
    [[], null],
    [[{ kind: 'send_email', status: 'pending' }], 'drafted'],
    [[{ kind: 'send_whatsapp', status: 'executed' }], 'sent'],
    [[{ kind: 'send_email', status: 'copied' }], 'sent'],
    [[{ kind: 'send_email', status: 'rejected' }], null],
    [[{ kind: 'send_quote', status: 'pending' }], null],
    [
      [
        { kind: 'send_email', status: 'executed' },
        { kind: 'send_email', status: 'pending' },
      ],
      'drafted',
    ],
  ] as const)('%j → %s', (decisions, state) => expect(customerAskedFrom(decisions)).toBe(state));
});
