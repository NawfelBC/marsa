import type { AnchorOffset } from '@marsa/core/anchor';
import type { CrewRoleKey } from '@marsa/core/crew';
import { DEMO_INVOICES, type SupplierInvoiceDoc } from '../documents/invoices';
import { ALL_DEMO_ORGANIZATIONS, BACKGROUND_CUSTOMER_KEYS } from './organizations';
import type { Rng } from './rng';
import { ago, minutesOf, when } from './time';
import type {
  SeedApproval,
  SeedCheck,
  SeedInvoice,
  SeedInvoiceLine,
  SeedQuote,
  SeedRateRequest,
  SeedTask,
} from './types';

// Today's work and its history (09 §1.5): the 7 pending approvals and the 72 decided today, today's 23
// quote requests, the invoices checked today, the document cross-checks, and the crew task rows behind
// every count. Rows are created so the live metric queries produce the canonical numbers.

const at = (o: AnchorOffset, extraSeconds = 0): AnchorOffset => ({
  minutes: minutesOf(o) + extraSeconds / 60,
});

// ---------------------------------------------------------------------------------------------------
// Approvals

const CHASE_TEXT =
  'Dear Ms. Chen,\n\nOur container MSCU 6612083 arrives in Jebel Ali on 29 October. We still need the signed commercial invoice to clear customs. Could you send it today?\n\nThank you,\nKanzara Cargo Services';

/** The Q-1194 draft reply, exactly as in the Approvals mockup (09 §1.5). */
const Q1194_REPLY =
  'Dear Mr. Hassan,\n\nThank you for your enquiry. For 3 pallets, 420 kg (480 kg chargeable), Dubai to Frankfurt:\n\nOption A, direct, 1 day transit: AED 6,692 all-in\nOption B, via Doha, 2 days transit: AED 5,816 all-in\n\nRates are valid until 31 October, subject to space. Please confirm your preferred option and we will book for Thursday.\n\nBest regards,\nFaisal';

/** The 7 pending approvals of 09 §1.5 (queue order and ages exactly as the table). */
export function pendingApprovals(): SeedApproval[] {
  return [
    {
      key: 'q1194',
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: 'Quote ready: Air DXB → FRA',
      summary: 'Al Majid Trading · best AED 5,816',
      priority: 'normal',
      status: 'pending',
      created: when(0, '09:42'),
      edited: false,
      shipment: 'KCS-10377',
      organization: 'al_majid',
      amountMinor: 581_600,
      currency: 'AED',
      department: 'sales',
      confidence: 0.96,
      payload: { quoteNumber: 'Q-1194', options: 2, chargeableWeightKg: 480, belowMarginFloor: false },
      draft: {
        quote: { number: 'Q-1194' },
        recommendedOptionId: 'B',
        message: {
          mailbox: 'quotes',
          to: [{ name: 'Hassan Al Majid', email: 'hassan@almajidtrading.ae' }],
          subject: 'RE: Air freight DXB to Frankfurt',
          body: Q1194_REPLY,
        },
      },
      evidence: {
        promptKey: 'quote.draft_reply',
        rateSheet: { name: 'Air rate sheet Oct v3', validTo: when(4, '23:59') },
        marginRule: { name: 'margin rule 14%', percent: 14, basis: 'markup' },
      },
    },
    {
      key: 'mismatch10342',
      crewRoleKey: 'documentation_officer',
      kind: 'resolve_mismatch',
      title: 'Weight mismatch on draft B/L',
      summary: 'MSKU 4821930 · 18,400 vs 18,040 kg',
      priority: 'normal',
      status: 'pending',
      created: ago(12),
      edited: false,
      shipment: 'KCS-10342',
      organization: 'msc',
      department: 'operations',
      payload: { field: 'gross_weight', values: { bill_of_lading: 18_400, packing_list: 18_040 } },
      evidence: {
        field: 'Gross weight',
        container: 'MSKU 4821930',
        values: [
          { document: 'Draft bill of lading', value: '18,400 kg' },
          { document: 'Packing list', value: '18,040 kg' },
          { document: 'Commercial invoice', value: '18,040 kg' },
        ],
      },
      draft: {
        mismatch: { shipment: 'KCS-10342', docType: 'bill_of_lading' },
        message: {
          mailbox: 'operations',
          to: [{ name: 'MSC Documentation', email: 'documentation.jea@msc.example' }],
          subject: 'Draft B/L correction: MSKU 4821930 gross weight',
          body: 'Dear MSC team,\n\nOn the draft B/L for container MSKU 4821930 the gross weight shows 18,400 kg. The packing list and the commercial invoice both state 18,040 kg. Please correct the draft B/L to 18,040 kg and send the amended draft.\n\nThank you,\nKanzara Cargo Services',
        },
      },
    },
    {
      key: 'inv20931',
      crewRoleKey: 'accounts_payable_officer',
      kind: 'post_supplier_invoice',
      title: "Invoice total doesn't match lines",
      summary: 'Gulf Line Haulage · AED 2,150 gap',
      priority: 'normal',
      status: 'pending',
      created: ago(25),
      edited: false,
      shipment: 'KCS-10305',
      organization: 'gulf_line',
      amountMinor: 547_850,
      currency: 'AED',
      department: 'finance',
      payload: { invoiceNumber: 'INV-20931', flagged: true, issue: 'total', gapMinor: 215_000 },
      draft: { invoices: ['INV-20931'] },
      evidence: { issue: 'total', gapMinor: 215_000 },
    },
    {
      key: 'chase10318',
      crewRoleKey: 'shipment_controller',
      kind: 'send_chase',
      title: 'Chase: commercial invoice missing',
      summary: 'KCS-10318 · arrives 29 Oct',
      priority: 'normal',
      status: 'pending',
      created: ago(31),
      edited: false,
      shipment: 'KCS-10318',
      organization: 'ningbo_hengda',
      department: 'operations',
      payload: {
        channel: 'email',
        to: { name: 'Ms. Chen', organization: 'Ningbo Hengda Export Co.' },
        subject: 'Commercial invoice for MSCU 6612083',
        body: CHASE_TEXT,
        docType: 'commercial_invoice',
      },
      evidence: { docType: 'commercial_invoice', recipientOrganization: 'Ningbo Hengda Export Co.' },
      draft: {
        requirement: { shipment: 'KCS-10318', docType: 'commercial_invoice' },
        message: {
          mailbox: 'operations',
          to: [{ name: 'Ms. Chen', email: 'chen@hengda-ningbo.cn' }],
          subject: 'Commercial invoice for MSCU 6612083',
          body: CHASE_TEXT,
        },
      },
    },
    {
      key: 'horizon',
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: 'Quote draft: Sea Jebel Ali → Nairobi door',
      summary: 'Horizon Foods · best partner rate USD 2,840 so far',
      priority: 'low',
      status: 'pending',
      created: ago(48),
      edited: false,
      organization: 'horizon',
      amountMinor: 1_189_890,
      currency: 'AED',
      department: 'sales',
      payload: {
        ratesIn: 3,
        ratesRequested: 4,
        bestPartnerRate: { amountMinor: 284_000, currency: 'USD' },
        belowMarginFloor: false,
      },
      draft: {
        quote: { pendingOf: 'horizon' },
        message: {
          mailbox: 'quotes',
          to: [{ name: 'Daniel Costa', email: 'supply@horizonfoods.ae' }],
          subject: 'RE: Sea freight Jebel Ali to Nairobi, door delivery',
          body: 'Dear Mr. Costa,\n\nThank you for your request for 1 × 40HC from Jebel Ali to your warehouse in Nairobi. We have rates from three of our four partners so far and will confirm the door-delivery price as soon as the last one answers, today.\n\nBest regards,\nReema',
        },
      },
    },
    {
      key: 'inv5521',
      crewRoleKey: 'accounts_payable_officer',
      kind: 'post_supplier_invoice',
      title: 'VAT check: tax number missing',
      summary: 'Desert Logistics · INV-5521',
      priority: 'normal',
      status: 'pending',
      created: ago(62),
      edited: false,
      organization: 'desert_logistics',
      amountMinor: 483_000,
      currency: 'AED',
      department: 'finance',
      payload: { invoiceNumber: 'INV-5521', flagged: true, issue: 'vat' },
      draft: { invoices: ['INV-5521'] },
      evidence: { issue: 'vat' },
    },
    {
      key: 'followup1182',
      crewRoleKey: 'sales_coordinator',
      kind: 'send_followup',
      title: 'Follow-up drafted, no reply in 2 days',
      summary: 'Bluewave Textiles · Q-1182',
      priority: 'low',
      status: 'pending',
      created: ago(70),
      edited: false,
      organization: 'bluewave',
      department: 'sales',
      payload: { quoteNumber: 'Q-1182' },
      draft: {
        quote: { number: 'Q-1182' },
        // No weekday in the text: "Make it today" moves every date, never the words (09 §3.2).
        message: {
          mailbox: 'quotes',
          to: [{ name: 'Priya Nair', email: 'shipping@bluewavetextiles.ae' }],
          subject: 'Following up: road freight Jebel Ali to Riyadh (Q-1182)',
          body: 'Dear Ms. Nair,\n\nI wanted to follow up on our quote Q-1182 for road freight from Jebel Ali to Riyadh, sent two days ago. Do you have any questions, or shall we reserve a truck for you?\n\nBest regards,\nReema',
        },
      },
    },
  ];
}

