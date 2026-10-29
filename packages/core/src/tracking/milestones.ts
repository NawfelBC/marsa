import type { Mode, ShipmentStage } from '../enums';

// Transport milestones (FEATURES-WOW §6.1). One internal vocabulary, the DCSA Track & Trace event model,
// fed for now only by the emails and documents Marsa already reads. Each source speaks its own words
// (a carrier's "Vessel departed", an airline's FSU "DEP", an arrival notice's ETA): an explicit
// translation table maps them, and nothing else. Dates are extracted facts with evidence; this module
// never produces one.

/** Internal milestone kinds, each with its DCSA event (transport, equipment or shipment). */
export const MILESTONE_KINDS = [
  'booked',
  'gate_in',
  'loaded',
  'departed',
  'transhipped',
  'arrived',
  'discharged',
  'released',
  'gate_out',
  'delivered',
  'empty_returned',
] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];

export const MILESTONE_CLASSIFIERS = ['actual', 'estimated', 'planned'] as const;
export type MilestoneClassifier = (typeof MILESTONE_CLASSIFIERS)[number];

/** DCSA T&T 2.2 equivalents (eventType + code), kept for any future DCSA source. */
export const DCSA: Record<
  MilestoneKind,
  { eventType: 'TRANSPORT' | 'EQUIPMENT' | 'SHIPMENT'; code: string }
> = {
  booked: { eventType: 'SHIPMENT', code: 'CONF' },
  gate_in: { eventType: 'EQUIPMENT', code: 'GTIN' },
  loaded: { eventType: 'EQUIPMENT', code: 'LOAD' },
  departed: { eventType: 'TRANSPORT', code: 'DEPA' },
  transhipped: { eventType: 'EQUIPMENT', code: 'DISC' },
  arrived: { eventType: 'TRANSPORT', code: 'ARRI' },
  discharged: { eventType: 'EQUIPMENT', code: 'DISC' },
  released: { eventType: 'SHIPMENT', code: 'RELS' },
  gate_out: { eventType: 'EQUIPMENT', code: 'GTOT' },
  delivered: { eventType: 'EQUIPMENT', code: 'GTOT' },
  empty_returned: { eventType: 'EQUIPMENT', code: 'GTIN' },
};

/** Air and road use a small set of the same kinds. */
export const KINDS_BY_MODE: Record<'sea' | 'air' | 'road', readonly MilestoneKind[]> = {
  sea: [
    'booked',
    'gate_in',
    'loaded',
    'departed',
    'transhipped',
    'arrived',
    'discharged',
    'released',
    'gate_out',
    'empty_returned',
  ],
  air: ['booked', 'departed', 'arrived', 'released', 'delivered'],
  road: ['booked', 'departed', 'arrived', 'delivered'],
};

export const modeFamily = (mode: Mode): 'sea' | 'air' | 'road' =>
  mode === 'air' ? 'air' : mode === 'road' ? 'road' : 'sea';

// ---------- sources and their translation tables ----------

export const MILESTONE_SOURCES = [
  'carrier_email',
  'airline_email',
  'road_email',
  'arrival_notice',
  'delivery_order',
] as const;
export type MilestoneSource = (typeof MILESTONE_SOURCES)[number];

/** Documents outrank plain emails when they disagree (§6.1). */
export function sourceRank(source: MilestoneSource): number {
  return source === 'arrival_notice' || source === 'delivery_order' ? 2 : 1;
}

/**
 * The status words the model may return for a sea carrier's notification (it picks one and quotes the
 * email's own words as evidence). English and Arabic carrier formats map onto the same words.
 */
export const SEA_STATUSES = [
  'booking_confirmed',
  'gate_in',
  'loaded',
  'vessel_departed',
  'transhipment',
  'vessel_arrived',
  'discharged',
  'released',
  'gate_out',
  'empty_returned',
  'eta_changed',
  'other',
] as const;
export type SeaStatus = (typeof SEA_STATUSES)[number];

