import { onMeridian } from './advisories';
import { backgroundRateRequests, markManualRelinks, markRecoveredAfterChase } from './crew-facts';
import type { AnchorOffset } from '@marsa/core/anchor';
import type { ShipmentStage } from '@marsa/core/enums';
import { ACTIVE_STAGES } from '@marsa/core/shipments';
import {
  crossChecks,
  customerHistory,
  decidedApprovals,
  historyTasks,
  horizonRateRequest,
  pendingApprovals,
  referencedQuotes,
  supplierInvoices,
  todaysQuotes,
  todaysTasks,
} from './activity';
import { ALL_DEMO_ORGANIZATIONS } from './organizations';
import { contactRfq } from './supplier-contacts';
import { approvalHistory } from './approval-history';
import { backgroundShipments } from './background';
import { addTracking } from './tracking';
import { demoTraces } from './traces';
import { addBodies } from './bodies';
import { addBackgroundEmails } from './emails';
import { customerInvoices, memoryItems, quietCheckins, quietHistory, whatsappChats } from './customers';
import { invoiceHistory } from './invoice-history';
import { quoteHistory } from './quote-history';
import { canonicalShipments } from './canonical';
import { createRng, type Rng } from './rng';
import { minutesOf, wallClock, when } from './time';
import type { DemoDataset, SeedDocument, SeedShipment } from './types';

// Assembles the demo dataset and tunes the background so every fixed point of 09 §1.5 that the M2
// screens show holds by construction. `seed:verify` then recomputes them from the database.

/** The canonical values the seed must reproduce at the canonical anchor (09 §1.5). */
export const DEMO_CANONICAL = {
  missionControl: {
    tasksSinceWorkdayStart: 571,
    tasksSameWindowLastWeek: 510,
    tasksDeltaPercent: 12,
    crewHired: 9,
    crewWorking: 8,
    approvedWithoutEditsPercent: 86,
    quoteRequests: 23,
    medianFirstReplySeconds: 720,
    answeredWithin30: 17,
    checkedDocuments: 186,
    checkedInvoices: 41,
    mismatches: 4,
    moneyFlaggedMinor: 312_000,
    moneyFlaggedInvoices: 2,
    /** Approvals Faisal (manager) can decide. */
    pendingForFaisal: 7,
    activity: [
      'Pricing Officer drafted Q-1194',
      'Operations Coordinator linked 14 emails',
      'Documentation Officer flagged a weight mismatch',
      'Accounts Payable Officer posted 9 invoices',
      'Procurement Officer requested 4 partner rates',
      'Chief of Staff sent the morning brief',
    ],
    waitingForDecision: [
      'Quote ready: Air DXB → FRA',
      'Weight mismatch on draft B/L',
      "Invoice total doesn't match lines",
      'Chase: commercial invoice missing',
      'VAT check: tax number missing',
    ],
    needingAttention: ['KCS-10318', 'KCS-10342', 'KCS-10377', 'KCS-10291'],
  },
  shipments: {
    active: 142,
    arriving: { total: 38, sea: 21, air: 14, road: 3 },
    departing: 29,
    documentsCompletePercent: 91,
    needAttention: { total: 4, missingDocuments: 2, mismatches: 2 },
    firstPage: [
      'KCS-10318',
      'KCS-10342',
      'KCS-10377',
      'KCS-10291',
      'KCS-10301',
      'KCS-10310',
      'KCS-10322',
      'KCS-10330',
      'KCS-10336',
      'KCS-10341',
    ],
  },
  detail: {
    ref: 'KCS-10318',
    documents: { received: 5, required: 7 },
    emails: 23,
    billedMinor: 1_425_000,
    costMinor: 1_198_000,
  },
  closed: 60,
  /** The live brief's "Yesterday" block at the demo moment (09 §1.5 Owner brief): today's figures so far. */
  briefToday: { shipmentsMoved: 41, delivered: 3, quotesWon: 6, wonValueMinor: 1_840_000 },
  invoices: {
    /** October to the anchor (the Invoices screen's KPIs, D14 money flagged, VAT at risk apart). */
    month: {
      checked: 412,
      suppliers: 63,
      posted: 389,
      flagged: 23,
      flaggedByCategory: { totals: 9, vat: 6, duplicate: 5, above_quote: 3 },
      moneyFlaggedMinor: 1_864_000,
      vatAtRiskMinor: 141_200,
    },
    previousMonthChecked: 380,
    needsReview: ['INV-20931', 'INV-5521', 'INV-77318', 'AEJEA-55120'],
    readyToPost: { count: 14, totalMinor: 6_120_400 },
  },
} as const;