// ---------------------------------------------------------------------------------------------------
// Today's quotes (23 requests: 21 sent, Q-1194 and the Horizon Foods draft pending)

/** First-reply seconds of the 21 sent quotes: median 12 min, 17 within 30 min (09 §1.5). */
const FIRST_REPLIES = [
  180, 240, 300, 360, 420, 480, 540, 600, 630, 660, 720, 780, 840, 900, 1080, 1320, 1620, 2100, 2700, 3600,
  5400,
];

const QUOTE_LANES: Array<{
  mode: 'air' | 'sea_fcl' | 'sea_lcl' | 'road';
  direction: 'import' | 'export';
  origin: [string, string];
  destination: [string, string];
}> = [
  { mode: 'air', direction: 'import', origin: ['CNSZX', 'Shenzhen'], destination: ['AEDXB', 'Dubai'] },
  {
    mode: 'sea_fcl',
    direction: 'import',
    origin: ['CNSHA', 'Shanghai'],
    destination: ['AEJEA', 'Jebel Ali'],
  },
  { mode: 'sea_lcl', direction: 'export', origin: ['AEJEA', 'Jebel Ali'], destination: ['KEMBA', 'Mombasa'] },
  { mode: 'road', direction: 'export', origin: ['AEJEA', 'Jebel Ali'], destination: ['SARUH', 'Riyadh'] },
  { mode: 'air', direction: 'export', origin: ['AEDXB', 'Dubai'], destination: ['KZALA', 'Almaty'] },
  {
    mode: 'sea_fcl',
    direction: 'export',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['INNSA', 'Nhava Sheva'],
  },
  { mode: 'air', direction: 'import', origin: ['DEFRA', 'Frankfurt'], destination: ['AEDXB', 'Dubai'] },
  { mode: 'road', direction: 'export', origin: ['AEJEA', 'Jebel Ali'], destination: ['OMMCT', 'Muscat'] },
];

const modeWord = (mode: string) =>
  mode === 'air' ? 'Air' : mode === 'road' ? 'Road' : mode === 'sea_lcl' ? 'LCL' : 'Sea';

function requestFor(customerKey: string, received: AnchorOffset, lane: (typeof QUOTE_LANES)[number]) {
  const org = ALL_DEMO_ORGANIZATIONS.find((o) => o.key === customerKey)!;
  return {
    subject: `Rate request: ${modeWord(lane.mode)} ${lane.origin[1]} to ${lane.destination[1]}`,
    fromName: org.contacts?.[0]?.name ?? org.name,
    fromAddress: org.contacts?.[0]?.email ?? org.emails?.[0] ?? 'info@example.com',
    mailbox: 'quotes' as const,
    received,
    classification: 'quote_request' as const,
    organization: customerKey,
  };
}