/** IATA Cargo-IMP / Cargo-XML FSU status codes an airline status email carries. */
export const AIR_STATUSES = ['BKD', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'AWD', 'DLV', 'OTHER'] as const;
export type AirStatus = (typeof AIR_STATUSES)[number];

export const ROAD_STATUSES = [
  'booked',
  'dispatched',
  'border_crossed',
  'arrived',
  'delivered',
  'other',
] as const;
export type RoadStatus = (typeof ROAD_STATUSES)[number];

/** Sea carrier email → milestone. `eta_changed` is an estimated arrival; `other` is not a milestone. */
export const SEA_TABLE: Record<SeaStatus, MilestoneKind | null> = {
  booking_confirmed: 'booked',
  gate_in: 'gate_in',
  loaded: 'loaded',
  vessel_departed: 'departed',
  transhipment: 'transhipped',
  vessel_arrived: 'arrived',
  discharged: 'discharged',
  released: 'released',
  gate_out: 'gate_out',
  empty_returned: 'empty_returned',
  eta_changed: 'arrived',
  other: null,
};

/** Airline FSU → milestone. MAN (manifested) and AWD (documents delivered) are not transport events. */
export const AIR_TABLE: Record<AirStatus, MilestoneKind | null> = {
  BKD: 'booked',
  RCS: 'gate_in',
  MAN: null,
  DEP: 'departed',
  ARR: 'arrived',
  RCF: 'arrived',
  NFD: 'released',
  AWD: null,
  DLV: 'delivered',
  OTHER: null,
};

/** Road carrier email → milestone. A border crossing is not a DCSA event (it shows as the location). */
export const ROAD_TABLE: Record<RoadStatus, MilestoneKind | null> = {
  booked: 'booked',
  dispatched: 'departed',
  border_crossed: null,
  arrived: 'arrived',
  delivered: 'delivered',
  other: null,
};

/** One event as a source reported it, before translation. */
export interface SourceEvent {
  source: MilestoneSource;
  /** The source's own status word (a SeaStatus, AirStatus or RoadStatus); documents use their kind. */
  status: string;
  classifier: MilestoneClassifier;
  /** ISO date (YYYY-MM-DD) or date-time, as extracted; never invented. */
  time: string;
  locationCode: string | null;
  locationName: string | null;
  containerNumber: string | null;
  vessel: string | null;
  voyage: string | null;
  flight: string | null;
  /** The words the time and status were read from. */
  evidence: { quote: string; page?: number | null };
}

export interface Milestone {
  kind: MilestoneKind;
  classifier: MilestoneClassifier;
  /** UTC instant; for a date-only source, midday UTC of that date (`dateOnly` says so). */
  at: Date;
  dateOnly: boolean;
  source: MilestoneSource;
  locationCode: string | null;
  locationName: string | null;
  containerNumber: string | null;
  vessel: string | null;
  voyage: string | null;
  flight: string | null;
  evidence: { quote: string; page?: number | null };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** Parses an extracted time. A date-time without an offset is read in the tenant's zone offset given. */
export function parseEventTime(
  time: string,
  utcOffsetMinutes: number,
): { at: Date; dateOnly: boolean } | null {
  // "2026-10-27 02:15" is the same date-time written with a space.
  const t = time.trim().replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/, '$1T$2');
  if (DATE_ONLY.test(t)) {
    const at = new Date(`${t}T12:00:00Z`);
    return Number.isNaN(at.getTime()) ? null : { at, dateOnly: true };
  }
  if (!DATE_TIME.test(t)) return null;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(t);
  const at = new Date(hasZone ? t : `${t}Z`);
  if (Number.isNaN(at.getTime())) return null;
  return { at: hasZone ? at : new Date(at.getTime() - utcOffsetMinutes * 60_000), dateOnly: false };
}

/** The translation table of one source. Documents carry their kind directly. */
export function translateStatus(source: MilestoneSource, status: string): MilestoneKind | null {
  if (source === 'carrier_email') return SEA_TABLE[status as SeaStatus] ?? null;
  if (source === 'airline_email') return AIR_TABLE[status.toUpperCase() as AirStatus] ?? null;
  if (source === 'road_email') return ROAD_TABLE[status as RoadStatus] ?? null;
  if (source === 'arrival_notice') return status === 'arrived' ? 'arrived' : null;
  return status === 'released' ? 'released' : null;
}