type Family = 'sea' | 'air' | 'road';
const familyOf = (s: Pick<SeedShipment, 'mode'>): Family =>
  s.mode === 'air' ? 'air' : s.mode === 'road' ? 'road' : 'sea';
const isActive = (s: SeedShipment) => ACTIVE_STAGES.includes(s.stage);
const inWeek = (o: AnchorOffset | undefined) => {
  if (!o) return false;
  const { day } = wallClock(o);
  return day >= -1 && day <= 5;
};

export function arrivalsAndDepartures(shipments: SeedShipment[]) {
  const active = shipments.filter(isActive);
  const arriving = { sea: 0, air: 0, road: 0 };
  for (const s of active) if (inWeek(s.eta)) arriving[familyOf(s)]++;
  return { arriving, departing: active.filter((s) => inWeek(s.etd)).length };
}

export function documentsComplete(shipments: SeedShipment[]) {
  const reqs = shipments.filter(isActive).flatMap((s) => s.requirements.filter((r) => r.status !== 'waived'));
  const received = reqs.filter((r) => r.status === 'received' || r.status === 'verified').length;
  return { received, required: reqs.length, percent: Math.round((received / reqs.length) * 100) };
}

/** Every document of the dataset with its shipment (requirement documents and other documents). */
export function allDocuments(
  shipments: SeedShipment[],
): Array<{ shipment: SeedShipment; document: SeedDocument }> {
  return shipments.flatMap((shipment) => [
    ...shipment.requirements.filter((r) => r.document).map((r) => ({ shipment, document: r.document! })),
    ...shipment.otherDocuments.map((document) => ({ shipment, document })),
  ]);
}

const extractedToday = (d: SeedDocument) =>
  d.extracted !== null && wallClock(d.extracted).day === 0 && minutesOf(d.extracted) <= 0;
const beforeWorkday = (o: AnchorOffset) => wallClock(o).minuteOfDay < 7 * 60;

function assignRefs(
  rng: Rng,
  canonical: SeedShipment[],
  background: Array<Omit<SeedShipment, 'ref'>>,
): SeedShipment[] {
  const taken = new Set(canonical.map((s) => Number(s.ref.slice(4))));
  const activePool = rng.shuffle(
    Array.from({ length: 170 }, (_, i) => 10230 + i).filter((n) => !taken.has(n)),
  );
  const closedPool = rng.shuffle(Array.from({ length: 90 }, (_, i) => 10140 + i));
  return background.map((s) => ({
    ...s,
    ref: `KCS-${s.stage === 'closed' ? closedPool.shift() : activePool.shift()}`,
  }));
}

/** Flips future-due requirements of background shipments until "documents complete" rounds to 91 %. */
function tuneDocumentsComplete(rng: Rng, shipments: SeedShipment[], background: Set<SeedShipment>) {
  const target = DEMO_CANONICAL.shipments.documentsCompletePercent;
  const futureDue = () =>
    shipments
      .filter((s) => background.has(s) && isActive(s))
      .flatMap((s) =>
        s.requirements.filter((r) => r.due !== null && minutesOf(r.due) > 0 && r.status !== 'waived'),
      );
  for (let guard = 0; guard < 2000; guard++) {
    const { percent } = documentsComplete(shipments);
    if (percent === target) return;
    const candidates = futureDue().filter((r) =>
      percent > target ? r.status !== 'missing' : r.status === 'missing',
    );
    if (candidates.length === 0) throw new Error('Cannot tune documents complete');
    const r = rng.pick(candidates);
    if (percent > target) {
      r.status = 'missing';
      delete r.document;
    } else {
      const received: AnchorOffset = { minutes: -rng.int(120, 2 * 1440) };
      r.status = 'received';
      r.document = {
        docType: r.docType,
        status: 'extracted',
        received,
        extracted: { minutes: minutesOf(received) + 2 },
        filename: `${r.docType.replace(/_/g, '-')}.pdf`,
      };
    }
  }
  throw new Error('Documents complete did not converge');
}

