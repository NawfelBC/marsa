import type { DocType, ShipmentDirection, Weekday } from './enums';
import { addDays, localDateString, weekdayOf, zonedTime } from './time';

// The Shipment Controller's rules (02 §3.3 steps 1, 2 and 6), all code: who must send a missing document,
// when it is time to chase, and the limits that keep chases polite: one open chase per requirement, at most
// two chases a day per contact (several documents for one contact go in one chase), the next chase only
// after 24 business hours without a reply, and after three chases a person takes over.

export type ResponsibleParty = 'shipper' | 'carrier' | 'partner_agent';

const CARRIER_DOCS: DocType[] = [
  'bill_of_lading',
  'sea_waybill',
  'air_waybill',
  'arrival_notice',
  'delivery_order',
];

/**
 * Who sends a document: transport documents come from the carrier; commercial papers from the shipper
 * (the customer on an export). On an import the origin papers come from our partner agent when one
 * handles the origin, else from the shipper.
 */
export function responsibleParty(
  docType: DocType,
  direction: ShipmentDirection,
  hasOriginAgent: boolean,
): ResponsibleParty {
  if (CARRIER_DOCS.includes(docType)) return 'carrier';
  if (direction === 'import' && hasOriginAgent) return 'partner_agent';
  return 'shipper';
}

export interface ChaseClock {
  timeZone: string;
  workingDays: Weekday[];
  /** ISO dates. */
  publicHolidays: string[];
  /** "07:00" / "19:00": business hours count only inside the working day. */
  workdayStart: string;
  workdayEnd: string;
}

const HOUR = 3_600_000;

/** Business hours between two instants: working days, inside the working day, holidays excluded. */
export function businessHoursBetween(from: Date, to: Date, clock: ChaseClock): number {
  if (to <= from) return 0;
  let total = 0;
  let day = localDateString(from, clock.timeZone);
  const last = localDateString(to, clock.timeZone);
  // Bounded: a chase gap never spans more than a few weeks; a year is a safe ceiling.
  for (let i = 0; i < 400; i++) {
    if (clock.workingDays.includes(weekdayOf(day)) && !clock.publicHolidays.includes(day)) {
      const open = zonedTime(day, clock.workdayStart, clock.timeZone);
      const close = zonedTime(day, clock.workdayEnd, clock.timeZone);
      const start = Math.max(open.getTime(), from.getTime());
      const end = Math.min(close.getTime(), to.getTime());
      if (end > start) total += (end - start) / HOUR;
    }
    if (day === last) break;
    day = addDays(day, 1);
  }
  return total;
}

export interface ChaseRequirement {
  id: string;
  shipmentId: string;
  docType: DocType;
  status: 'missing' | 'received' | 'verified' | 'waived';
  dueAt: Date | null;
  chaseCount: number;
  lastChasedAt: Date | null;
  /** A chase approval still waiting for a decision covers it. */
  openChase: boolean;
  /** The latest message on the shipment after the last chase ("will send tomorrow"): the wait restarts. */
  lastReplyAt: Date | null;
  /** "Will send tomorrow": no chase before this instant. */
  snoozedUntil: Date | null;
}

export interface ChaseShipment {
  id: string;
  direction: ShipmentDirection;
  etd: Date | null;
  eta: Date | null;
  cancelled: boolean;
  /** Delivered or closed: the cargo has arrived, its documents are not chased any more. */
  delivered?: boolean;
}

export interface LeadTimes {
  beforeEta: number;
  beforeEtd: number;
}

/** When a missing document is needed: its own due time, else arrival (imports) or departure (exports). */
export function neededBy(r: Pick<ChaseRequirement, 'dueAt'>, s: ChaseShipment): Date | null {
  if (r.dueAt) return r.dueAt;
  return s.direction === 'import' ? s.eta : (s.etd ?? s.eta);
}

/** A document needed longer ago than this is history, not a chase (a pilot enters shipments already moving). */
const LONG_PAST_DAYS = 14;

