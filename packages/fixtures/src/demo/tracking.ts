import type { AnchorOffset } from '@marsa/core/anchor';
import { portLocation } from '@marsa/core/geo';
import type { MilestoneKind, MilestoneSource } from '@marsa/core/tracking';
import { ALL_DEMO_ORGANIZATIONS } from './organizations';
import { minutesOf, wallClock, when } from './time';
import type { SeedDocument, SeedMessage, SeedShipment } from './types';

// Tracking in the demo (FEATURES-WOW §6, 09 §4 step "free time"): carrier emails and an arrival notice on
// a few background shipments, each milestone stored as the crew reads it, with the email's own words as
// evidence. No random stream: the picks follow the dataset, so nothing else changes.
//
// - One import discharged at Jebel Ali whose free time ends in 2 days, the per-day rate printed on its
//   arrival notice (the 3-day heads-up already went out).
// - One import discharged with no free days known anywhere: "free time unknown", the assignee asked.
// - A few shipments at sea or in the air with their departure (and one transhipment) reported.

export interface SeedMilestone {
  kind: MilestoneKind;
  classifier: 'actual' | 'estimated';
  at: AnchorOffset;
  location: [code: string, name: string];
  container?: string;
  vessel?: string;
  voyage?: string;
  flight?: string;
  source: MilestoneSource;
  /** Key of the shipment message it was read from (or its arrival notice, by document). */
  message?: string;
  fromNotice?: true;
  quote: string;
  received: AnchorOffset;
}

export interface SeedFreeTimeAlert {
  container: string;
  clock: 'demurrage' | 'detention';
  /** Days left when sent; -1 = "free time unknown" asked. */
  threshold: number;
  at: AnchorOffset;
}

/** Demurrage after the free days, per container per day, as the notice prints it. */
export const DEMO_DEMURRAGE_PER_DAY_AED = 350;
export const FREE_TIME_DAYS_LEFT = 2;