/** Makes exactly 186 documents read today, 14 of them before 07:00 (the Documentation Officer's day). */
function tuneDocumentsToday(rng: Rng, shipments: SeedShipment[], background: Set<SeedShipment>) {
  const { checkedDocuments } = DEMO_CANONICAL.missionControl;
  const overnightTarget = 14;
  const docs = allDocuments(shipments).filter((d) => extractedToday(d.document));
  const fixed = docs.filter((d) => !background.has(d.shipment)).map((d) => d.document);
  const movable = docs.filter((d) => background.has(d.shipment)).map((d) => d.document);
  // Too many: move the extra background ones to yesterday.
  while (fixed.length + movable.length > checkedDocuments) {
    const d = movable.pop()!;
    d.received = { minutes: minutesOf(d.received) - 1440 };
    d.extracted = { minutes: minutesOf(d.extracted!) - 1440 };
  }
  // Too few: other documents (revised paperwork, photos, certificates) on active background shipments.
  const activeBackground = shipments.filter((s) => background.has(s) && isActive(s));
  while (fixed.length + movable.length < checkedDocuments) {
    const shipment = rng.pick(activeBackground);
    const document: SeedDocument = {
      docType: 'other',
      status: 'extracted',
      received: { minutes: -60 },
      extracted: { minutes: -58 },
      filename: 'supporting-document.pdf',
    };
    shipment.otherDocuments.push(document);
    movable.push(document);
  }
  const fixedOvernight = fixed.filter((d) => beforeWorkday(d.extracted!)).length;
  const overnight = overnightTarget - fixedOvernight;
  movable.forEach((d, i) => {
    const minuteOfDay =
      i < overnight
        ? 20 + Math.floor((i * (6 * 60 + 30)) / overnight)
        : 7 * 60 + 1 + Math.floor(((i - overnight) * 150) / (movable.length - overnight));
    const extracted: AnchorOffset = { minutes: minuteOfDay - (9 * 60 + 46), seconds: rng.int(0, 59) };
    d.extracted = extracted;
    d.received = { minutes: minutesOf(extracted) - 2 };
  });
}

const STEP_TITLES: Partial<Record<ShipmentStage, string>> = {
  delivered: 'Delivered to the consignee',
  customs: 'Customs declaration filed',
  documents_pending: 'Booking confirmed, documents requested',
  booked: 'Booking confirmed by the carrier',
};

const movedToday = (s: SeedShipment, stage?: ShipmentStage) =>
  s.events.some(
    (e) =>
      e.kind === 'stage_changed' &&
      wallClock(e.at).day === 0 &&
      minutesOf(e.at) <= 0 &&
      (stage === undefined || e.toStage === stage),
  );

/**
 * Stage changes since midnight on background shipments until today reads "41 shipments moved, 3
 * delivered" (the brief at the demo moment, 09 §1.5): each one moves the shipment to the stage it is in.
 */
function tuneMovesToday(shipments: SeedShipment[], background: Set<SeedShipment>) {
  const target = DEMO_CANONICAL.briefToday;
  let slot = 0;
  const move = (s: SeedShipment) => {
    // A shipment delivered today was not delivered before.
    if (s.stage === 'delivered') s.events = s.events.filter((e) => e.toStage !== 'delivered');
    // Spread between 00:30 and 09:30.
    const minute = 30 + ((slot++ * 47) % 540);
    const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    s.events.push({
      kind: 'stage_changed',
      title: STEP_TITLES[s.stage]!,
      at: when(0, time),
      actor: 'operations_coordinator',
      toStage: s.stage,
    });
  };
  const pool = shipments.filter((s) => background.has(s));
  let delivered = shipments.filter((s) => movedToday(s, 'delivered')).length;
  // Arrived and delivered the same day first (air), then other delivered shipments.
  const deliverable = pool
    .filter((s) => s.stage === 'delivered')
    .sort((a, b) => Number(movedToday(b)) - Number(movedToday(a)));
  for (const s of deliverable) {
    if (delivered >= target.delivered) break;
    move(s);
    delivered++;
  }
  let moved = shipments.filter((s) => movedToday(s)).length;
  for (const s of pool.filter((x) => STEP_TITLES[x.stage] && x.stage !== 'delivered' && !movedToday(x))) {
    if (moved >= target.shipmentsMoved) break;
    move(s);
    moved++;
  }
}

/** Closed in the last 90 days (09 §1.6 "60 closed"). */
export const closedWithin90 = (s: SeedShipment) =>
  s.stage === 'closed' && s.closed !== undefined && minutesOf(s.closed) >= -90 * 1440;