/** Inside the chase window: needed within the lead time, and not long past. */
export function inChaseWindow(r: ChaseRequirement, s: ChaseShipment, lead: LeadTimes, now: Date): boolean {
  const at = neededBy(r, s);
  if (!at) return false;
  const hours = s.direction === 'import' ? lead.beforeEta : lead.beforeEtd;
  const ahead = at.getTime() - now.getTime();
  return ahead <= hours * HOUR && ahead >= -LONG_PAST_DAYS * 24 * HOUR;
}

export const CHASE_LIMITS = {
  perContactPerDay: 2,
  hoursBetween: 24,
  maxPerRequirement: 3,
} as const;

export type RequirementVerdict =
  | { kind: 'chase'; chaseNumber: number }
  | {
      kind: 'skip';
      reason:
        | 'not_missing'
        | 'cancelled'
        | 'delivered'
        | 'not_due'
        | 'open_chase'
        | 'too_soon'
        | 'snoozed'
        | 'no_due_date';
    }
  | { kind: 'escalate' };

/** What to do about one requirement now (before the per-contact limit). */
export function requirementVerdict(
  r: ChaseRequirement,
  s: ChaseShipment,
  lead: LeadTimes,
  clock: ChaseClock,
  now: Date,
): RequirementVerdict {
  if (r.status !== 'missing') return { kind: 'skip', reason: 'not_missing' };
  if (s.cancelled) return { kind: 'skip', reason: 'cancelled' };
  if (s.delivered) return { kind: 'skip', reason: 'delivered' };
  if (!neededBy(r, s)) return { kind: 'skip', reason: 'no_due_date' };
  if (!inChaseWindow(r, s, lead, now)) return { kind: 'skip', reason: 'not_due' };
  if (r.openChase) return { kind: 'skip', reason: 'open_chase' };
  if (r.snoozedUntil && r.snoozedUntil > now) return { kind: 'skip', reason: 'snoozed' };
  if (r.chaseCount >= CHASE_LIMITS.maxPerRequirement) return { kind: 'escalate' };
  // 24 business hours without a reply: a reply restarts the wait, it never brings the next chase forward.
  const since =
    r.lastChasedAt && r.lastReplyAt && r.lastReplyAt > r.lastChasedAt ? r.lastReplyAt : r.lastChasedAt;
  if (since && businessHoursBetween(since, now, clock) < CHASE_LIMITS.hoursBetween) {
    return { kind: 'skip', reason: 'too_soon' };
  }
  return { kind: 'chase', chaseNumber: r.chaseCount + 1 };
}

export interface ChaseCandidate {
  requirement: ChaseRequirement;
  shipment: ChaseShipment;
  /** The contact who should send it; null when no address is known ("Add a recipient"). */
  contactKey: string | null;
}

export interface PlannedChase {
  contactKey: string | null;
  /** Several missing documents for one contact go in one chase (across shipments too). */
  items: Array<{ requirementId: string; shipmentId: string; docType: DocType; chaseNumber: number }>;
  /** The firmest tone among the items: the highest chase number. */
  chaseNumber: number;
  /** The earliest time any of the documents is needed. */
  neededBy: Date | null;
}

export interface ChasePlan {
  chases: PlannedChase[];
  escalate: string[];
  /** Requirements held back by the per-contact daily limit (chased on a later run). */
  heldBack: string[];
}

/**
 * The chases to draft now. `sentToday` counts chases already drafted today per contact (any shipment);
 * a contact gets at most two a day, so a third group waits for tomorrow. Contacts without an address get
 * one chase each (the approval asks for a recipient) and never count against anyone.
 */