export function todaysQuotes(rng: Rng): SeedQuote[] {
  // Request times for the 21 sent quotes: slow replies came from early requests, so every reply is sent
  // before now. Sorted by time, then numbered in order with the Horizon Foods request.
  const sent = FIRST_REPLIES.map((seconds, i) => {
    const latestStart = 9 * 60 + 40 - Math.ceil(seconds / 60);
    const minute = 7 * 60 + 2 + Math.floor(((latestStart - (7 * 60 + 2)) * ((i * 8) % 21)) / 21);
    return { seconds, minute };
  });
  // Zenith's Shenzhen air quote was sent "2 h ago" (Quotes mockup): request 07:30, reply after 16 min.
  sent[14] = { seconds: 960, minute: 7 * 60 + 30 };
  const horizonMinute = 7 * 60 + 12;
  const requests = [
    ...sent.map((s, i) => ({ kind: 'sent' as const, ...s, index: i })),
    { kind: 'horizon' as const, seconds: 0, minute: horizonMinute, index: -1 },
  ].sort((a, b) => a.minute - b.minute || a.index - b.index);

  const numbers = [
    ...Array.from({ length: 11 }, (_, i) => 1171 + i),
    ...Array.from({ length: 11 }, (_, i) => 1183 + i),
  ];
  const quotes: SeedQuote[] = requests.map((r, i) => {
    const number = `Q-${numbers[i]}`;
    const received = { minutes: r.minute - (9 * 60 + 46), seconds: -rng.int(0, 50) } as AnchorOffset;
    if (r.kind === 'horizon') {
      const lane = {
        mode: 'sea_fcl' as const,
        direction: 'export' as const,
        origin: ['AEJEA', 'Jebel Ali'] as [string, string],
        destination: ['KENBO', 'Nairobi'] as [string, string],
      };
      return {
        number,
        customer: 'horizon',
        mode: lane.mode,
        direction: lane.direction,
        origin: lane.origin,
        destination: lane.destination,
        status: 'pending_approval',
        requestReceived: received,
        request: requestFor('horizon', received, lane),
        options: [],
        cargo: {
          commodity: 'Foodstuff',
          containers: [{ type: '40HC', count: 1 }],
          doorDelivery: true,
          deliveryPlace: 'Nairobi',
        },
      };
    }
    const zenith = r.index === 14;
    const lane = zenith ? QUOTE_LANES[0]! : QUOTE_LANES[i % QUOTE_LANES.length]!;
    const customer = zenith
      ? 'zenith'
      : BACKGROUND_CUSTOMER_KEYS[(i * 5 + 3) % BACKGROUND_CUSTOMER_KEYS.length]!;
    const drawn = rng.int(1_500, 12_000) * 100;
    return {
      number,
      customer,
      mode: lane.mode,
      direction: lane.direction,
      origin: lane.origin,
      destination: lane.destination,
      status: 'sent',
      requestReceived: received,
      sent: at(received, r.seconds),
      firstReplySeconds: r.seconds,
      request: requestFor(customer, received, lane),
      // Zenith's: "Air · Shenzhen → DXB · 1.2 t · USD 4,960" (09 §1.5).
      options: [
        { label: 'Option A', totalMinor: zenith ? 496_000 : drawn, currency: zenith ? 'USD' : 'AED' },
      ],
      ...(zenith ? { chargeableWeightKg: 1200 } : {}),
      cargo: zenith ? { grossWeightKg: 1150 } : {},
    };
  });

  // 41 s before the draft at 09:42 (the Pricing Officer's median time to draft, 09 §1.5).
  const q1194Received = ago(4, 41);
  const q1194Lane = {
    mode: 'air' as const,
    direction: 'export' as const,
    origin: ['AEDXB', 'Dubai'] as [string, string],
    destination: ['DEFRA', 'Frankfurt'] as [string, string],
  };
  quotes.push({
    number: 'Q-1194',
    customer: 'al_majid',
    contactName: 'Hassan Al Majid',
    ...q1194Lane,
    status: 'pending_approval',
    requestReceived: q1194Received,
    shipment: 'KCS-10377',
    chargeableWeightKg: 480,
    readyDate: when(2, '12:00'),
    request: {
      ...requestFor('al_majid', q1194Received, q1194Lane),
      subject: 'Air freight DXB to Frankfurt',
      bodyText:
        'Hi, pls quote air freight DXB to Frankfurt, 3 pallets 120x80x100 cm, total 420 kg, spare parts, ready Thursday. Thanks',
    },
    // 09 §1.5: the exact breakdown (sell lines in fils, the option total rounded half up to AED 1, the
    // difference absorbed by the freight line). The Pricing Officer recomputes these from the rate sheet.
    options: [
      {
        id: 'A',
        label: 'Option A · direct, 1 day',
        routing: 'direct',
        transitDays: 1,
        carrier: 'Lufthansa Cargo',
        costMinor: 587_000,
        totalMinor: 669_200,
        marginMinor: 82_200,
        currency: 'AED',
        recommended: false,
        lines: [
          { label: 'Air freight', basis: '480 kg', costMinor: 441_600, sellMinor: 503_444 },
          { label: 'Fuel surcharge', basis: 'AED 1.85/kg', costMinor: 88_800, sellMinor: 101_232 },
          { label: 'Security surcharge', basis: 'AED 0.45/kg', costMinor: 21_600, sellMinor: 24_624 },
          {
            label: 'Origin handling and documents',
            basis: 'per shipment',
            costMinor: 35_000,
            sellMinor: 39_900,
          },
        ],
      },
      {
        id: 'B',
        label: 'Option B · via Doha, 2 days',
        routing: 'via Doha',
        transitDays: 2,
        carrier: 'Qatar Airways Cargo',
        costMinor: 510_200,
        totalMinor: 581_600,
        marginMinor: 71_400,
        currency: 'AED',
        // Al Majid usually takes the cheaper option (the engine recommends the customer's usual pick).
        recommended: true,
        lines: [
          { label: 'Air freight', basis: '480 kg', costMinor: 364_800, sellMinor: 415_844 },
          { label: 'Fuel surcharge', basis: 'AED 1.85/kg', costMinor: 88_800, sellMinor: 101_232 },
          { label: 'Security surcharge', basis: 'AED 0.45/kg', costMinor: 21_600, sellMinor: 24_624 },
          {
            label: 'Origin handling and documents',
            basis: 'per shipment',
            costMinor: 35_000,
            sellMinor: 39_900,
          },
        ],
      },
    ],
    validUntil: when(4, '23:59'),
    extractedEvidence: {
      route: { value: 'DXB → FRA', quote: 'DXB to Frankfurt' },
      pieces: { value: '3 pallets', quote: '3 pallets' },
      dimensions: { value: '120 × 80 × 100 cm', quote: '120x80x100 cm' },
      grossWeight: { value: '420 kg', quote: '420 kg' },
      commodity: { value: 'Machine spare parts', quote: 'spare parts' },
      readyDate: { value: 'Thu 29 Oct', quote: 'Thursday' },
    },
    checks: [
      { kind: 'quote_rules', field: 'validity', message: 'Rates still valid on the ready date' },
      { kind: 'quote_rules', field: 'hazardous', message: 'Not hazardous; no special handling' },
      {
        kind: 'quote_rules',
        field: 'chargeable_weight',
        message: '3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable',
      },
      { kind: 'margin_floor', field: 'margin', message: 'Margin above this customer’s 10% floor' },
    ],
    cargo: {
      pieces: 3,
      packageType: 'pallets',
      dimensionsCm: [120, 80, 100],
      grossWeightKg: 420,
      commodity: 'Machine spare parts',
    },
  });
  return quotes;
}

/**
 * The Horizon Foods rate request (09 §1.4 #5, scenario 6): four East Africa partners asked at 08:55 for
 * the Nairobi door delivery, three have answered (best USD 2,840), Rift Valley Forwarders has not yet.
 */
export function horizonRateRequest(): SeedRateRequest {
  const reply = (
    partner: string,
    name: string,
    received: AnchorOffset,
    totalMinor: number,
    transitDays: number,
    isBest: boolean,
  ) => ({
    partner,
    status: 'replied' as const,
    reply: {
      message: {
        subject: 'RE: [RR-1001] Rate request: 1 × 40HC Jebel Ali to Nairobi, door delivery',
        fromName: name,
        fromAddress: ALL_DEMO_ORGANIZATIONS.find((o) => o.key === partner)!.emails![0]!,
        mailbox: 'quotes' as const,
        received,
        classification: 'rate_reply' as const,
        summary: `Rate USD ${(totalMinor / 100).toLocaleString('en-US')} door to door, ${transitDays} days`,
        organization: partner,
      },
      lines: [
        {
          description: 'Ocean freight Jebel Ali → Mombasa',
          amountMinor: Math.round(totalMinor * 0.55),
          currency: 'USD',
          basis: 'per container',
        },
        {
          description: 'Mombasa port and clearance',
          amountMinor: Math.round(totalMinor * 0.15),
          currency: 'USD',
          basis: 'per container',
        },
        {
          description: 'Trucking Mombasa → Nairobi door',
          amountMinor: totalMinor - Math.round(totalMinor * 0.55) - Math.round(totalMinor * 0.15),
          currency: 'USD',
          basis: 'per container',
        },
      ],
      totalMinor,
      currency: 'USD',
      transitDays,
      validUntilDay: 30,
      conditions: 'Subject to equipment availability; duties and taxes excluded',
      isBest,
    },
  });
  return {
    ref: 'RR-1001',
    quoteOf: 'horizon',
    lane: {
      mode: 'sea_fcl',
      originCode: 'AEJEA',
      destinationCode: 'KENBO',
      origin: 'Jebel Ali',
      destination: 'Nairobi',
    },
    cargo: {
      commodity: 'Foodstuff',
      containers: [{ type: '40HC', count: 1 }],
      doorDelivery: true,
      deliveryPlace: 'Nairobi',
    },
    status: 'partially_answered',
    created: when(0, '08:50'),
    deadline: when(0, '16:55'),
    recipients: [
      reply('ea_nairobi', 'Joseph Mwangi', when(0, '09:20'), 284_000, 22, true),
      reply('ea_kilima', 'Grace Wanjiru', when(0, '09:31'), 305_000, 24, false),
      reply('ea_mombasa', 'Ali Hassan', when(0, '09:38'), 298_000, 21, false),
      { partner: 'ea_rift', status: 'pending' },
    ],
  };
}

