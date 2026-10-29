import { formatMoney } from '../format';
import { addDays, localDateString } from '../time';
import { atPlace, type StoredMilestone } from './milestones';

// Free time, demurrage and detention (FEATURES-WOW §6.2, 03 §9), per container, in code:
// - demurrage runs from the actual discharge to the full gate-out; last free day = discharge date + free days;
// - detention runs from the full gate-out to the empty return.
// Free days come from the arrival notice, then an agreement in settings, then the tenant default, and the
// source is always shown. Without any, the clock is "free time unknown": a person is asked, nothing is
// assumed. Money is shown only when a per-day rate is in the tenant's data.

export type FreeDaysSource = 'arrival_notice' | 'agreement' | 'tenant_default';

export interface PerDayRate {
  amountMinor: number;
  currency: string;
  source: 'arrival_notice' | 'agreement' | 'tariff';
}

export interface FreeDays {
  days: number;
  source: FreeDaysSource;
}

export const FREE_DAYS_SOURCE_WORDS: Record<FreeDaysSource, string> = {
  arrival_notice: 'from the arrival notice',
  agreement: 'from your agreement',
  tenant_default: 'your default',
};

/** The first known of: arrival notice, agreement, tenant default. Null means unknown. */
export function resolveFreeDays(input: {
  arrivalNotice: number | null;
  agreement: number | null;
  tenantDefault: number | null;
}): FreeDays | null {
  const valid = (n: number | null) => n !== null && Number.isInteger(n) && n >= 0 && n <= 60;
  if (valid(input.arrivalNotice)) return { days: input.arrivalNotice!, source: 'arrival_notice' };
  if (valid(input.agreement)) return { days: input.agreement!, source: 'agreement' };
  if (valid(input.tenantDefault)) return { days: input.tenantDefault!, source: 'tenant_default' };
  return null;
}

export type ClockKind = 'demurrage' | 'detention';