/** Source event → milestone, or null when the status is not a milestone or the time does not parse. */
export function toMilestone(e: SourceEvent, utcOffsetMinutes = 0): Milestone | null {
  const kind = translateStatus(e.source, e.status);
  if (!kind) return null;
  const time = parseEventTime(e.time, utcOffsetMinutes);
  if (!time) return null;
  // An "ETA changed" notice is an estimate whatever the model said.
  const classifier = e.source === 'carrier_email' && e.status === 'eta_changed' ? 'estimated' : e.classifier;
  return {
    kind,
    classifier,
    ...time,
    source: e.source,
    locationCode: e.locationCode?.toUpperCase().replace(/\s/g, '') || null,
    locationName: e.locationName?.trim() || null,
    containerNumber: e.containerNumber?.toUpperCase().replace(/[\s-]/g, '') || null,
    vessel: e.vessel?.trim() || null,
    voyage: e.voyage?.trim() || null,
    flight: e.flight?.toUpperCase().replace(/\s/g, '') || null,
    evidence: e.evidence,
  };
}

// ---------- duplicates and conflicts ----------

/**
 * Two reports of the same event: same shipment, container, kind, location and time rounded (to the day
 * for a date, the hour otherwise). Estimates and actuals never merge.
 */
export function dedupKey(
  shipmentId: string,
  m: Pick<
    Milestone,
    'kind' | 'classifier' | 'at' | 'dateOnly' | 'containerNumber' | 'locationCode' | 'locationName'
  >,
): string {
  const iso = m.at.toISOString();
  const rounded = m.dateOnly ? iso.slice(0, 10) : iso.slice(0, 13);
  const place = m.locationCode ?? m.locationName?.toUpperCase() ?? '-';
  return [shipmentId, m.containerNumber ?? '-', m.kind, m.classifier, place, rounded].join('|');
}

export interface StoredMilestone extends Milestone {
  /** When the source arrived (the email's or the document's received time). */
  receivedAt: Date;
}

/**
 * Of several reports of one event that disagree, the one to act on: a document over a plain email, then
 * the newer report. All are kept; this only decides which the shipment uses.
 */
export function preferred<T extends Pick<StoredMilestone, 'source' | 'receivedAt'>>(reports: T[]): T | null {
  return (
    [...reports].sort(
      (a, b) =>
        sourceRank(b.source) - sourceRank(a.source) || b.receivedAt.getTime() - a.receivedAt.getTime(),
    )[0] ?? null
  );
}

// ---------- the shipment's dates and stage, in code ----------

const placeWords = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Whether a milestone happened at a place (B181): a different port code never does; with no code, a place
 * name must match; a report that names no place at all counts (transhipment reports name their port).
 * A transhipment port's "discharged" therefore never arrives the shipment or starts its free time.
 */
export function atPlace(
  m: Pick<StoredMilestone, 'locationCode' | 'locationName'>,
  place: { code: string | null; name: string | null },
): boolean {
  if (!place.code && !place.name) return true;
  if (m.locationCode && place.code) return m.locationCode === place.code;
  const name = m.locationName ? placeWords(m.locationName) : '';
  if (!name) return !m.locationCode;
  const want = place.name ? placeWords(place.name) : '';
  return want !== '' && (name.includes(want) || want.includes(name));
}

export interface ShipmentDates {
  stage: ShipmentStage;
  etd: Date | null;
  eta: Date | null;
  atd: Date | null;
  ata: Date | null;
}

const FORWARD: ShipmentStage[] = [
  'quoted',
  'booked',
  'documents_pending',
  'in_transit',
  'arrived',
  'customs',
  'delivered',
];

/**
 * What the milestones say about the shipment: the actual departure and arrival, the latest estimated
 * arrival (from the preferred report), and the stage moved forward only (never back, never past
 * customs by itself, never out of closed or cancelled).
 */