/** Older quotes the fixed points refer to: Bluewave Q-1182 (follow-up pending) and Q-1101 (KCS-10305). */
export function referencedQuotes(): SeedQuote[] {
  const roadLane = {
    mode: 'road' as const,
    direction: 'export' as const,
    origin: ['AEJEA', 'Jebel Ali'] as [string, string],
    destination: ['SARUH', 'Riyadh'] as [string, string],
  };
  const haulage = {
    mode: 'road' as const,
    direction: 'import' as const,
    origin: ['AEJEA', 'Jebel Ali'] as [string, string],
    destination: ['AEDXB', 'Al Quoz'] as [string, string],
  };
  return [
    {
      number: 'Q-1182',
      customer: 'bluewave',
      ...roadLane,
      status: 'sent',
      requestReceived: when(-3, '15:20'),
      sent: when(-2, '09:10'),
      firstReplySeconds: 17 * 3600 + 50 * 60,
      request: requestFor('bluewave', when(-3, '15:20'), roadLane),
      options: [{ label: 'Option A', totalMinor: 610_000, currency: 'AED' }],
      cargo: {},
    },
    {
      number: 'Q-1101',
      customer: 'al_noor',
      ...haulage,
      status: 'won',
      requestReceived: when(-36, '10:00'),
      sent: when(-36, '10:20'),
      firstReplySeconds: 1200,
      shipment: 'KCS-10305',
      request: requestFor('al_noor', when(-36, '10:00'), haulage),
      options: [
        {
          label: 'Haulage Jebel Ali → Al Quoz',
          totalMinor: 257_000,
          currency: 'AED',
          // The costs the Accounts Payable Officer compares Gulf Line Haulage's INV-20931 with.
          costLines: [
            {
              chargeCode: 'TRANSPORT_LOCAL',
              description: 'Haulage Jebel Ali → Al Quoz',
              amountMinor: 240_000,
              currency: 'AED',
            },
            { chargeCode: 'PORT_FEES', description: 'Port gate pass', amountMinor: 17_000, currency: 'AED' },
          ],
        },
      ],
      cargo: {},
    },
  ];
}

/**
 * Al Majid Trading's earlier quotes this year, so "This customer" reads as 09 §1.5: 31 quotes this year
 * (with today's), 12 won (39%), usually picks the cheapest option. Numbered below the referenced quotes.
 */
/** Monday to Friday at the canonical anchor (day 0 is a Tuesday). */
const isWorkday = (day: number) => ![0, 6].includes((((2 + day) % 7) + 7) % 7);

export function customerHistory(existing: SeedQuote[]): SeedQuote[] {
  const already = existing.filter((q) => q.customer === 'al_majid').length;
  const count = 31 - already;
  return Array.from({ length: count }, (_, i) => {
    // From late September back to early January, about every nine days, on working days; the customer
    // answers on the next working day.
    let days = -(30 + Math.floor((i * 262) / Math.max(1, count - 1)));
    while (!isWorkday(days)) days--;
    let answered = days + 1;
    while (!isWorkday(answered)) answered++;
    const lane = QUOTE_LANES[i % QUOTE_LANES.length]!;
    const status = i < 12 ? 'won' : i < 23 ? 'lost' : 'expired';
    const direct = 400_000 + ((i * 37_000) % 300_000);
    const viaHub = Math.round((direct * 0.88) / 100) * 100;
    return {
      number: `Q-${1001 + i}`,
      customer: 'al_majid',
      contactName: 'Hassan Al Majid',
      mode: lane.mode,
      direction: lane.direction,
      origin: lane.origin,
      destination: lane.destination,
      status,
      requestReceived: when(days, '10:05'),
      sent: when(days, '10:24'),
      firstReplySeconds: 19 * 60,
      request: requestFor('al_majid', when(days, '10:05'), lane),
      options: [
        { id: 'A', label: 'Option A · direct', transitDays: 1, totalMinor: direct, currency: 'AED' },
        { id: 'B', label: 'Option B · via hub', transitDays: 3, totalMinor: viaHub, currency: 'AED' },
      ],
      // Won quotes: the customer took the cheaper option every time.
      ...(status === 'won' ? { selectedOptionIndex: 1, outcomeAt: when(answered, '11:00') } : {}),
      ...(status !== 'won' ? { outcomeAt: when(days + 7, '09:00') } : {}),
      cargo: {},
    } satisfies SeedQuote;
  });
}

// ---------------------------------------------------------------------------------------------------
// Decided approvals (today's 72 decisions: 62 without edits, 9 edited, 1 rejected → 86 %)

