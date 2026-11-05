import { describe, expect, it } from 'vitest';
import {
  checkAdvisory,
  checkQuestionDraft,
  checkQuoteExtraction,
  checkQuoteReply,
  checkRateReply,
  checkRateRequest,
  mismatchedTotal,
} from './quote-checks';
import type { QuoteRequestExtraction, RateReplyParse } from './schemas/quotes';

const now = new Date('2026-10-27T05:46:00Z');
const f = <T>(value: T | null, quote: string | null, confidence = 0.95) => ({
  value,
  confidence,
  source: { quote, page: null },
});
const nothing = <T>() => f<T>(null, null, 0);

const body =
  'Hi, pls quote air freight DXB to Frankfurt, 3 pallets 120x80x100 cm, total 420 kg, spare parts, ready Thursday. Thanks';
const input = {
  channel: 'email' as const,
  from: { address: 'hassan@almajidtrading.ae', name: 'Hassan Al Majid' },
  subject: 'Air freight DXB to Frankfurt',
  bodyText: body,
  attachmentsText: null,
  messageDate: '2026-10-27 (Tuesday)',
  customer: null,
};
const extraction = (over: Partial<QuoteRequestExtraction> = {}): QuoteRequestExtraction => ({
  isQuoteRequest: true,
  mode: f('air' as const, 'air freight'),
  origin: f('DXB', 'DXB to Frankfurt'),
  destination: f('Frankfurt', 'DXB to Frankfurt'),
  serviceScope: f('port_to_port' as const, null, 0.5),
  incoterm: nothing(),
  pieces: f(3, '3 pallets'),
  packageType: f('pallets', '3 pallets'),
  dimensions: [
    {
      l: f(120, '120x80x100 cm'),
      w: f(80, '120x80x100 cm'),
      h: f(100, '120x80x100 cm'),
      unit: f('cm' as const, '120x80x100 cm'),
      qty: f(3, '3 pallets'),
    },
  ],
  grossWeight: f(420, 'total 420 kg'),
  grossWeightUnit: f('kg' as const, '420 kg'),
  grossWeightIsPerPiece: false,
  volumeCbm: nothing(),
  containers: [],
  commodity: f('spare parts', 'spare parts'),
  isHazardous: f('no' as const, 'spare parts', 0.9),
  unNumber: nothing(),
  temperatureControlled: f('no' as const, null, 0.8),
  readyDate: f('2026-10-29', 'Thursday'),
  missingInfo: [],
  language: 'en',
  notes: null,
  ...over,
});

describe('quote request extraction post-check (06 §8)', () => {
  it('keeps grounded values; the confidence is the weakest critical field', () => {
    const r = checkQuoteExtraction(extraction(), input, now);
    expect(r.confidence).toBe(0.95);
    expect(r.data.grossWeight.value).toBe(420);
  });

  it('a weight not in its evidence, or evidence not in the message, loses confidence', () => {
    const r = checkQuoteExtraction(extraction({ grossWeight: f(480, 'total 420 kg') }), input, now);
    expect(r.data.grossWeight.confidence).toBeLessThan(0.7);
    expect(r.confidence).toBeLessThan(0.7);
    const made = checkQuoteExtraction(extraction({ origin: f('Dubai', 'from Dubai') }), input, now);
    expect(made.data.origin.confidence).toBeLessThan(0.5);
  });

  it('a ready date is a resolved date or "asap" with the words as evidence', () => {
    expect(checkQuoteExtraction(extraction(), input, now).data.readyDate.confidence).toBe(0.95);
    expect(
      checkQuoteExtraction(extraction({ readyDate: f('Thursday', 'Thursday') }), input, now).data.readyDate
        .confidence,
    ).toBe(0);
    expect(
      checkQuoteExtraction(extraction({ readyDate: f('2026-10-29', 'on Friday') }), input, now).data.readyDate
        .confidence,
    ).toBeCloseTo(0.475);
  });

  it('a unit not written is not assumed; UN numbers are normalised', () => {
    const noUnit = { ...input, bodyText: 'Air DXB to Tbilisi, 4 cartons 55x45x40, 60 kg' };
    const r = checkQuoteExtraction(
      extraction({
        dimensions: [
          {
            l: f(55, '55x45x40'),
            w: f(45, '55x45x40'),
            h: f(40, '55x45x40'),
            unit: f('cm' as const, '55x45x40'),
            qty: f(4, '4 cartons'),
          },
        ],
        unNumber: f('1266', 'UN1266'),
      }),
      noUnit,
      now,
    );
    expect(r.data.dimensions[0]!.unit.value).toBeNull();
    expect(r.data.unNumber.value).toBe('UN1266');
    expect(checkQuoteExtraction(extraction(), input, now).data.dimensions[0]!.unit.value).toBe('cm');
  });

  it('not a quote request: no pricing confidence needed', () => {
    expect(checkQuoteExtraction(extraction({ isQuoteRequest: false }), input, now).confidence).toBe(0.9);
  });
});