export function planChases(
  candidates: ChaseCandidate[],
  input: { lead: LeadTimes; clock: ChaseClock; now: Date; sentToday: Map<string, number> },
): ChasePlan {
  const escalate: string[] = [];
  const due: Array<{ c: ChaseCandidate; chaseNumber: number }> = [];
  for (const c of candidates) {
    const v = requirementVerdict(c.requirement, c.shipment, input.lead, input.clock, input.now);
    if (v.kind === 'escalate') escalate.push(c.requirement.id);
    else if (v.kind === 'chase') due.push({ c, chaseNumber: v.chaseNumber });
  }
  const groups = new Map<string, Array<{ c: ChaseCandidate; chaseNumber: number }>>();
  for (const d of due) {
    const key = d.c.contactKey ?? `none:${d.c.shipment.id}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const chases: PlannedChase[] = [];
  const heldBack: string[] = [];
  // The most urgent group first, so a limited day goes to the documents needed soonest.
  const ordered = [...groups.entries()].sort(
    ([, a], [, b]) => soonest(a.map((x) => x.c)) - soonest(b.map((x) => x.c)),
  );
  for (const [key, items] of ordered) {
    const contact = items[0]!.c.contactKey;
    if (contact !== null && (input.sentToday.get(contact) ?? 0) >= CHASE_LIMITS.perContactPerDay) {
      heldBack.push(...items.map((i) => i.c.requirement.id));
      continue;
    }
    if (contact !== null) input.sentToday.set(contact, (input.sentToday.get(contact) ?? 0) + 1);
    const times = items
      .map((i) => neededBy(i.c.requirement, i.c.shipment))
      .filter((d): d is Date => d !== null)
      .map((d) => d.getTime());
    chases.push({
      contactKey: key.startsWith('none:') ? null : key,
      items: items.map((i) => ({
        requirementId: i.c.requirement.id,
        shipmentId: i.c.shipment.id,
        docType: i.c.requirement.docType,
        chaseNumber: i.chaseNumber,
      })),
      chaseNumber: Math.max(...items.map((i) => i.chaseNumber)),
      neededBy: times.length ? new Date(Math.min(...times)) : null,
    });
  }
  return { chases, escalate, heldBack };
}

function soonest(cs: ChaseCandidate[]): number {
  const times = cs
    .map((c) => neededBy(c.requirement, c.shipment))
    .filter((d): d is Date => d !== null)
    .map((d) => d.getTime());
  return times.length ? Math.min(...times) : Number.MAX_SAFE_INTEGER;
}

/** Tone by chase number (06 §10 chase.draft): polite, then firm, then urgent. */
export function chaseTone(chaseNumber: number): 'polite' | 'firm' | 'urgent' {
  return chaseNumber <= 1 ? 'polite' : chaseNumber === 2 ? 'firm' : 'urgent';
}

/**
 * A chase's subject always names its shipments: a reply that starts a new email keeps the reference, so
 * the Operations Coordinator still links it in code (02 §3.1 step 5). Refs the AI left out go in front;
 * "KCS 10318" or "kcs-10318" count as written, "KCS-103181" does not.
 */
export function chaseSubject(subject: string, refs: string[]): string {
  const missing = [...new Set(refs)].filter((ref) => {
    const parts = ref.split(/[^A-Za-z0-9]+/).filter(Boolean);
    if (parts.length === 0) return false;
    const pattern = new RegExp(`(?<![A-Za-z0-9])${parts.join('[^A-Za-z0-9]?')}(?![A-Za-z0-9])`, 'i');
    return !pattern.test(subject);
  });
  if (missing.length === 0) return subject;
  const rest = subject.trim();
  return rest ? `${missing.join(', ')}: ${rest}` : missing.join(', ');
}

/**
 * The shipment flag from its missing documents (02 §3.3 step 6): needed within 48 hours blocks it;
 * within the lead time it needs attention.
 */
export function missingDocumentsFlag(
  missing: Array<Pick<ChaseRequirement, 'dueAt'>>,
  s: ChaseShipment,
  lead: LeadTimes,
  now: Date,
): 'blocked' | 'attention' | 'ok' {
  let flag: 'blocked' | 'attention' | 'ok' = 'ok';
  const window = (s.direction === 'import' ? lead.beforeEta : lead.beforeEtd) * HOUR;
  for (const r of missing) {
    const at = neededBy(r, s);
    if (!at) continue;
    const left = at.getTime() - now.getTime();
    if (left <= 48 * HOUR) return 'blocked';
    if (left <= window) flag = 'attention';
  }
  return flag;
}

/** "Will send tomorrow": the promised date's end of day, else 24 hours from now. */
export function snoozeUntil(promised: string | null, now: Date, timeZone: string): Date {
  if (promised && /^\d{4}-\d{2}-\d{2}$/.test(promised) && promised >= localDateString(now, timeZone)) {
    return zonedTime(addDays(promised, 1), '00:00', timeZone);
  }
  return new Date(now.getTime() + 24 * HOUR);
}