export function decidedApprovals(quotes: SeedQuote[], rng: Rng): SeedApproval[] {
  const out: SeedApproval[] = [];
  const sentQuotes = quotes.filter(
    (q) => q.status === 'sent' && q.firstReplySeconds !== undefined && minutesOf(q.requestReceived) > -600,
  );
  sentQuotes.forEach((q, i) => {
    out.push({
      key: `quote-${q.number}`,
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: `Quote ready: ${modeWord(q.mode)} ${q.origin[1]} → ${q.destination[1]}`,
      summary: `${ALL_DEMO_ORGANIZATIONS.find((o) => o.key === q.customer)?.name ?? ''}`,
      priority: 'normal',
      status: 'executed',
      created: at(q.requestReceived, 41),
      decided: q.sent!,
      decidedBy: i % 3 === 0 ? 'faisal' : 'sara',
      edited: i % 7 === 3,
      organization: q.customer,
      amountMinor: Number(q.options[0]?.totalMinor ?? 0) || undefined,
      currency: 'AED',
      department: 'sales',
      payload: { quoteNumber: q.number },
    });
  });
  // Shipment Controller: 6 chases sent (2 edited) and 2 cancelled when the document arrived first (D10).
  const chaseTimes = ['07:10', '07:35', '08:02', '08:24', '08:47', '09:01', '07:50', '08:15'];
  chaseTimes.forEach((time, i) => {
    const cancelled = i >= 6;
    out.push({
      key: `chase-${i}`,
      crewRoleKey: 'shipment_controller',
      kind: 'send_chase',
      title: 'Chase: document missing',
      summary: 'Documents requested from the shipper',
      priority: 'normal',
      status: cancelled ? 'cancelled' : 'executed',
      created: when(0, time),
      decided: cancelled ? undefined : at(when(0, time), 6 * 60),
      decidedBy: cancelled ? undefined : 'imran',
      edited: i === 1 || i === 4,
      department: 'operations',
      payload: { channel: 'email' },
    });
  });
  // Sales Coordinator: 4 follow-ups sent (the fifth is pending).
  ['07:40', '08:10', '08:50', '09:20'].forEach((time, i) =>
    out.push({
      key: `followup-${i}`,
      crewRoleKey: 'sales_coordinator',
      kind: 'send_followup',
      title: 'Follow-up drafted',
      summary: 'Quote follow-up',
      priority: 'low',
      status: 'executed',
      created: when(0, time),
      decided: at(when(0, time), 8 * 60),
      decidedBy: 'sara',
      edited: false,
      department: 'sales',
      payload: {},
    }),
  );
  // Customer Service Officer: 38 WhatsApp replies, each approved by staff within minutes (4 edited).
  for (let i = 0; i < 38; i++) {
    const minute = 7 * 60 + 15 + Math.floor((i * (9 * 60 + 38 - (7 * 60 + 15))) / 38);
    const created: AnchorOffset = { minutes: minute - (9 * 60 + 46) };
    out.push({
      key: `chat-${i}`,
      crewRoleKey: 'customer_service_officer',
      kind: 'send_whatsapp',
      title: 'Reply to a customer on WhatsApp',
      summary: 'Shipment status question',
      priority: 'high',
      status: 'executed',
      created,
      decided: at(created, rng.int(40, 150)),
      decidedBy: 'sara',
      edited: i % 10 === 4,
      department: 'sales',
      payload: { channel: 'whatsapp' },
    });
  }
  // Procurement Officer: the 4 East Africa rate requests for the Nairobi door delivery, sent at 08:55.
  out.push({
    key: 'rates-nairobi',
    crewRoleKey: 'procurement_officer',
    kind: 'send_rate_requests',
    title: 'Rate requests: Jebel Ali → Nairobi door',
    summary: '4 East Africa partners',
    priority: 'normal',
    status: 'executed',
    created: when(0, '08:50'),
    decided: when(0, '08:55'),
    decidedBy: 'faisal',
    edited: false,
    organization: 'horizon',
    department: 'sales',
    payload: { partners: 4 },
  });
  // Accounts Payable Officer: yesterday's clean batch (9 invoices) approved by Reema at 09:18, and the
  // Emirates Port Services invoice rejected at 08:30 ("ask supplier to correct").
  out.push({
    key: 'batch-yesterday',
    crewRoleKey: 'accounts_payable_officer',
    kind: 'post_supplier_invoice',
    title: 'Post 9 clean invoices',
    summary: 'All checks passed',
    priority: 'normal',
    status: 'executed',
    created: when(-1, '16:00'),
    decided: when(0, '09:18'),
    decidedBy: 'reema',
    edited: false,
    amountMinor: 3_904_500,
    currency: 'AED',
    department: 'finance',
    payload: { invoices: 9 },
  });
  out.push({
    key: 'inv3307',
    crewRoleKey: 'accounts_payable_officer',
    kind: 'post_supplier_invoice',
    title: 'Delivery order extension charged twice',
    summary: 'Emirates Port Services · INV-3307',
    priority: 'normal',
    status: 'rejected',
    created: when(0, '08:10'),
    decided: when(0, '08:30'),
    decidedBy: 'reema',
    decisionNote: 'Ask supplier to correct',
    edited: false,
    organization: 'emirates_port',
    amountMinor: 345_000,
    currency: 'AED',
    department: 'finance',
    payload: { invoiceNumber: 'INV-3307', flagged: true },
  });
  // Earlier decisions the invoice and shipment stories refer to.
  out.push(
    {
      key: 'inv77318',
      crewRoleKey: 'accounts_payable_officer',
      kind: 'post_supplier_invoice',
      title: 'Possible duplicate of INV-77310',
      summary: 'Sino Bridge Logistics · INV-77318',
      priority: 'normal',
      status: 'rejected',
      created: when(-5, '11:00'),
      decided: when(-5, '14:30'),
      decidedBy: 'reema',
      decisionNote: 'Asked supplier to confirm',
      edited: false,
      organization: 'sino_bridge',
      department: 'finance',
      payload: { invoiceNumber: 'INV-77318' },
    },
    {
      key: 'inv55120',
      crewRoleKey: 'accounts_payable_officer',
      kind: 'post_supplier_invoice',
      title: 'AED 640 above the quoted cost',
      summary: 'MSC Gulf · AEJEA-55120',
      priority: 'normal',
      status: 'rejected',
      created: when(-4, '10:20'),
      decided: when(-4, '12:00'),
      decidedBy: 'reema',
      decisionNote: 'Asked carrier for credit note',
      edited: false,
      organization: 'msc_gulf',
      department: 'finance',
      payload: { invoiceNumber: 'AEJEA-55120' },
    },
    {
      key: 'chase10291',
      crewRoleKey: 'shipment_controller',
      kind: 'send_chase',
      title: 'Chase: customs papers',
      summary: 'KCS-10291 · Batha border',
      priority: 'normal',
      status: 'executed',
      created: when(-1, '14:40'),
      decided: when(-1, '15:10'),
      decidedBy: 'faisal',
      edited: false,
      shipment: 'KCS-10291',
      organization: 'bluewave',
      department: 'operations',
      payload: { channel: 'email', docType: 'certificate_of_origin' },
    },
  );
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Supplier invoices

const vatOf = (total: number) => total - Math.round(total / 1.05);

function invoiceLine(
  description: string,
  quantity: number,
  unitMinor: number,
  vatRate: number | null = 5,
  chargeCode: string | null = null,
): SeedInvoiceLine {
  return {
    description,
    quantity,
    unitPriceMinor: unitMinor,
    amountMinor: quantity * unitMinor,
    vatRate,
    chargeCode,
  };
}

// The demo invoices' lines carry the charge codes the Accounts Payable Officer maps them to.
const DEMO_CHARGE_CODES: Record<string, string> = {
  'Haulage Jebel Ali → Al Quoz': 'TRANSPORT_LOCAL',
  'Waiting time at port': 'WAITING',
  'Port gate pass': 'PORT_FEES',
  'Warehouse handling': 'WAREHOUSE',
  'Delivery order fee': 'DO',
  'Delivery order extension': 'DO',
  'Documentation fee': 'DOC',
  'Origin handling and export customs, Shanghai': 'ORIGIN_HANDLING',
  'Documentation and telex release': 'DOC',
  'Ocean freight': 'FREIGHT',
  'Terminal handling charge 40ft': 'THC',
};

/** A demo invoice with the numbers of its generated PDF (packages/fixtures/committed/invoices). */
function fromFixture(
  doc: SupplierInvoiceDoc,
  rest: Omit<
    SeedInvoice,
    'invoiceNumber' | 'currency' | 'subtotalMinor' | 'vatMinor' | 'totalMinor' | 'lines' | 'supplierTrn'
  >,
): SeedInvoice {
  const minor = (n: number) => Math.round(n * 100);
  return {
    invoiceNumber: doc.invoiceNumber,
    currency: doc.currency,
    subtotalMinor: minor(doc.subtotal),
    vatMinor: minor(doc.vatTotal),
    totalMinor: minor(doc.total),
    lines: doc.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unit: l.unit,
      unitPriceMinor: minor(l.unitPrice),
      amountMinor: minor(l.amount),
      vatRate: l.vatRate,
      chargeCode: DEMO_CHARGE_CODES[l.description] ?? null,
    })),
    supplierTrn: doc.supplier.trn,
    ...rest,
    // The due date printed on the PDF (INV-20931: due 26 Nov).
    ...(doc.dueDate
      ? { dueDays: Math.round((Date.parse(doc.dueDate) - Date.parse(doc.invoiceDate)) / 86_400_000) }
      : {}),
  };
}

