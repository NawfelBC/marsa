import { at, CANONICAL_ANCHOR, type AnchorOffset } from '@marsa/core/anchor';
import { containerCheckDigit } from '@marsa/core/refs';
import { dormantCustomer, lostVolume, topCustomers, usuallyShipsText } from '@marsa/core/sales';
import { ACTIVE_STAGES, STAGE_LABELS } from '@marsa/core/shipments';
import type { ShipmentStage } from '@marsa/core/enums';
import { ALL_DEMO_ORGANIZATIONS, BACKGROUND_CUSTOMER_KEYS } from './organizations';
import type { Rng } from './rng';
import { minutesOf, wallClock, when } from './time';
import type {
  SeedApproval,
  SeedChat,
  SeedCheckin,
  SeedCustomerInvoice,
  SeedMemory,
  SeedShipment,
} from './types';

// The customer side of the demo (09 §1.5–1.6): the history behind the three customers gone quiet and
// their drafted check-ins, today's 38 WhatsApp chats, the receivables, and what the crew has learnt.

/** Al Fajr, Oasis and Pearl stopped shipping (09 §1.5 Quotes "Customers gone quiet"). */
export const QUIET_CUSTOMERS = ['al_fajr', 'oasis', 'pearl'] as const;

const DAY = 1440;
const orgOf = (key: string) => ALL_DEMO_ORGANIZATIONS.find((o) => o.key === key)!;

interface QuietPlan {
  customer: (typeof QUIET_CUSTOMERS)[number];
  shipments: number;
  everyDays: number;
  lastDaysAgo: number;
  mode: 'sea_fcl' | 'air';
  containers: (i: number) => number;
  origin: [string, string];
  destination: [string, string];
  shipper: string;
  commodity: string;
}

// Al Fajr: 24 FCL imports (1 or 2 containers) a week apart, so 4 shipments and 6 containers a month and
// the most volume of the regular customers (high). Oasis: 21 air imports (3.5 a month, "4 a month",
// medium). Pearl: 12 single containers (2 a month, medium).
const QUIET: QuietPlan[] = [
  {
    customer: 'al_fajr',
    shipments: 24,
    everyDays: 7.5,
    lastDaysAgo: 58,
    mode: 'sea_fcl',
    containers: (i) => (i % 2 === 0 ? 1 : 2),
    origin: ['CNSHA', 'Shanghai'],
    destination: ['AEJEA', 'Jebel Ali'],
    shipper: 'o_qingdaosteelmarkltd',
    commodity: 'Ceramic tiles and fittings',
  },
  {
    customer: 'oasis',
    shipments: 21,
    everyDays: 8.7,
    lastDaysAgo: 41,
    mode: 'air',
    containers: () => 0,
    origin: ['DEFRA', 'Frankfurt'],
    destination: ['AEDXB', 'Dubai'],
    shipper: 'o_hamburgprecisiontool',
    commodity: 'Medical consumables',
  },
  {
    customer: 'pearl',
    shipments: 12,
    everyDays: 15,
    lastDaysAgo: 37,
    mode: 'sea_fcl',
    containers: () => 1,
    origin: ['CNNGB', 'Ningbo'],
    destination: ['AEJEA', 'Jebel Ali'],
    shipper: 'o_ningboorientalfurnit',
    commodity: 'Furniture',
  },
];

const pad = (n: number, w: number) => String(n).padStart(w, '0');
const container = (owner: string, serial: number) => {
  const base = `${owner}${pad(serial % 1_000_000, 6)}`;
  return `${base}${containerCheckDigit(base)}`;
};