export interface Clock {
  container: string;
  kind: ClockKind;
  /** not_started: nothing yet · running · stopped: ended (gate-out / empty return) · unknown: no free days. */
  status: 'not_started' | 'running' | 'stopped' | 'unknown';
  /** Local dates (YYYY-MM-DD). */
  startedOn: string | null;
  lastFreeDay: string | null;
  endedOn: string | null;
  /** Days from today to the last free day (0 = today is the last free day, negative = over). */
  daysLeft: number | null;
  /** Days charged beyond the free time (running or at its end). */
  daysOver: number;
  freeDays: FreeDays | null;
  /** daysOver × the per-day rate, only when a rate is known. */
  costMinor: number | null;
  rate: PerDayRate | null;
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The first actual milestone of a kind for this container (a container-less report counts for all). */
function actualOn(milestones: StoredMilestone[], container: string, kind: StoredMilestone['kind']) {
  return milestones
    .filter(
      (m) =>
        m.kind === kind &&
        m.classifier === 'actual' &&
        (m.containerNumber === null || m.containerNumber === container),
    )
    .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
}

function clock(input: {
  container: string;
  kind: ClockKind;
  start: Date | null;
  end: Date | null;
  freeDays: FreeDays | null;
  rate: PerDayRate | null;
  today: string;
  timeZone: string;
}): Clock {
  const base = {
    container: input.container,
    kind: input.kind,
    freeDays: input.freeDays,
    rate: input.rate,
  };
  if (!input.start)
    return {
      ...base,
      status: 'not_started',
      startedOn: null,
      lastFreeDay: null,
      endedOn: null,
      daysLeft: null,
      daysOver: 0,
      costMinor: null,
    };
  const startedOn = localDateString(input.start, input.timeZone);
  const endedOn = input.end ? localDateString(input.end, input.timeZone) : null;
  if (!input.freeDays)
    return {
      ...base,
      status: endedOn ? 'stopped' : 'unknown',
      startedOn,
      lastFreeDay: null,
      endedOn,
      daysLeft: null,
      daysOver: 0,
      costMinor: null,
    };
  const lastFreeDay = addDays(startedOn, input.freeDays.days);
  const until = endedOn ?? input.today;
  const daysOver = Math.max(0, daysBetween(lastFreeDay, until));
  return {
    ...base,
    status: endedOn ? 'stopped' : 'running',
    startedOn,
    lastFreeDay,
    endedOn,
    daysLeft: endedOn ? null : daysBetween(input.today, lastFreeDay),
    daysOver,
    costMinor: input.rate ? daysOver * input.rate.amountMinor : null,
  };
}

/** Both clocks of every container, from the shipment's actual milestones. */
export function freeTimeClocks(input: {
  containers: string[];
  milestones: StoredMilestone[];
  demurrage: { freeDays: FreeDays | null; rate: PerDayRate | null };
  detention: { freeDays: FreeDays | null; rate: PerDayRate | null };
  now: Date;
  timeZone: string;
}): Clock[] {
  const today = localDateString(input.now, input.timeZone);
  return input.containers.flatMap((container) => {
    const discharged = actualOn(input.milestones, container, 'discharged');
    const gateOut = actualOn(input.milestones, container, 'gate_out');
    const empty = actualOn(input.milestones, container, 'empty_returned');
    return [
      clock({
        container,
        kind: 'demurrage',
        start: discharged?.at ?? null,
        end: gateOut?.at ?? null,
        ...input.demurrage,
        today,
        timeZone: input.timeZone,
      }),
      clock({
        container,
        kind: 'detention',
        start: gateOut?.at ?? null,
        end: empty?.at ?? null,
        ...input.detention,
        today,
        timeZone: input.timeZone,
      }),
    ];
  });
}

/**
 * The alert to send now for a running clock: the most urgent threshold reached and not sent yet (3, 1, 0
 * days left by default). A clock already past several thresholds sends only the most urgent.
 */
export function alertDue(c: Clock, thresholds: number[], sent: number[]): number | null {
  if (c.status !== 'running' || c.daysLeft === null) return null;
  const reached = thresholds.filter((t) => c.daysLeft! <= t).sort((a, b) => a - b);
  const mostUrgent = reached[0];
  if (mostUrgent === undefined) return null;
  // Once a more urgent alert went out, a less urgent one is never sent after it.
  // (-1 records "free time unknown" was asked, not an alert.)
  if (sent.some((s) => s >= 0 && s <= mostUrgent)) return null;
  return mostUrgent;
}

/** The most pressing clock of a shipment (the Shipments chip, Home's "Coming up"). */
export function mostPressing(clocks: Clock[], warnWithinDays: number): Clock | null {
  const running = clocks.filter((c) => c.status === 'running' && c.daysLeft !== null);
  const urgent = running.sort((a, b) => a.daysLeft! - b.daysLeft!)[0];
  if (urgent && urgent.daysLeft! <= warnWithinDays) return urgent;
  return clocks.find((c) => c.status === 'unknown') ?? null;
}

export interface FreeTimeChip {
  label: string;
  tone: 'warn' | 'crit' | 'muted';
  /** The container the chip is about, and its days left (null when unknown). */
  container?: string;
  daysLeft?: number | null;
}

/** "in 2 days", "tomorrow", "today", "3 days over": when a container's free time ends. */
export function freeTimeEnds(daysLeft: number): string {
  if (daysLeft > 1) return `in ${daysLeft} days`;
  if (daysLeft === 1) return 'tomorrow';
  if (daysLeft === 0) return 'today';
  return `${-daysLeft} ${daysLeft === -1 ? 'day' : 'days'} over`;
}

/** "2 days free" (orange), "Last free day" and "3 days over" (red), "Free time unknown". */
export function freeTimeChip(c: Clock | null): FreeTimeChip | null {
  if (!c) return null;
  const about = { container: c.container, daysLeft: c.daysLeft };
  if (c.status === 'unknown') return { label: 'Free time unknown', tone: 'muted', ...about };
  if (c.daysLeft === null) return null;
  if (c.daysLeft > 1) return { label: `${c.daysLeft} days free`, tone: 'warn', ...about };
  if (c.daysLeft === 1) return { label: '1 day free', tone: 'warn', ...about };
  if (c.daysLeft === 0) return { label: 'Last free day', tone: 'crit', ...about };
  const over = -c.daysLeft;
  return { label: `${over} ${over === 1 ? 'day' : 'days'} over`, tone: 'crit', ...about };
}

/** "Last free day Thu 29 Oct · 2 days left · 5 days from the arrival notice · AED 450 a day". */
export function freeTimeLine(c: Clock, dayText: (date: string) => string): string {
  const what = c.kind === 'demurrage' ? 'Demurrage' : 'Detention';
  if (c.status === 'unknown') return `${what}: free time unknown`;
  if (!c.freeDays || !c.lastFreeDay) return `${what}: not started`;
  const parts = [`Last free day ${dayText(c.lastFreeDay)}`];
  if (c.status === 'running' && c.daysLeft !== null)
    parts.push(
      c.daysLeft > 0
        ? `${c.daysLeft} ${c.daysLeft === 1 ? 'day' : 'days'} left`
        : c.daysLeft === 0
          ? 'today'
          : `${-c.daysLeft} ${c.daysLeft === -1 ? 'day' : 'days'} over`,
    );
  if (c.status === 'stopped') parts.push(c.daysOver > 0 ? `ended ${c.daysOver} days over` : 'ended in time');
  parts.push(`${c.freeDays.days} free days ${FREE_DAYS_SOURCE_WORDS[c.freeDays.source]}`);
  if (c.rate) parts.push(`${formatMoney(c.rate.amountMinor, c.rate.currency)} a day`);
  return `${what}: ${parts.join(' · ')}`;
}

/**
 * A per-day charge printed on the arrival notice ("Demurrage per day after free time AED 450"): only a
 * line that names the clock and says it is per day, with its currency. Anything else is not a rate.
 */
export function perDayRateFromCharges(
  charges: Array<{ description: string | null; amount: number | null; currency: string | null }>,
  kind: ClockKind,
): PerDayRate | null {
  const perDay = /(per\s*day|\/\s*day|daily|يومي|في اليوم)/i;
  const names = kind === 'demurrage' ? /(demurrage|غرامة تأخير)/i : /(detention|احتجاز)/i;
  const line = charges.find(
    (c) => c.description && names.test(c.description) && perDay.test(c.description) && c.amount !== null,
  );
  if (!line || !line.currency || !/^[A-Z]{3}$/.test(line.currency) || line.amount! <= 0) return null;
  const exponent = line.currency === 'KWD' || line.currency === 'BHD' || line.currency === 'OMR' ? 3 : 2;
  return {
    amountMinor: Math.round(line.amount! * 10 ** exponent),
    currency: line.currency,
    source: 'arrival_notice',
  };
}

export interface TrackingRulesLike {
  defaultFreeDays: number | null;
  defaultDetentionFreeDays: number | null;
  freeTimeAlertDays: number[];
  agreements: Array<{
    organizationId: string;
    freeDays: number | null;
    detentionFreeDays: number | null;
    perDayRateMinor: number | null;
    currency: string;
  }>;
}

/**
 * One shipment's clocks from its facts: milestones, the newest arrival notice (free days, charges) and
 * the tenant's tracking settings (the customer's agreement wins over the carrier's). The single
 * definition behind the scan, the Shipments chip, the detail page and Home.
 */
export function clocksFromFacts(input: {
  containers: string[];
  customerId: string | null;
  carrierId: string | null;
  milestones: StoredMilestone[];
  /** The shipment's destination: only a discharge or gate-out there starts or stops its clocks (B181). */
  destination: { code: string | null; name: string | null };
  notice: {
    freeTimeDays: number | null;
    charges: Array<{ description: string | null; amount: number | null; currency: string | null }>;
  } | null;
  tracking: TrackingRulesLike;
  now: Date;
  timeZone: string;
}): Clock[] {
  const t = input.tracking;
  const agreement =
    t.agreements.find((a) => a.organizationId === input.customerId) ??
    t.agreements.find((a) => a.organizationId === input.carrierId) ??
    null;
  const agreedRate: PerDayRate | null =
    agreement?.perDayRateMinor != null
      ? { amountMinor: agreement.perDayRateMinor, currency: agreement.currency, source: 'agreement' }
      : null;
  return freeTimeClocks({
    containers: input.containers.filter(Boolean),
    milestones: input.milestones.filter(
      (m) => (m.kind !== 'discharged' && m.kind !== 'gate_out') || atPlace(m, input.destination),
    ),
    demurrage: {
      freeDays: resolveFreeDays({
        arrivalNotice: input.notice?.freeTimeDays ?? null,
        agreement: agreement?.freeDays ?? null,
        tenantDefault: t.defaultFreeDays,
      }),
      rate: (input.notice ? perDayRateFromCharges(input.notice.charges, 'demurrage') : null) ?? agreedRate,
    },
    detention: {
      freeDays: resolveFreeDays({
        arrivalNotice: null,
        agreement: agreement?.detentionFreeDays ?? null,
        tenantDefault: t.defaultDetentionFreeDays,
      }),
      rate: input.notice ? perDayRateFromCharges(input.notice.charges, 'detention') : null,
    },
    now: input.now,
    timeZone: input.timeZone,
  });
}

/** The free-time pressure the shipment status reads (§7 "on track"): within the alert window only. */
export function freeTimePressure(
  clocks: Clock[],
  alertDays: number[],
): { daysLeft: number; container: string } | null {
  const window = Math.max(0, ...alertDays);
  const c = mostPressing(clocks, window);
  return c && c.status === 'running' && c.daysLeft !== null
    ? { daysLeft: c.daysLeft, container: c.container }
    : null;
}