export function supplierInvoices(rng: Rng, backgroundRefs: string[]): SeedInvoice[] {
  const invoices: SeedInvoice[] = [];
  // Clean invoices come from suppliers that can issue them: a UAE supplier needs its TRN (02 §3.4).
  const supplierKeys = ALL_DEMO_ORGANIZATIONS.filter(
    (o) => (o.kind === 'supplier' || o.roles?.includes('supplier')) && (o.country !== 'AE' || o.trn),
  ).map((o) => o.key);
  const clean = (
    number: string,
    total: number,
    received: AnchorOffset,
    status: SeedInvoice['status'],
    extra: Partial<SeedInvoice> = {},
  ): SeedInvoice => {
    const supplier = rng.pick(supplierKeys);
    const org = ALL_DEMO_ORGANIZATIONS.find((o) => o.key === supplier)!;
    const vat = org.country === 'AE' ? vatOf(total) : 0;
    return {
      invoiceNumber: number,
      supplier,
      currency: 'AED',
      subtotalMinor: total - vat,
      vatMinor: vat,
      totalMinor: total,
      lines: [invoiceLine('Services', 1, total - vat, org.country === 'AE' ? 5 : null)],
      supplierTrn: org.trn ?? null,
      shipment: rng.pick(backgroundRefs),
      status,
      received,
      checked: at(received, 120),
      invoiceDate: { minutes: minutesOf(received) - 1440 },
      dueDays: 30,
      ...extra,
    };
  };

  // The three flagged today (money flagged AED 3,120 = 2,150 + 970; INV-5521 is VAT at risk). Their
  // checks are computed by the engine when seeding, from these numbers (the same as their PDFs).
  invoices.push(
    fromFixture(DEMO_INVOICES.inv20931, {
      supplier: 'gulf_line',
      shipment: 'KCS-10305',
      quote: 'Q-1101',
      status: 'flagged',
      received: when(0, '09:17'),
      checked: when(0, '09:19'),
      invoiceDate: when(-1, '12:00'),
      dueDays: 30,
    }),
  );
  invoices.push(
    fromFixture(DEMO_INVOICES.inv3307, {
      supplier: 'emirates_port',
      shipment: backgroundRefs[3],
      status: 'flagged',
      received: when(0, '08:05'),
      checked: when(0, '08:07'),
      invoiceDate: when(-1, '15:00'),
      dueDays: 30,
    }),
  );
  invoices.push(
    fromFixture(DEMO_INVOICES.inv5521, {
      supplier: 'desert_logistics',
      shipment: backgroundRefs[5],
      status: 'flagged',
      received: when(0, '08:40'),
      checked: when(0, '08:42'),
      invoiceDate: when(-2, '10:00'),
      dueDays: 45,
    }),
  );

  // 14 clean ones ready to post: AED 61,204.00 in total.
  const target = 6_120_400;
  const amounts = Array.from({ length: 13 }, () => rng.int(1_800, 6_200) * 100);
  amounts.push(target - amounts.reduce((a, b) => a + b, 0));
  amounts.forEach((total, i) => {
    const minute = 7 * 60 + 5 + i * 9;
    invoices.push(clean(`INV-${41000 + i}`, total, { minutes: minute - (9 * 60 + 46) }, 'ready_to_post'));
  });
  // 24 exact re-sends of invoices already on file (closed as duplicates, nothing at stake, B33).
  for (let i = 0; i < 24; i++) {
    const minute = 7 * 60 + 3 + Math.floor((i * 150) / 24);
    invoices.push(
      clean(`INV-${42000 + i}`, rng.int(500, 4_000) * 100, { minutes: minute - (9 * 60 + 46) }, 'duplicate'),
    );
  }
  // Flagged earlier and still waiting for the supplier (not part of today's figures).
  invoices.push(
    fromFixture(DEMO_INVOICES.inv77318, {
      supplier: 'sino_bridge',
      shipment: backgroundRefs[7],
      status: 'flagged',
      received: when(-5, '10:40'),
      checked: when(-5, '10:42'),
      // Re-issued the day after INV-77310 with the same total: the duplicate check's near match.
      invoiceDate: when(-12, '12:00'),
      dueDays: 30,
    }),
  );
  invoices.push(
    fromFixture(DEMO_INVOICES.inv77310, {
      supplier: 'sino_bridge',
      shipment: backgroundRefs[7],
      status: 'posted',
      received: when(-12, '09:00'),
      checked: when(-12, '09:02'),
      invoiceDate: when(-13, '12:00'),
      dueDays: 30,
      posted: when(-10, '16:20'),
    }),
  );
  invoices.push(
    fromFixture(DEMO_INVOICES.aejea55120, {
      supplier: 'msc_gulf',
      shipment: backgroundRefs[9],
      status: 'flagged',
      received: when(-4, '09:50'),
      checked: when(-4, '09:52'),
      invoiceDate: when(-5, '12:00'),
      dueDays: 30,
      // The quoted cost: ocean freight AED 6,630 (invoiced 7,270), the rest as quoted.
      expected: [
        { chargeCode: 'FREIGHT', description: 'Ocean freight', amountMinor: 663_000, currency: 'AED' },
        {
          chargeCode: 'THC',
          description: 'Terminal handling charge 40ft',
          amountMinor: 190_000,
          currency: 'AED',
        },
        { chargeCode: 'DO', description: 'Delivery order fee', amountMinor: 45_000, currency: 'AED' },
        { chargeCode: 'DOC', description: 'Documentation fee', amountMinor: 20_000, currency: 'AED' },
      ],
    }),
  );
  // Yesterday's batch: checked yesterday, posted today at 09:18.
  for (let i = 0; i < 9; i++) {
    invoices.push(
      clean(
        `INV-40${100 + i}`,
        rng.int(2_000, 7_000) * 100,
        when(-1, `${String(9 + i).padStart(2, '0')}:15`),
        'posted',
        { posted: when(0, '09:18') },
      ),
    );
  }
  return invoices;
}

// ---------------------------------------------------------------------------------------------------
// Document cross-checks created today besides KCS-10342, whose rows the seed computes with the engine
// from its documents (4 mismatches in all: 2 open, 2 already resolved)