export function buildDemoDataset(seed = 43): DemoDataset {
  const rng = createRng(seed);
  const canonical = canonicalShipments();
  const target = DEMO_CANONICAL.shipments;
  const fixed = arrivalsAndDepartures(canonical);
  const generated = backgroundShipments({
    rng,
    arrivals: {
      sea: target.arriving.sea - fixed.arriving.sea,
      air: target.arriving.air - fixed.arriving.air,
      road: target.arriving.road - fixed.arriving.road,
    },
    departures: target.departing - fixed.departing,
    activeTotal: target.active - canonical.filter(isActive).length,
    // "60 closed in the last 90 days" counts the quiet customers' last shipments too.
    closed: DEMO_CANONICAL.closed - quietHistory().filter((s) => closedWithin90(s)).length,
  });
  const background = assignRefs(rng, canonical, generated);
  const shipments = [...canonical, ...background];
  const backgroundSet = new Set(background);
  tuneDocumentsComplete(rng, shipments, backgroundSet);
  tuneDocumentsToday(rng, shipments, backgroundSet);
  tuneMovesToday(shipments, backgroundSet);

  const backgroundActiveRefs = background.filter(isActive).map((s) => s.ref);
  const invoices = supplierInvoices(rng, backgroundActiveRefs);
  // The months of invoices behind the Invoices screen's figures, on their own random stream so the
  // story's data stays the same.
  invoices.push(
    ...invoiceHistory(
      createRng(seed + 101),
      invoices,
      background.map((s) => s.ref),
    ),
  );
  const recent = [...todaysQuotes(rng), ...referencedQuotes()];
  // On its own stream, so adding mail never changes the rest of the dataset.
  // Today's quote requests already linked to a shipment count among the 312.
  const linkedQuotes = recent.filter(
    (q) => q.shipment && wallClock(q.request.received).day === 0 && minutesOf(q.request.received) <= 0,
  ).length;
  addBackgroundEmails(createRng(seed + 404), shipments, backgroundSet, {
    linkedTarget: 312 - linkedQuotes,
    history: 700,
  });
  // The Crew page's figures the rest does not make (09 §1.5 Crew), each on its own stream.
  markManualRelinks(createRng(seed + 606), shipments);
  markRecoveredAfterChase(createRng(seed + 707), shipments, backgroundSet);
  const story = [...recent, ...customerHistory(recent)];
  // September and October requests behind the Quotes screen and the weekly report, on their own stream.
  const quotes = [...story, ...quoteHistory(createRng(seed + 202), story)];
  // Today's decisions and crew tasks come from today's quotes only; the history only feeds statistics.
  const approvals = [...pendingApprovals(), ...decidedApprovals(recent, rng)];
  // October's history, on its own stream (statistics only: no crew tasks, no drafts).
  const history = approvalHistory(createRng(seed + 505), approvals);
  const checks = crossChecks(backgroundActiveRefs);
  const documentsExtracted = allDocuments(shipments)
    .map((d) => d.document)
    .filter(extractedToday)
    .map((d) => d.extracted!);
  const invoicesChecked = invoices
    .filter((i) => wallClock(i.checked).day === 0 && minutesOf(i.checked) <= 0)
    .map((i) => i.checked);
  const tasks = [
    // The night's tasks keep their clock time, so a later reset never slides them past 07:00; the
    // day's move with "now" like the rest of the feed.
    ...todaysTasks(rng, { documentsExtracted, invoicesChecked, quotes: recent, approvals }).map((t) =>
      wallClock(t.at).minuteOfDay < 7 * 60 ? { ...t, clock: true } : t,
    ),
    ...historyTasks(rng),
  ];
  // The customers gone quiet: their months of shipments before they stopped, and Monday's check-ins.
  const withHistory = [...shipments, ...quietHistory()];
  const chats = whatsappChats(withHistory, approvals);
  const receivables = customerInvoices(createRng(seed + 303));
  // Each chat's reply is the payload of the approval that sent it.
  for (const chat of chats) {
    const approval = approvals.find((a) => a.key === chat.approvalKey)!;
    approval.organization = chat.organization;
    approval.summary = chat.question.length > 80 ? `${chat.question.slice(0, 77)}…` : chat.question;
    approval.title = chat.handedOver
      ? `WhatsApp: ${chat.contactName} needs a person`
      : `WhatsApp reply to ${chat.contactName}`;
    approval.payload = {
      message: {
        channel: 'whatsapp',
        to: chat.phone,
        contactId: null,
        body: chat.reply,
        language: chat.language,
        attachments: [],
      },
    };
  }
  // Carrier emails, an arrival notice and their milestones (FEATURES-WOW §6), last and with no random
  // stream, so the rest of the dataset is exactly what it was without them.
  addTracking(shipments, backgroundSet);
  // Disruption Watch's targets (M16): a few background shipments and two sent quotes on Meridian, last
  // and with no random stream, after the tracking emails (which name the shipments' carriers).
  onMeridian(shipments, backgroundSet, quotes);
  // The text of every email still without one, last and with no random stream for the same reason.
  addBodies(withHistory, quotes);
  return {
    shipments: withHistory,
    approvals: [...approvals, ...history],
    quotes,
    rateRequests: [horizonRateRequest(), ...backgroundRateRequests()],
    contactRfq: contactRfq(ALL_DEMO_ORGANIZATIONS),
    invoices,
    checks,
    tasks,
    chats,
    checkins: quietCheckins(withHistory, receivables),
    customerInvoices: receivables,
    memory: memoryItems(),
    traces: demoTraces(),
  };
}