export function shipmentUpdate(
  current: ShipmentDates,
  milestones: StoredMilestone[],
  route: {
    originCode: string | null;
    destinationCode: string | null;
    originName?: string | null;
    destinationName?: string | null;
  },
): Partial<ShipmentDates> {
  const out: Partial<ShipmentDates> = {};
  const origin = { code: route.originCode, name: route.originName ?? null };
  const destination = { code: route.destinationCode, name: route.destinationName ?? null };
  const at = (
    kinds: MilestoneKind[],
    classifier: MilestoneClassifier,
    where: { code: string | null; name: string | null },
  ) => milestones.filter((m) => kinds.includes(m.kind) && m.classifier === classifier && atPlace(m, where));
  // Reports that disagree: the document over the email, then the newer one (§6.1).
  const departed = preferred(at(['departed'], 'actual', origin));
  if (departed && current.atd?.getTime() !== departed.at.getTime()) out.atd = departed.at;
  const arrived = preferred(at(['arrived'], 'actual', destination));
  if (arrived && current.ata?.getTime() !== arrived.at.getTime()) out.ata = arrived.at;
  if (!arrived) {
    const estimates = at(['arrived'], 'estimated', destination);
    // Document over plain email, then the newer report (§6.1).
    const newest = preferred(estimates);
    if (newest && current.eta?.getTime() !== newest.at.getTime()) out.eta = newest.at;
  }
  const reached: ShipmentStage | null = milestones.some(
    (m) => m.classifier === 'actual' && (m.kind === 'delivered' || m.kind === 'empty_returned'),
  )
    ? 'delivered'
    : arrived || at(['discharged', 'released', 'gate_out'], 'actual', destination).length > 0
      ? 'arrived'
      : departed ||
          milestones.some(
            (m) => m.classifier === 'actual' && (m.kind === 'loaded' || m.kind === 'transhipped'),
          )
        ? 'in_transit'
        : null;
  const from = FORWARD.indexOf(current.stage);
  const to = reached ? FORWARD.indexOf(reached) : -1;
  // Arrived does not overwrite customs (a person's step); delivered may follow it.
  if (from >= 0 && to > from && !(current.stage === 'customs' && reached === 'arrived')) out.stage = reached!;
  return out;
}

/** "ETA moved by 30 h": the change in hours between two estimates, or null when there is no earlier one. */
export function etaShiftHours(previous: Date | null, next: Date | null): number | null {
  if (!previous || !next) return null;
  return Math.round((next.getTime() - previous.getTime()) / 3_600_000);
}

/** The words of a milestone on a timeline: "Departed Ningbo", "Arrived Jebel Ali (estimated)". */
export const MILESTONE_WORDS: Record<MilestoneKind, string> = {
  booked: 'Booked',
  gate_in: 'Gated in',
  loaded: 'Loaded',
  departed: 'Departed',
  transhipped: 'Transhipped',
  arrived: 'Arrived',
  discharged: 'Discharged',
  released: 'Released',
  gate_out: 'Gated out',
  delivered: 'Delivered',
  empty_returned: 'Empty returned',
};

export const SOURCE_WORDS: Record<MilestoneSource, string> = {
  carrier_email: 'carrier email',
  airline_email: 'airline email',
  road_email: 'carrier email',
  arrival_notice: 'arrival notice',
  delivery_order: 'delivery order',
};

/** "Departed Ningbo", "Arrives Jebel Ali" (an estimate reads in the future tense). */
export function milestoneTitle(
  m: Pick<Milestone, 'kind' | 'classifier' | 'locationName' | 'locationCode'>,
): string {
  const place = m.locationName ?? m.locationCode;
  const verb =
    m.classifier === 'actual'
      ? MILESTONE_WORDS[m.kind]
      : m.kind === 'arrived'
        ? 'Arrives'
        : m.kind === 'departed'
          ? 'Departs'
          : `${MILESTONE_WORDS[m.kind]} (expected)`;
  return place ? `${verb} ${place}` : verb;
}

/** The tenant zone's UTC offset at an instant, in minutes (Dubai +240): reads a time written without one. */
export function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return Math.round((local - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}