export function crossChecks(backgroundRefs: string[]): SeedCheck[] {
  return [
    {
      kind: 'doc_crosscheck',
      shipment: 'KCS-10349',
      field: 'packages',
      result: 'warn',
      severity: 'info',
      status: 'open',
      message: 'Packing list says 64 cartons; the commercial invoice says 46',
      details: {
        docType: 'commercial_invoice',
        values: { packing_list: 64, commercial_invoice: 46 },
        unit: 'cartons',
      },
      created: when(0, '08:40'),
    },
    {
      kind: 'doc_crosscheck',
      shipment: backgroundRefs[10]!,
      field: 'consignee',
      result: 'fail',
      severity: 'warn',
      status: 'resolved',
      message: 'Consignee name differs between the B/L and the invoice',
      details: { docType: 'bill_of_lading' },
      created: when(0, '07:50'),
    },
    {
      kind: 'doc_crosscheck',
      shipment: backgroundRefs[20]!,
      field: 'gross_weight',
      result: 'warn',
      severity: 'info',
      status: 'resolved',
      message: 'Weights differ by 1.2 %',
      details: { docType: 'packing_list' },
      created: when(0, '08:20'),
    },
    ...documentErrorsWeek43(backgroundRefs),
  ];
}

/**
 * Week 43's 19 document errors caught before filing (09 §1.5 Reports, "not measured → 19"): mismatches on
 * background shipments, each corrected by the sender the next day.
 */
function documentErrorsWeek43(backgroundRefs: string[]): SeedCheck[] {
  const kinds: Array<[string, string, string]> = [
    ['gross_weight', 'Gross weight differs between the B/L and the packing list', 'bill_of_lading'],
    ['packages', 'Package count differs between the packing list and the invoice', 'commercial_invoice'],
    ['consignee', 'Consignee name differs between the B/L and the invoice', 'bill_of_lading'],
    ['containers', 'Container number differs on the B/L', 'bill_of_lading'],
    ['hs_code', 'HS code differs between the invoice and the certificate of origin', 'certificate_of_origin'],
  ];
  const days = [-8, -7, -6, -5, -4, -1];
  return Array.from({ length: 19 }, (_, i) => {
    const [field, message, docType] = kinds[i % kinds.length]!;
    const day = days[i % 5]!;
    return {
      kind: 'doc_crosscheck' as const,
      shipment: backgroundRefs[30 + i]!,
      field,
      result: 'fail' as const,
      severity: 'crit' as const,
      status: 'resolved' as const,
      message,
      details: { docType },
      created: when(day, `${String(9 + (i % 7)).padStart(2, '0')}:20`),
      resolved: when(day + 1, '11:00'),
    };
  });
}

// ---------------------------------------------------------------------------------------------------
// Crew tasks

const TASK: Record<string, { action: string; summary: string }> = {
  operations_coordinator: { action: 'message.processed', summary: 'Linked an email to its shipment' },
  documentation_officer: { action: 'document.extracted', summary: 'Read a document' },
  accounts_payable_officer: { action: 'invoice.checked', summary: 'Checked a supplier invoice line by line' },
  customer_service_officer: { action: 'whatsapp.answered', summary: 'Answered a customer on WhatsApp' },
  pricing_officer: { action: 'quote.drafted', summary: 'Drafted a quote' },
  shipment_controller: { action: 'chase.drafted', summary: 'Drafted a document chase' },
  procurement_officer: { action: 'rate_request.drafted', summary: 'Drafted partner rate requests' },
  sales_coordinator: { action: 'followup.drafted', summary: 'Drafted a quote follow-up' },
  chief_of_staff: { action: 'brief.sent', summary: 'Sent the morning brief' },
};

function task(role: CrewRoleKey, offset: AnchorOffset, extra: Partial<SeedTask> = {}): SeedTask {
  return { role, action: TASK[role]!.action, summary: TASK[role]!.summary, at: offset, ...extra };
}

/** Minute of day → offset on a day (canonical clock), with a seconds jitter. */
const onDay = (day: number, minuteOfDay: number, seconds = 0): AnchorOffset => ({
  minutes: day * 1440 + minuteOfDay - (9 * 60 + 46),
  seconds,
});

/**
 * Today's crew tasks (619 since midnight, 571 since 07:00): documents and invoices come from their rows,
 * drafts from the approvals and quotes, emails and the rest from the counts of 09 §1.5.
 */
export function todaysTasks(
  rng: Rng,
  input: {
    documentsExtracted: AnchorOffset[];
    invoicesChecked: AnchorOffset[];
    quotes: SeedQuote[];
    approvals: SeedApproval[];
  },
): SeedTask[] {
  const tasks: SeedTask[] = [];
  // Operations Coordinator: 312 emails linked today, 34 overnight, the 14-email batch at 09:40.
  for (let i = 0; i < 34; i++)
    tasks.push(task('operations_coordinator', onDay(0, 10 + Math.floor((i * 405) / 34), rng.int(0, 59))));
  for (let i = 0; i < 264; i++)
    tasks.push(
      task('operations_coordinator', onDay(0, 7 * 60 + Math.floor((i * 159) / 264), rng.int(0, 59))),
    );
  for (let i = 0; i < 14; i++) tasks.push(task('operations_coordinator', onDay(0, 9 * 60 + 40, i)));
  tasks.push({
    role: 'operations_coordinator',
    action: 'message.batch_linked',
    summary: 'Operations Coordinator linked 14 emails',
    context: '6 shipments updated',
    feed: true,
    at: onDay(0, 9 * 60 + 40, 20),
  });
  // Documentation Officer: one task per document read today.
  for (const offset of input.documentsExtracted)
    tasks.push(task('documentation_officer', offset, { subjectType: 'document' }));
  tasks.push({
    role: 'documentation_officer',
    action: 'check.flagged',
    summary: 'Documentation Officer flagged a weight mismatch',
    context: 'KCS-10342',
    feed: true,
    subjectType: 'shipment',
    subjectRef: 'KCS-10342',
    at: onDay(0, 9 * 60 + 30, 10),
  });
  // Accounts Payable Officer: one task per invoice checked today; the 09:18 posting is a feed entry.
  for (const offset of input.invoicesChecked)
    tasks.push(task('accounts_payable_officer', offset, { subjectType: 'supplier_invoice' }));
  tasks.push({
    role: 'accounts_payable_officer',
    action: 'invoice.batch_posted',
    summary: 'Accounts Payable Officer posted 9 invoices',
    context: 'approved by Reema',
    feed: true,
    at: onDay(0, 9 * 60 + 18, 5),
  });
  // Pricing Officer: one task per quote drafted today (41 s after the request); Q-1194 is in the feed.
  for (const q of input.quotes) {
    if (minutesOf(q.requestReceived) <= -(9 * 60 + 46)) continue;
    const isQ1194 = q.number === 'Q-1194';
    const drafted =
      q.status === 'pending_approval' && q.customer === 'horizon' ? ago(48) : at(q.requestReceived, 41);
    tasks.push(
      task('pricing_officer', drafted, {
        subjectType: 'quote',
        subjectRef: q.number,
        ...(isQ1194
          ? { summary: 'Pricing Officer drafted Q-1194', context: 'Air DXB → FRA', feed: true }
          : {}),
      }),
    );
  }
  // Drafts behind approvals created today.
  const todaysDrafts = input.approvals.filter((a) => minutesOf(a.created) > -(9 * 60 + 46));
  for (const a of todaysDrafts) {
    if (
      a.crewRoleKey === 'shipment_controller' ||
      a.crewRoleKey === 'sales_coordinator' ||
      a.crewRoleKey === 'customer_service_officer'
    ) {
      tasks.push(task(a.crewRoleKey, a.created, { subjectType: 'approval', subjectRef: a.key }));
    }
  }
  // Procurement Officer: the rate request (08:50), its sending (feed, 08:55) and three replies parsed.
  tasks.push(task('procurement_officer', when(0, '08:50')));
  tasks.push({
    role: 'procurement_officer',
    action: 'rate_request.sent',
    summary: 'Procurement Officer requested 4 partner rates',
    context: 'Nairobi door delivery',
    feed: true,
    at: onDay(0, 8 * 60 + 55),
  });
  for (const time of ['09:05', '09:31', '09:44']) {
    tasks.push({
      role: 'procurement_officer',
      action: 'rate_reply.parsed',
      summary: 'Read a partner rate reply',
      at: when(0, time),
    });
  }
  // Chief of Staff: the morning brief at 07:30 (in the feed).
  tasks.push({
    role: 'chief_of_staff',
    action: 'brief.sent',
    summary: 'Chief of Staff sent the morning brief',
    context: 'WhatsApp to owner',
    feed: true,
    at: when(0, '07:30'),
  });
  return tasks;
}