const replyInput = {
  language: 'en' as const,
  channel: 'email' as const,
  customer: { name: 'Al Majid Trading', contactName: 'Mr. Hassan' },
  request: 'Air freight DXB → Frankfurt, 480 kg chargeable, ready Thu 29 Oct',
  options: [
    {
      label: 'Option B · via Doha, 2 days',
      routing: 'via Doha',
      transitDays: '2 days',
      sellTotal: 'AED 5,816',
      keyInclusions: [],
      keyExclusions: [],
    },
  ],
  validUntil: 'Sat 31 Oct',
  assumptions: [],
  missingInfo: [],
  styleRules: [],
  tone: 'formal' as const,
  originalSubject: 'Air freight DXB to Frankfurt',
  originalMessageExcerpt: body,
  signature: 'Faisal',
};

describe('drafts: the number guard and the rules', () => {
  const draft = (b: string, labels = ['Option B · via Doha, 2 days']) => ({
    subject: 'Re: Air freight DXB to Frankfurt',
    body: b,
    language: 'en' as const,
    usedOptionLabels: labels,
    notes: null,
  });

  it('a reply with the given numbers passes; an invented price, an unknown option or the margin fails', () => {
    expect(
      checkQuoteReply(
        draft('Dear Mr. Hassan, via Doha in 2 days: AED 5,816 all-in, valid until 31 Oct.'),
        replyInput,
      ),
    ).toEqual({ ok: true });
    expect(checkQuoteReply(draft('Via Doha: AED 5,900.'), replyInput)).toMatchObject({ ok: false });
    expect(checkQuoteReply(draft('AED 5,816', ['Option Z']), replyInput)).toMatchObject({ ok: false });
    expect(checkQuoteReply(draft('AED 5,816 with our usual margin'), replyInput)).toMatchObject({
      ok: false,
    });
    expect(checkQuoteReply(draft('x'.repeat(1001)), { ...replyInput, channel: 'whatsapp' })).toMatchObject({
      ok: false,
    });
  });

  it('a question may not invent a number', () => {
    const q = {
      language: 'en' as const,
      customer: { name: 'Bluewave', contactName: null },
      missingInfo: [{ field: 'dimensions', why: 'volume' }],
      requestSummary: 'Air Dubai → Mumbai, 350 kg',
      originalSubject: null,
      originalMessageExcerpt: 'Can you quote 350 kg?',
      signature: 'Faisal',
      channel: 'email' as const,
    };
    expect(
      checkQuestionDraft(
        { subject: 'Your quote request', body: 'For the 350 kg, what are the dimensions?', notes: null },
        q,
      ),
    ).toEqual({ ok: true });
    expect(checkQuestionDraft({ subject: null, body: 'Is it 2 pallets?', notes: null }, q)).toMatchObject({
      ok: false,
    });
  });

  it('a rate request carries its reference in the subject', () => {
    const r = {
      partner: { name: 'Savanna', contactName: null, language: 'en' as const, type: 'agent' },
      lane: { origin: 'Mombasa', destination: 'Nairobi', scope: 'port to door', mode: 'sea FCL' },
      facts: [{ label: 'DG', value: 'Class 3, UN1263, packing group II' }],
      ask: ['Base freight', 'Free days'],
      styleSample: 'Dear team, kindly quote 3 x 40HC, ref 7781.',
      cargo: '1 × 40HC, 18,000 kg',
      service: 'delivery',
      deadline: '14:00 Dubai time today',
      requestRef: '[RR-1042]',
      signature: 'Reema',
    };
    // A UN number from the facts is grounded; a number copied from the style sample is not.
    expect(
      checkRateRequest(
        { subject: '[RR-1042] x', body: 'UN1263, class 3. Reply by 14:00 Dubai time today.', notes: null },
        r,
      ),
    ).toEqual({ ok: true });
    expect(
      checkRateRequest({ subject: '[RR-1042] x', body: 'Like ref 7781.', notes: null }, r),
    ).toMatchObject({
      ok: false,
    });
    expect(
      checkRateRequest(
        {
          subject: '[RR-1042] Rate request: Mombasa to Nairobi',
          body: 'Please reply by 14:00 Dubai time today.',
          notes: null,
        },
        r,
      ),
    ).toEqual({ ok: true });
    expect(checkRateRequest({ subject: 'Rate request', body: 'x', notes: null }, r)).toMatchObject({
      ok: false,
    });
    expect(
      checkRateRequest({ subject: '[RR-1042] x', body: 'Reply by 16:00.', notes: null }, r),
    ).toMatchObject({ ok: false });
  });
});