/** The closed shipments behind each quiet customer's rhythm (booked before 09:46, so whole days ago). */
export function quietHistory(): SeedShipment[] {
  const out: SeedShipment[] = [];
  let ref = 9801;
  for (const plan of QUIET) {
    const shipper = ALL_DEMO_ORGANIZATIONS.some((o) => o.key === plan.shipper) ? plan.shipper : undefined;
    for (let i = 0; i < plan.shipments; i++) {
      const bookedMinutes = -Math.round((plan.lastDaysAgo + i * plan.everyDays) * DAY) - 76;
      const booked: AnchorOffset = { minutes: bookedMinutes };
      const transit = plan.mode === 'air' ? 2 : 18;
      const etd: AnchorOffset = { minutes: bookedMinutes + 4 * DAY };
      const eta: AnchorOffset = { minutes: bookedMinutes + (4 + transit) * DAY };
      const containers = Array.from({ length: plan.containers(i) }, (_, c) => ({
        number: container('MSCU', 410_000 + ref * 3 + c),
        type: '40HC',
      }));
      out.push({
        ref: `KCS-0${ref++}`,
        mode: plan.mode,
        direction: 'import',
        stage: 'closed',
        statusFlag: 'ok',
        customer: plan.customer,
        ...(shipper ? { shipper } : {}),
        consignee: plan.customer,
        origin: plan.origin,
        destination: plan.destination,
        booked,
        etd,
        atd: etd,
        eta,
        ata: eta,
        closed: { minutes: minutesOf(eta) + 6 * DAY },
        containers,
        ...(plan.mode === 'air' ? { awbNo: `176-${pad(5_100_000 + ref, 7)}${(5_100_000 + ref) % 7}` } : {}),
        commodity: plan.commodity,
        pieces: plan.mode === 'air' ? 12 + (i % 9) : 40 + i,
        grossWeightKg: plan.mode === 'air' ? 380 + (i % 7) * 45 : 18_000 + (i % 5) * 1_200,
        isInsured: false,
        isHazardous: false,
        isRegulated: plan.customer === 'oasis',
        weBookedMainFreight: true,
        requirements: [],
        otherDocuments: [],
        events: [],
        messages: [],
      });
    }
  }
  return out;
}

const UNIT: Record<string, string> = {
  sea_fcl: 'container',
  sea_lcl: 'LCL shipment',
  air: 'air shipment',
  road: 'truck',
};

const FIRST_LINE: Record<'en' | 'ar', (name: string) => string> = {
  en: (name) => `Dear ${name},`,
  ar: (name) => `${name} المحترم،`,
};

function checkinDraft(customer: string, usualLane: string | null) {
  const org = orgOf(customer);
  const contact = org.contacts?.[0];
  const language = org.preferredLanguage === 'ar' ? 'ar' : 'en';
  const name = contact?.salutation ?? contact?.name ?? `${org.name} team`;
  // In Arabic the English place names are isolated (LRI … PDI) so the arrow and brackets keep their order.
  const lane = usualLane ? (language === 'ar' ? ` (\u2066${usualLane}\u2069)` : ` (${usualLane})`) : '';
  const body =
    language === 'ar'
      ? [
          FIRST_LINE.ar(name),
          '',
          `مرّت بضعة أسابيع منذ آخر شحنة لكم معنا${lane}. هل لديكم شحنات قادمة يمكننا مساعدتكم بها؟ يسعدنا إرسال عرض سعر في نفس اليوم.`,
          '',
          'مع أطيب التحيات،',
          'فيصل رحمن',
          'Kanzara Cargo Services',
        ]
      : [
          FIRST_LINE.en(name),
          '',
          `It has been a few weeks since your last shipment with us${lane}. Is anything coming up that we can help with? We can send a quote the same day.`,
          '',
          'Best regards,',
          'Faisal Rahman',
          'Kanzara Cargo Services',
        ];
  return {
    subject: language === 'ar' ? 'تحية من Kanzara Cargo Services' : 'Checking in from Kanzara Cargo Services',
    body: body.join('\n'),
    language: language as 'en' | 'ar',
    to: contact?.email ?? null,
  };
}

/**
 * The Monday scan's result (02 §3.8), computed with the same rules the Sales Coordinator applies
 * (core `dormantCustomer`, `lostVolume`, `usuallyShipsText`, `topCustomers` by invoiced revenue) over
 * every seeded shipment and invoice, so the check-ins agree with the data behind them.
 */