const HISTORY_ROLES: CrewRoleKey[] = [
  'operations_coordinator',
  'documentation_officer',
  'accounts_payable_officer',
  'customer_service_officer',
  'pricing_officer',
  'shipment_controller',
  'procurement_officer',
  'sales_coordinator',
];

/** Week 43 (Mon 19 – Sun 25 Oct, 09 §1.5 Reports): tasks per day, and per crew member (Chief of Staff apart). */
const WEEK43_DAYS = [612, 571, 598, 640, 452, 389, 150];
const WEEK43_CREW = [1840, 864, 212, 196, 94, 80, 50, 68];

/** Integer matrix with exact row and column sums, close to proportional (controlled rounding). */
export function allocate(rows: number[], cols: number[]): number[][] {
  const total = rows.reduce((a, b) => a + b, 0);
  const exact = rows.map((r) => cols.map((c) => (r * c) / total));
  const m = exact.map((row) => row.map(Math.floor));
  const rowDef = rows.map((r, i) => r - m[i]!.reduce((a, b) => a + b, 0));
  const colDef = cols.map((c, j) => c - m.reduce((a, row) => a + row[j]!, 0));
  for (;;) {
    let best: [number, number] | null = null;
    let bestFrac = -1;
    for (let i = 0; i < rows.length; i++) {
      for (let j = 0; j < cols.length; j++) {
        if (rowDef[i]! > 0 && colDef[j]! > 0) {
          const frac = exact[i]![j]! - m[i]![j]!;
          if (frac > bestFrac) {
            bestFrac = frac;
            best = [i, j];
          }
        }
      }
    }
    if (!best) break;
    const [i, j] = best;
    m[i]![j]!++;
    rowDef[i]!--;
    colDef[j]!--;
  }
  return m;
}

/** Splits `total` in proportion to `weights` (largest remainder, exact sum). */
export function split(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  const order = exact.map((e, i) => [e - out[i]!, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const remaining = total - out.reduce((a, b) => a + b, 0);
  for (let k = 0; k < remaining; k++) out[order[k]![1]]!++;
  return out;
}

/** Spread `count` minutes over a day: about 8 % overnight, most in working hours, some in the evening. */
function dayMinutes(rng: Rng, count: number): number[] {
  return Array.from({ length: count }, () => {
    const r = rng.next();
    if (r < 0.08) return rng.int(0, 7 * 60 - 1);
    if (r < 0.85) return rng.int(7 * 60, 18 * 60);
    return rng.int(18 * 60 + 1, 23 * 60 + 59);
  });
}

/**
 * Crew tasks from 1 September to yesterday. Week 43 matches the Reports figures exactly; on its Tuesday
 * (20 Oct) 510 of the 571 tasks fall between 07:00 and 09:46, the comparison for "+12% vs last Tuesday".
 */
export function historyTasks(rng: Rng): SeedTask[] {
  const tasks: SeedTask[] = [];
  const firstDay = -56; // Tue 1 Sep at the canonical anchor
  for (let day = firstDay; day <= -1; day++) {
    const weekday = (((day % 7) + 7 + 1) % 7) as number; // 0 = Mon … 6 = Sun (day 0 is a Tuesday)
    const inWeek43 = day >= -8 && day <= -2;
    // Chief of Staff: the brief every day at 07:30, the weekly report on Mondays at 06:00.
    tasks.push({ ...task('chief_of_staff', onDay(day, 7 * 60 + 30)) });
    if (weekday === 0)
      tasks.push({
        role: 'chief_of_staff',
        action: 'report.composed',
        summary: 'Composed the weekly report',
        at: onDay(day, 6 * 60),
      });
    const cosCount = weekday === 0 ? 2 : 1;
    let perRole: number[];
    if (inWeek43) {
      const matrix = allocate(
        WEEK43_DAYS.map((d, i) => d - (i === 0 ? 2 : 1)),
        WEEK43_CREW,
      );
      perRole = matrix[day + 8]!;
    } else {
      const total = weekday <= 4 ? rng.int(540, 660) : weekday === 5 ? rng.int(330, 420) : rng.int(120, 190);
      perRole = split(total - cosCount, WEEK43_CREW);
    }
    const isLastTuesday = day === -7;
    HISTORY_ROLES.forEach((role, r) => {
      const count = perRole[r]!;
      const minutes = dayMinutes(rng, count);
      minutes.forEach((minute) => tasks.push(task(role, onDay(day, minute, rng.int(0, 59)))));
    });
    if (isLastTuesday) placeLastTuesday(rng, tasks, day);
  }
  return tasks;
}

/** Moves Tuesday 20 Oct's tasks so exactly 510 fall in 07:00–09:46 (the brief at 07:30 is one of them). */
function placeLastTuesday(rng: Rng, tasks: SeedTask[], day: number) {
  const ofDay = tasks.filter((t) => Math.floor((minutesOf(t.at) + 9 * 60 + 46) / 1440) === day);
  const windowStart = 7 * 60;
  const windowEnd = 9 * 60 + 46;
  const brief = ofDay.find((t) => t.action === 'brief.sent')!;
  const others = ofDay.filter((t) => t !== brief);
  others.forEach((t, i) => {
    const inWindow = i < 509;
    const minute = inWindow
      ? windowStart + Math.floor((i * (windowEnd - windowStart)) / 509)
      : windowEnd + 1 + rng.int(0, 14 * 60 - 1 - windowEnd);
    t.at = onDay(day, Math.min(minute, 23 * 60 + 59), inWindow ? rng.int(0, 59) : 0);
  });
}