describe('rate reply post-check', () => {
  const replyIn = {
    originalRequest: { ref: '[RR-1042]', lane: 'Mombasa → Nairobi', cargo: '1 × 40HC' },
    reply: {
      from: 'a@b.ke',
      subject: 'RE: [RR-1042]',
      bodyText: 'Clearance USD 450, trucking USD 2,100. Transit 4 days.',
    },
    channel: 'email' as const,
    attachmentsText: null,
    hasImage: false,
  };
  const parse = (over: Partial<RateReplyParse> = {}): RateReplyParse => ({
    quoted: true,
    declinedReason: null,
    questions: [],
    lines: [
      {
        kind: 'origin_charge' as const,
        description: f('Clearance', 'Clearance'),
        amount: f(450, 'USD 450'),
        currency: f('USD', 'USD 450'),
        basis: f('per_shipment' as const, null, 0.5),
      },
      {
        kind: 'surcharge' as const,
        description: f('Insurance', 'Insurance'),
        amount: f(99, 'USD 99'),
        currency: f('USD', 'USD 99'),
        basis: f('per_shipment' as const, null, 0.5),
      },
    ],
    total: nothing(),
    currency: f('USD', 'USD 450'),
    localChargesIncluded: nothing(),
    validUntil: nothing(),
    transitDays: f(4, 'Transit 4 days'),
    transshipmentPort: nothing(),
    truckingLeg: nothing(),
    freeDays: nothing(),
    conditions: [],
    exclusions: [],
    isOutOfOffice: false,
    confidence: 0.9,
    ...over,
  });

  it('drops a line whose amount is not in the reply; without a total the kept lines carry the confidence', () => {
    const r = checkRateReply(parse(), replyIn, now);
    expect(r.data.lines.map((l) => l.amount.value)).toEqual([450]);
    expect(r.confidence).toBe(0.9);
    // Nothing priced at all: doubt, so the smart tier reads it again.
    expect(checkRateReply(parse({ lines: [] }), replyIn, now).confidence).toBe(0.5);
  });

  it('without a total, the currency is the lines’ own', () => {
    const r = checkRateReply(parse({ currency: nothing() }), replyIn, now);
    expect(r.data.currency.value).toBe('USD');
  });

  it('free days or a transit time not in the reply are "not stated" (B252)', () => {
    const r = checkRateReply(
      parse({ freeDays: f(14, '14 days free'), transitDays: f(9, 'Transit 9 days') }),
      replyIn,
      now,
    );
    expect(r.data.freeDays.value).toBeNull();
    expect(r.data.transitDays.value).toBeNull();
  });

  it.each([
    ['السعر 4,200 ريال سعودي، مدة النقل يومان.', 'مدة النقل يومان', 2],
    ['السعر 4,200 ريال، مدة النقل ثلاثة أيام', 'مدة النقل ثلاثة أيام', 3],
    ['Trucking USD 2,100, transit two days.', 'transit two days', 2],
  ])('a transit time written in words is read: %s', (bodyText, quote, days) => {
    const r = checkRateReply(
      parse({ transitDays: f(days, quote) }),
      { ...replyIn, reply: { ...replyIn.reply, bodyText } },
      now,
    );
    expect(r.data.transitDays.value).toBe(days);
  });

  it('a day word that is another number, or not in the reply, is still "not stated"', () => {
    const body = {
      ...replyIn,
      reply: { ...replyIn.reply, bodyText: 'Trucking USD 2,100, transit two days.' },
    };
    expect(
      checkRateReply(parse({ transitDays: f(3, 'transit two days') }), body, now).data.transitDays.value,
    ).toBeNull();
    expect(
      checkRateReply(parse({ transitDays: f(2, 'مدة النقل يومان') }), body, now).data.transitDays.value,
    ).toBeNull();
  });

  it('a validity or "local charges included" the reply does not say is "not stated" (B252)', () => {
    const r = checkRateReply(
      parse({
        validUntil: f('2026-11-30', 'valid till 30 Nov'),
        localChargesIncluded: f(true, 'Clearance USD 450'),
      }),
      replyIn,
      now,
    );
    expect(r.data.validUntil.value).toBeNull();
    expect(r.data.localChargesIncluded.value).toBeNull();
    const said = {
      ...replyIn,
      reply: { ...replyIn.reply, bodyText: 'Clearance USD 450, THC included. Valid till 30 Nov 2026.' },
    };
    const kept = checkRateReply(
      parse({
        validUntil: f('2026-11-30', 'Valid till 30 Nov 2026'),
        localChargesIncluded: f(true, 'THC included'),
      }),
      said,
      now,
    );
    expect(kept.data.validUntil.value).toBe('2026-11-30');
    expect(kept.data.localChargesIncluded.value).toBe(true);
  });

  it('a screenshot keeps amounts the model read from the image', () => {
    const shot = {
      ...replyIn,
      channel: 'whatsapp' as const,
      reply: { from: null, subject: null, bodyText: '' },
      hasImage: true,
    };
    const r = checkRateReply(parse(), shot, now);
    expect(r.data.lines.map((l) => l.amount.value)).toEqual([450, 99]);
  });

  it('an out-of-office reply quotes nothing', () => {
    const r = checkRateReply(parse({ isOutOfOffice: true }), replyIn, now);
    expect(r.data).toMatchObject({ quoted: false, lines: [] });
    expect(r.confidence).toBe(0.9);
  });

  it('a grounded total sets the confidence', () => {
    const withTotal = {
      ...replyIn,
      reply: { ...replyIn.reply, bodyText: 'All-in USD 2,840. Transit 3 days.' },
    };
    const r = checkRateReply(parse({ lines: [], total: f(2840, 'USD 2,840') }), withTotal, now);
    expect(r.confidence).toBe(0.9);
  });
});