export function quietCheckins(shipments: SeedShipment[], invoices: SeedCustomerInvoice[]): SeedCheckin[] {
  const now = at(CANONICAL_ANCHOR, { minutes: 0 });
  const rules = { minShipmentsPerMonth: 2, gapMultiplier: 2, minGapDays: 30 };
  const byCustomer = new Map<string, SeedShipment[]>();
  for (const s of shipments) {
    if (!s.booked || s.stage === 'cancelled') continue;
    byCustomer.set(s.customer, [...(byCustomer.get(s.customer) ?? []), s]);
  }
  const verdicts = [...byCustomer.entries()].map(([customer, rows]) => ({
    customer,
    rows,
    v: dormantCustomer(
      rows.map((r) => at(CANONICAL_ANCHOR, r.booked!)),
      now,
      rules,
    ),
  }));
  const revenue = new Map<string, number>();
  for (const i of invoices) revenue.set(i.customer, (revenue.get(i.customer) ?? 0) + i.totalMinor);
  const top = topCustomers(
    revenue,
    verdicts.filter((x) => x.v.regular).map((x) => ({ id: x.customer, perMonth: x.v.perMonth })),
  );
  const out: SeedCheckin[] = [];
  for (const { customer, rows, v } of verdicts) {
    if (!v.quiet || v.daysSinceLast === null) continue;
    const sorted = [...rows].sort((a, b) => minutesOf(b.booked!) - minutesOf(a.booked!));
    const last = sorted[0]!;
    const inRhythm = sorted.filter((r) => minutesOf(r.booked!) > minutesOf(last.booked!) - 182.5 * DAY);
    const modes = new Map<string, number>();
    for (const r of inRhythm) modes.set(r.mode, (modes.get(r.mode) ?? 0) + 1);
    const mode = [...modes.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const perMonth =
      mode === 'sea_fcl'
        ? inRhythm
            .filter((r) => r.mode === 'sea_fcl')
            .reduce((n, r) => n + Math.max(1, r.containers.length), 0) / 6
        : v.perMonth;
    const lanes = new Map<string, number>();
    for (const r of inRhythm) {
      const lane = `${r.origin[1]} → ${r.destination[1]}`;
      lanes.set(lane, (lanes.get(lane) ?? 0) + 1);
    }
    const [lane, laneCount] = [...lanes.entries()].sort((a, b) => b[1] - a[1])[0]!;
    const usualLane = laneCount * 2 >= inRhythm.length ? lane : null;
    out.push({
      organization: customer,
      perMonth: Math.round(perMonth * 100) / 100,
      usually: usuallyShipsText(perMonth, UNIT[mode] ?? 'shipment'),
      usualLane,
      lastShipment: last.booked!,
      daysSinceLast: v.daysSinceLast,
      lostVolume: lostVolume(v.perMonth, top.has(customer)),
      draft: checkinDraft(customer, usualLane),
      // Drafted by Monday's scan (customers.dormant_scan, 05:35).
      created: when(-1, '05:35'),
    });
  }
  return out.sort((a, b) => b.perMonth - a.perMonth);
}

// ---------------------------------------------------------------------------------------------------
// WhatsApp chats today

const STAGE_AR: Partial<Record<ShipmentStage, string>> = {
  booked: 'تم حجزها',
  documents_pending: 'قيد تجهيز المستندات',
  in_transit: 'في الطريق',
  arrived: 'وصلت',
  customs: 'في التخليص الجمركي',
  delivered: 'تم تسليمها',
};

const QUESTIONS_EN = [
  (ref: string) => `Hi, any update on ${ref}?`,
  (ref: string) => `Where is my shipment ${ref}?`,
  (ref: string) => `Good morning, when will ${ref} arrive?`,
  (ref: string) => `Hello, what is the status of ${ref} please?`,
];

const HANDOVER_EN = [
  'The truck was late again yesterday. I need to speak to someone today.',
  'Please call me, I have a problem with the last invoice.',
  'I want to talk to Faisal about our contract rates.',
  'Your driver left without the signed delivery note. Who can help?',
];

const HOLDING_EN = 'Thank you for your message. A colleague will get back to you shortly.';
const HOLDING_AR = 'شكراً لرسالتكم. سيتواصل معكم أحد زملائنا قريباً.';

/**
 * The 38 conversations behind today's executed `send_whatsapp` approvals (chat-0 … chat-37): a status
 * question about one of the customer's own shipments, answered from its stage; four handed to staff.
 */
export function whatsappChats(shipments: SeedShipment[], approvals: SeedApproval[]): SeedChat[] {
  const quiet = new Set<string>(QUIET_CUSTOMERS);
  const people = BACKGROUND_CUSTOMER_KEYS.filter((k) => !quiet.has(k)).flatMap((key) =>
    (orgOf(key).contacts ?? [])
      .filter((c) => c.whatsappPhone)
      .map((c) => ({ key, name: c.name, phone: c.whatsappPhone! })),
  );
  // Primary contacts first, then the second contacts, so the busiest customers are spread out.
  const ordered = [
    ...people.filter((p, i) => people.findIndex((q) => q.key === p.key) === i),
    ...people.filter((p, i) => people.findIndex((q) => q.key === p.key) !== i),
  ];
  const chats = approvals.filter((a) => a.key.startsWith('chat-'));
  if (ordered.length < chats.length) throw new Error('Not enough WhatsApp contacts for the chats');
  return chats.map((approval, i) => {
    const person = ordered[i]!;
    const own = shipments.filter((s) => s.customer === person.key && ACTIVE_STAGES.includes(s.stage));
    const shipment = own[i % Math.max(1, own.length)];
    const handedOver = i % 10 === 4;
    const arabic = !handedOver && i % 9 === 2;
    const first = person.name.split(' ')[0]!;
    let question: string;
    let reply: string;
    if (handedOver) {
      question = HANDOVER_EN[Math.floor(i / 10) % HANDOVER_EN.length]!;
      reply = HOLDING_EN;
    } else if (!shipment) {
      question = arabic ? 'متى تغلقون اليوم؟' : 'What time do you close today?';
      reply = arabic
        ? 'نعمل اليوم حتى الساعة 18:00. أوقات العمل من الاثنين إلى الجمعة، 08:00 إلى 18:00.'
        : 'We are open until 18:00 today. Our hours are Monday to Friday, 08:00 to 18:00.';
    } else if (arabic) {
      question = `مرحبا، وين وصلت الشحنة ${shipment.ref}؟`;
      reply = `مرحباً ${first}، الشحنة ${shipment.ref} ${STAGE_AR[shipment.stage] ?? 'قيد المتابعة'}.`;
    } else {
      question = QUESTIONS_EN[i % QUESTIONS_EN.length]!(shipment.ref);
      reply = `Good morning ${first}, ${shipment.ref} (${shipment.origin[1]} → ${shipment.destination[1]}) is ${STAGE_LABELS[shipment.stage].toLowerCase()}.`;
    }
    const received: AnchorOffset = { minutes: minutesOf(approval.created), seconds: -30 };
    return {
      approvalKey: approval.key,
      organization: person.key,
      contactName: person.name,
      phone: person.phone,
      language: arabic ? 'ar' : 'en',
      received,
      question,
      reply: arabic && handedOver ? HOLDING_AR : reply,
      sent: approval.decided!,
      handedOver,
    };
  });
}

// ---------------------------------------------------------------------------------------------------
// Receivables

/**
 * ~450 invoices to customers over 120 days (09 §1.6): paid once due unless chosen as one of the 40
 * overdue (3 more are disputed), open when not yet due. Quiet customers' last invoices are older.
 */
export function customerInvoices(rng: Rng): SeedCustomerInvoice[] {
  const customers = BACKGROUND_CUSTOMER_KEYS;
  const quiet = new Set<string>(QUIET_CUSTOMERS);
  const drafts = Array.from({ length: 452 }, (_, i) => {
    const customer = customers[i % customers.length]!;
    const terms = orgOf(customer).paymentTermsDays ?? 30;
    const issuedDay = quiet.has(customer) ? -rng.int(45, 120) : -rng.int(1, 120);
    // Smaller accounts get smaller invoices: Oasis ships small air consignments, Pearl one container
    // at a time.
    const scale = customer === 'oasis' ? 0.4 : customer === 'pearl' ? 0.6 : 1;
    const totalMinor = Math.round(rng.int(15, 480) * scale) * 10_000 + rng.int(0, 9) * 1_000;
    return { customer, terms, issuedDay, totalMinor, pastDue: issuedDay + terms < 0 };
  });
  drafts.sort((a, b) => a.issuedDay - b.issuedDay);
  const pastDue = drafts.filter((d) => d.pastDue && !quiet.has(d.customer));
  const unpaid = new Set(rng.shuffle(pastDue).slice(0, 43));
  const disputed = new Set([...unpaid].slice(0, 3));
  const generated: SeedCustomerInvoice[] = drafts.map((d, i) => {
    const status: SeedCustomerInvoice['status'] = disputed.has(d)
      ? 'disputed'
      : unpaid.has(d)
        ? 'overdue'
        : d.pastDue
          ? 'paid'
          : i % 11 === 0
            ? 'partially_paid'
            : 'open';
    const balanceMinor =
      status === 'paid'
        ? 0
        : status === 'partially_paid'
          ? Math.round(d.totalMinor / 200) * 100
          : d.totalMinor;
    return {
      number: `KCS-INV-${26001 + i}`,
      customer: d.customer,
      issued: when(d.issuedDay, '10:00'),
      dueDays: d.terms,
      currency: 'AED',
      totalMinor: d.totalMinor,
      balanceMinor,
      status,
    };
  });
  // KCS-10305 (02 §3.10 acceptance): Al Noor billed for the haulage and the gate pass as quoted
  // (Q-1101); the AED 600 of port waiting time on Gulf Line's INV-20931 was never billed.
  generated.push({
    number: 'KCS-INV-26453',
    customer: 'al_noor',
    shipment: 'KCS-10305',
    issued: when(-6, '10:00'),
    dueDays: 45,
    currency: 'AED',
    totalMinor: 295_000,
    balanceMinor: 295_000,
    status: 'open',
    lines: [
      { description: 'Haulage Jebel Ali → Al Quoz', chargeCode: 'TRANSPORT_LOCAL', amountMinor: 276_000 },
      { description: 'Port gate pass', chargeCode: 'PORT_FEES', amountMinor: 19_000 },
    ],
  });
  return withReminders(generated);
}

/** The Credit Controller's default cadence (rules `collections.cadenceDaysOverdue`). */
const REMINDER_STEPS = [3, 10, 20];
/** The first working day on or after a day offset (day 0 is a Tuesday). */
const onWorkday = (day: number) => {
  let d = day;
  while ([0, 6].includes((((2 + d) % 7) + 7) % 7)) d++;
  return d;
};

/**
 * The reminders sent before today (02 §3.11), so the Credit Controller has a history to show: every
 * overdue or disputed invoice got one per cadence step it has passed, and every fourth invoice due in
 * the last six weeks was paid two days after its first reminder.
 */
function withReminders(invoices: SeedCustomerInvoice[]): SeedCustomerInvoice[] {
  let latePayers = 0;
  return invoices.map((inv) => {
    const due = wallClock(inv.issued).day + inv.dueDays;
    if (inv.status === 'overdue' || inv.status === 'disputed') {
      const passed = REMINDER_STEPS.filter((step) => due + step < 0);
      if (passed.length === 0) return inv;
      const last = Math.min(onWorkday(due + passed[passed.length - 1]!), -1);
      return { ...inv, reminders: { count: passed.length, last: when(last, '09:30') } };
    }
    if (inv.status !== 'paid' || due < -42 || due > -8 || latePayers++ % 4 !== 0) return inv;
    const reminded = onWorkday(due + REMINDER_STEPS[0]!);
    return {
      ...inv,
      reminders: { count: 1, last: when(reminded, '09:30') },
      paid: when(Math.min(onWorkday(reminded + 2), -1), '14:00'),
    };
  });
}

// ---------------------------------------------------------------------------------------------------
// Memory

const rule = (
  crewRoleKey: SeedMemory['crewRoleKey'],
  promptKey: string,
  title: string,
  instruction: string,
  extra: Partial<SeedMemory>,
): SeedMemory => ({
  crewRoleKey,
  promptKey,
  kind: 'rule',
  title,
  instruction,
  created: when(-20, '10:00'),
  useCount: 0,
  ...extra,
});

const example = (
  crewRoleKey: SeedMemory['crewRoleKey'],
  promptKey: string,
  title: string,
  before: string,
  after: string,
  daysAgo: number,
  useCount: number,
): SeedMemory => ({
  crewRoleKey,
  promptKey,
  kind: 'example',
  title,
  before,
  after,
  created: when(-daysAgo, '11:20'),
  useCount,
});

/**
 * ~25 memory items (09 §1.5 Pricing Officer page, §1.6): the four Pricing Officer rules (wording only,
 * never prices, D3), a few customer rules for other crew members, and examples from edited drafts.
 */
export function memoryItems(): SeedMemory[] {
  return [
    rule(
      'pricing_officer',
      'quote.draft_reply',
      'Put the cheapest option first for Al Majid Trading',
      'List the options cheapest first in quotes to Al Majid Trading.',
      {
        organization: 'al_majid',
        action: { optionOrder: 'cheapest_first' },
        evidence: 'Your team reordered options on 3 of their last 4 quotes',
        created: when(-1, '18:10'),
        confirmedBy: null,
      },
    ),
    rule(
      'pricing_officer',
      'quote.draft_reply',
      "Address Al Majid Trading contacts as 'Mr. Hassan' and sign quotes from Faisal",
      'Address the contact as "Mr. Hassan" and sign the quote from Faisal Rahman.',
      { organization: 'al_majid', created: when(-18, '11:05'), confirmedBy: 'faisal', useCount: 14 },
    ),
    rule(
      'pricing_officer',
      'quote.draft_reply',
      "Write 'all-in' next to every price",
      'Write "all-in" next to every price in the reply.',
      { created: when(-21, '15:40'), confirmedBy: 'reema', useCount: 231 },
    ),
    rule(
      'pricing_officer',
      'quote.draft_reply',
      'Saudi road quotes: mention 1–2 days for Batha border clearance in the reply',
      'For road quotes into Saudi Arabia, mention that Batha border clearance adds 1–2 days.',
      { created: when(-25, '09:30'), confirmedBy: 'faisal', useCount: 19 },
    ),
    rule(
      'customer_service_officer',
      'concierge.reply',
      'Answer Al Fajr Building Materials in Arabic',
      'Reply to Al Fajr Building Materials in Arabic, formally.',
      { organization: 'al_fajr', created: when(-40, '12:00'), confirmedBy: 'faisal', useCount: 6 },
    ),
    rule(
      'shipment_controller',
      'chase.draft',
      'Oasis Medical Supplies: remind shippers that documents must be legalised',
      'In chases for Oasis Medical Supplies shipments, remind the shipper that documents must be legalised.',
      { organization: 'oasis', created: when(-33, '14:15'), confirmedBy: 'imran', useCount: 9 },
    ),
    example(
      'pricing_officer',
      'quote.draft_reply',
      'Shorter opening line',
      'Dear Mr. Hassan, thank you very much for your kind request, please find our offer below.',
      'Dear Mr. Hassan, thank you for your request. Our offer is below.',
      3,
      4,
    ),
    example(
      'pricing_officer',
      'quote.draft_reply',
      'Transit time stated per option',
      'Option A: AED 6,692 all-in.',
      'Option A: AED 6,692 all-in, 1 day transit.',
      5,
      6,
    ),
    example(
      'pricing_officer',
      'quote.draft_reply',
      'Validity in the closing line',
      'We look forward to your confirmation.',
      'Rates are valid until the date shown. We look forward to your confirmation.',
      9,
      3,
    ),
    example(
      'pricing_officer',
      'quote.draft_question',
      'Ask for dimensions and weight together',
      'Could you share the weight?',
      'Could you share the gross weight and the dimensions of each piece?',
      12,
      5,
    ),
    example(
      'shipment_controller',
      'chase.draft',
      'Firm date in the first chase',
      'Please send the commercial invoice at your earliest convenience.',
      'Please send the commercial invoice by Thursday so we can file the declaration.',
      2,
      7,
    ),
    example(
      'shipment_controller',
      'chase.draft',
      'Name the document and the shipment',
      'We are still missing a document.',
      'We are still missing the packing list for KCS-10318.',
      6,
      5,
    ),
    example(
      'shipment_controller',
      'chase.draft',
      'Polite second chase to China',
      'Second reminder: send the document now.',
      'A friendly reminder about the commercial invoice. Thank you for your help.',
      11,
      4,
    ),
    example(
      'sales_coordinator',
      'followup.draft',
      'Offer to adjust the routing',
      'Just checking whether you had a chance to look at our quote.',
      'Just checking whether you had a chance to look at our quote. Happy to look at another routing if the transit time matters more.',
      4,
      3,
    ),
    example(
      'sales_coordinator',
      'followup.draft',
      'No pressure in the second follow-up',
      'Please confirm the booking today.',
      'If the shipment moved to a later date, let us know and we will keep the rate for you.',
      8,
      2,
    ),
    example(
      'customer_service_officer',
      'concierge.reply',
      'Greet by first name',
      'Dear customer, your shipment is in transit.',
      'Good morning Daniel, your shipment is in transit.',
      1,
      12,
    ),
    example(
      'customer_service_officer',
      'concierge.reply',
      'Give the route with the ref',
      'KCS-10301 is in transit.',
      'KCS-10301 (Santos → Jebel Ali) is in transit.',
      3,
      9,
    ),
    example(
      'customer_service_officer',
      'concierge.reply',
      'Shorter Arabic replies',
      'مرحباً، نود إعلامكم بأن الشحنة الخاصة بكم ما زالت في الطريق حسب آخر تحديث لدينا.',
      'مرحباً، الشحنة في الطريق.',
      7,
      4,
    ),
    example(
      'accounts_payable_officer',
      'invoice.draft_supplier_query',
      'Quote the line that differs',
      'There is a difference on your invoice.',
      'Line 3 (waiting time, AED 600) is not in the agreed quote Q-1101.',
      5,
      3,
    ),
    example(
      'accounts_payable_officer',
      'invoice.draft_supplier_query',
      'Ask for a credit note, not a new invoice',
      'Please send a corrected invoice.',
      'Please send a credit note for the difference.',
      13,
      2,
    ),
    example(
      'procurement_officer',
      'rates.draft_request',
      'Ask for free days at destination',
      'Please quote your best rate.',
      'Please quote your best rate, with free days at destination.',
      6,
      4,
    ),
    example(
      'procurement_officer',
      'rates.draft_request',
      'Deadline in the subject',
      'Rate request: Jebel Ali to Nairobi',
      'Rate request: Jebel Ali to Nairobi, reply by 14:00',
      10,
      3,
    ),
    example(
      'chief_of_staff',
      'brief.write',
      'Decisions before figures',
      'Yesterday: 41 shipments moved. Decisions: 3.',
      'Three decisions are waiting for you. Yesterday: 41 shipments moved.',
      14,
      8,
    ),
    example(
      'documentation_officer',
      'mismatch.draft_correction',
      'Mention the field that differs',
      'The B/L does not match the packing list.',
      'The gross weight on the draft B/L (12,480 kg) differs from the packing list (12,840 kg).',
      4,
      5,
    ),
    example(
      'operations_coordinator',
      'message.classify',
      'Booking confirmations from MSC are operations mail',
      'other',
      'operations',
      16,
      11,
    ),
  ];
}