const plus = (o: AnchorOffset, minutes: number): AnchorOffset => ({ minutes: minutesOf(o) + minutes });
const dayOf = (o: AnchorOffset) => wallClock(o).day;
const hhmm = (o: AnchorOffset) => {
  const m = wallClock(o).minuteOfDay;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const MONTH_DAY = (day: number) => 27 + day;
/** "24-Oct-2026 06:10" in the anchor's month (the demo spans October). */
const stamp = (o: AnchorOffset) => {
  const d = MONTH_DAY(dayOf(o));
  const date = d >= 1 && d <= 31 ? `${String(d).padStart(2, '0')}-Oct-2026` : null;
  return date ? `${date} ${hhmm(o)}` : null;
};

const carrierName = (key: string | undefined) =>
  ALL_DEMO_ORGANIZATIONS.find((o) => o.key === key)?.name ?? 'Carrier';
const carrierAddress = (key: string | undefined) => `tracking@${key ?? 'carrier'}.example`;
const place = (code: string, fallback: string): [string, string] => [
  code,
  portLocation(code)?.name ?? fallback,
];

function carrierEmail(
  s: SeedShipment,
  key: string,
  subject: string,
  received: AnchorOffset,
  body: string,
): SeedMessage {
  return {
    key,
    subject,
    fromName: carrierName(s.carrier),
    fromAddress: carrierAddress(s.carrier),
    mailbox: 'operations',
    received,
    classification: 'shipment_update',
    summary: subject,
    bodyText: body,
    organization: s.carrier,
  };
}

const discharged = (s: SeedShipment) =>
  s.direction === 'import' &&
  s.mode === 'sea_fcl' &&
  (s.stage === 'arrived' || s.stage === 'customs') &&
  s.destination[0] === 'AEJEA' &&
  s.containers.length > 0 &&
  s.ata !== undefined &&
  dayOf(s.ata) < 0;

const byRef = (a: SeedShipment, b: SeedShipment) => a.ref.localeCompare(b.ref);

/** Adds the carrier emails, arrival notice, milestones and sent alerts; returns the shipments it chose. */
export function addTracking(
  shipments: SeedShipment[],
  background: Set<SeedShipment>,
): { freeTimeEnding: SeedShipment; freeTimeUnknown: SeedShipment; atSea: SeedShipment[] } {
  const pool = shipments.filter((s) => background.has(s)).sort(byRef);
  const arrived = pool.filter(discharged);
  // Discharged two to five days ago: free days that end in two days look like a real notice's (4–7).
  const ending = arrived.find((s) => dayOf(s.ata!) >= -5 && dayOf(s.ata!) <= -2);
  // The most recent other discharge: yesterday's, with nothing yet saying how long it may stay.
  const unknown = arrived
    .filter((s) => s !== ending)
    .sort((a, b) => minutesOf(b.ata!) - minutesOf(a.ata!) || byRef(a, b))[0];
  if (!ending || !unknown) throw new Error('demo tracking: two discharged imports at Jebel Ali are needed');

  for (const s of [ending, unknown]) {
    const ata = s.ata!;
    const at = plus(ata, 5 * 60);
    const containers = s.containers.map((c) => c.number);
    const key = `track_${s.ref}_discharged`;
    const lines = containers.map((c) => `${c}  DISCHARGED  JEBEL ALI, AE  ${stamp(at)}`);
    const received = plus(at, 70);
    s.messages.push(
      carrierEmail(
        s,
        key,
        `Container status: ${containers.length === 1 ? containers[0] : `${containers.length} containers`} discharged at Jebel Ali`,
        received,
        `Dear customer,\n\nPlease find the latest status of your shipment ${s.mblNo ?? s.ref}:\n\n${lines.join('\n')}\n\nThis is an automated message.`,
      ),
    );
    s.milestones = [
      ...(s.milestones ?? []),
      ...containers.map((c, i) => ({
        kind: 'discharged' as const,
        classifier: 'actual' as const,
        at,
        location: place('AEJEA', 'Jebel Ali'),
        container: c,
        source: 'carrier_email' as const,
        message: key,
        quote: lines[i]!,
        received,
      })),
    ];
  }

  // The arrival notice on the first one: free days chosen so the last free day is two days from today.
  const dischargeDay = dayOf(plus(ending.ata!, 5 * 60));
  const freeDays = FREE_TIME_DAYS_LEFT - dischargeDay;
  // Its arrival notice (the requirement's, when the shipment has one) carries the free days and the rate.
  const existing = [...ending.requirements.map((r) => r.document), ...ending.otherDocuments].find(
    (d): d is SeedDocument => d?.docType === 'arrival_notice',
  );
  if (existing) existing.extraction = arrivalNotice(ending, freeDays);
  else {
    const noticeAt = plus(ending.ata!, -2 * 1440);
    ending.otherDocuments.push({
      docType: 'arrival_notice',
      status: 'extracted',
      received: noticeAt,
      extracted: plus(noticeAt, 2),
      filename: 'arrival-notice.pdf',
      extraction: arrivalNotice(ending, freeDays),
    });
  }
  ending.freeTimeAlerts = ending.containers.map((c) => ({
    container: c.number,
    clock: 'demurrage' as const,
    threshold: 3,
    // Three days left was yesterday: the hourly scan's first run of the day.
    at: when(-1, '07:25'),
  }));
  unknown.freeTimeAlerts = unknown.containers.map((c) => ({
    container: c.number,
    clock: 'demurrage' as const,
    threshold: -1,
    at: plus(unknown.ata!, 6 * 60 + 25),
  }));

  // KCS-10342's container gated in at Jebel Ali yesterday for Friday's sailing: Home's card reads "Loading".
  const kcs10342 = shipments.find((s) => s.ref === 'KCS-10342');
  const box = kcs10342?.containers[0]?.number;
  if (!kcs10342 || !box) throw new Error('demo tracking: KCS-10342 and its container are needed');
  const gateIn = when(-1, '16:10');
  const gateLine = `${box}  GATE IN (FULL)  JEBEL ALI, AE  ${stamp(gateIn)}`;
  kcs10342.messages.push(
    carrierEmail(
      kcs10342,
      'track_KCS-10342_gate_in',
      `Gate-in notice ${kcs10342.bookingNo ?? kcs10342.ref}`,
      plus(gateIn, 35),
      `Booking ${kcs10342.bookingNo ?? kcs10342.ref} status update:\n\n${gateLine}\n\nThis is an automated message.`,
    ),
  );
  kcs10342.milestones = [
    ...(kcs10342.milestones ?? []),
    {
      kind: 'gate_in',
      classifier: 'actual',
      at: gateIn,
      location: place('AEJEA', 'Jebel Ali'),
      container: box,
      source: 'carrier_email',
      message: 'track_KCS-10342_gate_in',
      quote: gateLine,
      received: plus(gateIn, 35),
    },
  ];

  // Departures reported by email on the first sea and air shipments still under way.
  const atSea = [
    ...pool
      .filter((s) => s.stage === 'in_transit' && s.mode !== 'air' && s.mode !== 'road' && s.etd)
      .slice(0, 3),
    ...pool.filter((s) => s.stage === 'in_transit' && s.mode === 'air' && s.etd).slice(0, 1),
  ];
  for (const [i, s] of atSea.entries()) {
    const at = plus(s.etd!, 3 * 60);
    if (minutesOf(at) > -60 || !stamp(at)) continue;
    const key = `track_${s.ref}_departed`;
    const ref = s.mode === 'air' ? (s.awbNo ?? s.ref) : (s.mblNo ?? s.ref);
    const what = s.mode === 'air' ? `AWB ${ref}` : (s.containers[0]?.number ?? ref);
    const line = `${what}  DEPARTED  ${s.origin[1].toUpperCase()}  ${stamp(at)}`;
    const received = plus(at, 45);
    const extra: string[] = [];
    // The second sea shipment also called at Jebel Ali's hub on the way: a transhipment.
    const via = i === 1 && s.mode !== 'air' ? plus(at, 4 * 1440) : null;
    const viaLine = via && minutesOf(via) < -120 ? `${what}  TRANSHIPPED  SALALAH, OM  ${stamp(via)}` : null;
    if (viaLine) extra.push(viaLine);
    s.messages.push(
      carrierEmail(
        s,
        key,
        `${s.mode === 'air' ? 'Flight departure' : 'Vessel departure'} notice ${ref}`,
        viaLine ? plus(via!, 60) : received,
        `Shipment ${ref} status update:\n\n${[line, ...extra].join('\n')}\n\nThis is an automated message.`,
      ),
    );
    s.milestones = [
      ...(s.milestones ?? []),
      {
        kind: 'departed',
        classifier: 'actual',
        at,
        location: place(s.origin[0], s.origin[1]),
        ...(s.mode === 'air' ? {} : s.containers[0] ? { container: s.containers[0].number } : {}),
        source: s.mode === 'air' ? 'airline_email' : 'carrier_email',
        message: key,
        quote: line,
        received: viaLine ? plus(via!, 60) : received,
      },
      ...(viaLine
        ? [
            {
              kind: 'transhipped' as const,
              classifier: 'actual' as const,
              at: via!,
              location: place('OMSLL', 'Salalah'),
              ...(s.containers[0] ? { container: s.containers[0].number } : {}),
              source: 'carrier_email' as const,
              message: key,
              quote: viaLine,
              received: plus(via!, 60),
            },
          ]
        : []),
    ];
  }
  return { freeTimeEnding: ending, freeTimeUnknown: unknown, atSea };
}

const field = (value: unknown, quote: string | null) => ({
  value,
  confidence: 0.96,
  source: { page: 1, quote },
});

/** The arrival notice as the Documentation Officer stores it (06 §10 shape, quotes from its text). */
function arrivalNotice(s: SeedShipment, freeDays: number): Record<string, unknown> {
  const freeLine = `FREE TIME: ${freeDays} DAYS FROM DISCHARGE`;
  const demLine = `DEMURRAGE PER DAY AFTER FREE TIME: AED ${DEMO_DEMURRAGE_PER_DAY_AED}.00 PER CONTAINER`;
  const doLine = 'DELIVERY ORDER FEE: AED 450.00';
  return {
    carrier: field(carrierName(s.carrier), `CARRIER: ${carrierName(s.carrier).toUpperCase()}`),
    blNumber: field(s.mblNo ?? null, s.mblNo ? `B/L NO: ${s.mblNo}` : null),
    vessel: field(null, null),
    voyage: field(null, null),
    eta: field(null, null),
    portOfDischarge: field('Jebel Ali', 'PORT OF DISCHARGE: JEBEL ALI'),
    consignee: { name: field(null, null), address: field(null, null), country: field(null, null) },
    containers: s.containers.map((c) => ({
      number: field(c.number, c.number),
      seal: field(null, null),
      type: field(c.type, `${c.number} ${c.type}`),
      packages: field(null, null),
      grossWeightKg: field(null, null),
    })),
    freeTimeDays: field(freeDays, freeLine),
    charges: [
      {
        description: field('Demurrage per day after free time', demLine),
        amount: field(DEMO_DEMURRAGE_PER_DAY_AED, demLine),
        currency: field('AED', demLine),
      },
      {
        description: field('Delivery order fee', doLine),
        amount: field(450, doLine),
        currency: field('AED', doLine),
      },
    ],
    notes: field(null, null),
  };
}