describe('each price stays with its option', () => {
  const options = [
    { label: 'Option A · direct, 1 day', sellTotal: 'AED 6,692' },
    { label: 'Option B · via Doha, 2 days', sellTotal: 'AED 5,816' },
  ];
  it('accepts the totals next to their own options, and lines that name none or both', () => {
    expect(
      mismatchedTotal(
        'Option A, direct, 1 day transit: AED 6,692 all-in\nOption B, via Doha: AED 5,816 all-in\nOption A or B from AED 5,816.',
        options,
      ),
    ).toBeNull();
  });
  it('refuses option A’s price next to option B', () => {
    expect(mismatchedTotal('Option B, via Doha, 2 days: AED 6,692 all-in', options)).toBe(
      "Option A's price is written next to option B",
    );
  });
});

describe('advisory.extract checks (B264)', () => {
  const text =
    'Emergency Surcharge (EMS): USD 1,200 per container dry, USD 2,200 per container reefer. Effective 4 March 2026.';
  const item = (amount: number, quote: string) => ({
    change: 'surcharge' as const,
    description: f('Emergency Surcharge (EMS)', 'Emergency Surcharge (EMS)'),
    amount: f(amount, quote),
    currency: f('USD', 'USD'),
    basis: f('per_container' as const, 'per container'),
    ports: [],
    cargoTypes: [],
    effectiveDate: f<string>(null, null, 0),
  });
  const data = (items: ReturnType<typeof item>[]) => ({
    isAdvisory: true,
    carrier: f('Ocean carrier', null),
    title: f('Emergency Surcharge', 'Emergency Surcharge'),
    advisoryDate: f<string>(null, null, 0),
    effectiveDate: f('2026-03-04', 'Effective 4 March 2026'),
    items,
    confidence: 0.9,
  });
  const input = { from: null, subject: null, text, attachmentsText: null, today: '2026-03-06' };

  it('an amount not in the text is "not stated"', () => {
    const r = checkAdvisory(data([item(1500, 'USD 1,500')]), input, new Date('2026-03-06T08:00:00Z'));
    expect(r.data.items[0]!.amount.value).toBeNull();
  });

  it('one surcharge with several amounts "per container" gets an unknown basis, never a sum', () => {
    const r = checkAdvisory(
      data([item(1200, 'USD 1,200'), item(2200, 'USD 2,200')]),
      input,
      new Date('2026-03-06T08:00:00Z'),
    );
    expect(r.data.items.map((i) => [i.amount.value, i.basis.value])).toEqual([
      [1200, 'unknown'],
      [2200, 'unknown'],
    ]);
  });

  it('a date that is not one, or a currency the text does not show, is not kept', () => {
    const x = data([
      { ...item(1200, 'USD 1,200'), effectiveDate: f('TBA', 'TBA') },
      { ...item(2200, 'USD 2,200'), currency: f('EUR', 'EUR') },
    ]);
    const r = checkAdvisory(
      { ...x, advisoryDate: f('immediately', 'immediately') },
      input,
      new Date('2026-03-06T08:00:00Z'),
    );
    expect(r.data.advisoryDate.value).toBeNull();
    expect(r.data.items[0]!.effectiveDate.value).toBeNull();
    expect(r.data.items[0]!.amount.value).toBe(1200);
    expect(r.data.items[1]!.amount.value).toBeNull();
  });

  it('a scanned PDF is not searched by its filename: the amounts read from the page stay', () => {
    const scan = { ...input, subject: 'advisory.pdf', text: '', attachmentsText: null };
    const r = checkAdvisory(data([item(1200, 'USD 1,200')]), scan, new Date('2026-03-06T08:00:00Z'));
    expect(r.data.items[0]!.amount.value).toBe(1200);
  });
});
