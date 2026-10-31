import type { Mode, ObservationKind, RateUnit } from './enums';
import { convertMinor, type FxTable } from './freight/quote';
import { formatMoney } from './format';
import { observationPrice, shortDay } from './rate-memory';

// The shadow run's report (M14 §5, the sales tool): a forwarder's past emails become (a) their rate book,
// (b) what Marsa would have quoted next to what they sent, (c) a plain summary. Every number here is code's:
// totals and differences are computed from stored prices and the tenant's exchange rates, never read
// from the AI.

export interface ShadowObservation {
  kind: ObservationKind;
  mode: Mode;
  originCode: string | null;
  originText: string;
  destinationCode: string | null;
  destinationText: string;
  unit: RateUnit;
  equipment: string | null;
  priceMinor: number;
  currency: string;
  validTo: string | null;
  observedOn: string;
  party: string | null;
}

export interface ShadowRequest {
  messageId: string;
  receivedAt: Date;
  customer: string;
  lane: { mode: Mode; originCode: string; destinationCode: string } | null;
  laneText: string;
  outcome: 'priced' | 'no_rate' | 'ask_customer' | 'hand_to_person';
  /** What Marsa drafted (the recommended option), when it priced. */
  marsa: { totalMinor: number; currency: string; fromMemory: boolean } | null;
  /** The chargeable quantity priced (kg, W/M or containers) and its unit, to compare a per-unit price. */
  quantity: { qty: number; unit: RateUnit | null } | null;
  /** The forwarder's own quote in the same thread, if found. */
  sent: {
    priceMinor: number;
    currency: string;
    unit: RateUnit;
    equipment: string | null;
    sentAt: Date;
  } | null;
  /** How long Marsa took to draft it. */
  draftMs: number;
}

const laneKey = (mode: Mode, o: string, d: string) => `${mode}|${o}|${d}`;
const place = (code: string | null, text: string) => code ?? text.trim().toLowerCase();

export interface RateBookLane {
  key: string;
  title: string;
  mode: Mode;
  modeText: string;
  rows: Array<{ kind: 'Sold' | 'Bought'; party: string; price: string; date: string; validity: string }>;
}

const MODE_TEXT: Record<Mode, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };

/** Observations grouped by lane, busiest lanes first, each lane newest first. */
export function rateBook(observations: ShadowObservation[]): RateBookLane[] {
  const lanes = new Map<string, { lane: RateBookLane; latest: string; seen: ShadowObservation[] }>();
  for (const o of observations) {
    const key = laneKey(
      o.mode,
      place(o.originCode, o.originText),
      place(o.destinationCode, o.destinationText),
    );
    const entry = lanes.get(key) ?? {
      lane: {
        key,
        title: `${o.originText} → ${o.destinationText}`,
        mode: o.mode,
        modeText: MODE_TEXT[o.mode],
        rows: [],
      },
      latest: '',
      seen: [],
    };
    entry.seen.push(o);
    if (o.observedOn > entry.latest) entry.latest = o.observedOn;
    lanes.set(key, entry);
  }
  return [...lanes.values()]
    .sort(
      (a, b) =>
        b.seen.length - a.seen.length ||
        (a.latest < b.latest ? 1 : -1) ||
        a.lane.key.localeCompare(b.lane.key),
    )
    .map(({ lane, seen }) => ({
      ...lane,
      // Newest first, by the day it was seen (not by the day's words).
      rows: [...seen]
        .sort((a, b) => (a.observedOn < b.observedOn ? 1 : a.observedOn > b.observedOn ? -1 : 0))
        .map((o) => ({
          kind: o.kind === 'sold' ? ('Sold' as const) : ('Bought' as const),
          party: o.party ?? '-',
          price: observationPrice(o),
          date: shortDay(o.observedOn),
          validity: o.validTo ? `to ${shortDay(o.validTo)}` : '-',
        })),
    }));
}

const QTY_UNITS: Record<Mode, RateUnit[]> = {
  air: ['per_kg'],
  sea_lcl: ['per_wm', 'per_cbm'],
  sea_fcl: ['per_20', 'per_40', 'per_40hc'],
  road: ['per_kg'],
};

/**
 * What the forwarder charged, as a total comparable with Marsa's: a total as written, or a per-unit
 * price times the quantity Marsa priced when the units agree (a 40HC price for a 40HC request). Null when
 * the two cannot be compared honestly.
 */
export function sentTotal(r: Pick<ShadowRequest, 'sent' | 'quantity' | 'lane'>): number | null {
  if (!r.sent) return null;
  if (r.sent.unit === 'per_shipment') return r.sent.priceMinor;
  if (!r.quantity || !r.lane) return null;
  const sameUnit =
    r.quantity.unit === r.sent.unit ||
    (r.quantity.unit === null && QTY_UNITS[r.lane.mode].includes(r.sent.unit));
  return sameUnit && QTY_UNITS[r.lane.mode].includes(r.sent.unit)
    ? Math.round(r.sent.priceMinor * r.quantity.qty)
    : null;
}

/** "45 min", "3 h 10 min", "2 days". */
export function durationText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `${Math.round(h / 24)} days`;
}

export interface ShadowRow {
  date: string;
  customer: string;
  lane: string;
  sent: string;
  marsa: string;
  difference: string;
  /** In the tenant's currency, sent − Marsa (positive: Marsa would have been cheaper). Null: not comparable. */
  differenceMinor: number | null;
  theirTime: string;
  marsaTime: string;
}

const OUTCOME: Record<Exclude<ShadowRequest['outcome'], 'priced'>, string> = {
  no_rate: 'No price in memory',
  ask_customer: 'Asks for details',
  hand_to_person: 'Left to a person',
};

export function shadowRows(requests: ShadowRequest[], fx: FxTable, timeZone: string): ShadowRow[] {
  const day = (d: Date) => shortDay(new Intl.DateTimeFormat('en-CA', { timeZone }).format(d));
  return [...requests]
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
    .map((r) => {
      const total = sentTotal(r);
      const sentInBase = total !== null && r.sent ? convertMinor(total, r.sent.currency, fx.base, fx) : null;
      const marsaInBase = r.marsa ? convertMinor(r.marsa.totalMinor, r.marsa.currency, fx.base, fx) : null;
      const differenceMinor = sentInBase !== null && marsaInBase !== null ? sentInBase - marsaInBase : null;
      return {
        date: day(r.receivedAt),
        customer: r.customer,
        lane: r.laneText,
        sent: r.sent
          ? total !== null
            ? formatMoney(total, r.sent.currency)
            : observationPrice({ ...r.sent })
          : 'Not found',
        marsa: r.marsa
          ? `${formatMoney(r.marsa.totalMinor, r.marsa.currency)}${r.marsa.fromMemory ? ' (memory)' : ''}`
          : OUTCOME[r.outcome as keyof typeof OUTCOME],
        difference:
          differenceMinor === null
            ? '-'
            : differenceMinor === 0
              ? 'Same'
              : `${differenceMinor > 0 ? '+' : '-'}${formatMoney(Math.abs(differenceMinor), fx.base)}`,
        differenceMinor,
        theirTime: r.sent ? durationText(r.sent.sentAt.getTime() - r.receivedAt.getTime()) : '-',
        marsaTime: durationText(r.draftMs),
      };
    });
}

export interface ShadowSummary {
  requests: number;
  priced: number;
  lanesWithMemory: number;
  lanesWithout: number;
  sentFound: number;
  biggest: Array<{ customer: string; lane: string; date: string; difference: string }>;
  lines: string[];
}

/** The plain summary: requests, lanes with and without a price in memory, the three biggest differences. */
export function shadowSummary(
  requests: ShadowRequest[],
  observations: ShadowObservation[],
  rows: ShadowRow[],
): ShadowSummary {
  const remembered = new Set(
    observations.map((o) =>
      laneKey(o.mode, place(o.originCode, o.originText), place(o.destinationCode, o.destinationText)),
    ),
  );
  const lanes = new Map<string, boolean>();
  for (const r of requests)
    if (r.lane) {
      const key = laneKey(r.lane.mode, r.lane.originCode, r.lane.destinationCode);
      lanes.set(key, remembered.has(key));
    }
  const withMemory = [...lanes.values()].filter(Boolean).length;
  const biggest = rows
    .filter((r) => r.differenceMinor !== null && r.differenceMinor !== 0)
    .sort((a, b) => Math.abs(b.differenceMinor!) - Math.abs(a.differenceMinor!))
    .slice(0, 3)
    .map((r) => ({ customer: r.customer, lane: r.lane, date: r.date, difference: r.difference }));
  const priced = requests.filter((r) => r.outcome === 'priced').length;
  const sentFound = requests.filter((r) => r.sent !== null).length;
  const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return {
    requests: requests.length,
    priced,
    lanesWithMemory: withMemory,
    lanesWithout: lanes.size - withMemory,
    sentFound,
    biggest,
    lines: [
      `${s(requests.length, 'quote request', 'quote requests')} found; Marsa drafted a price for ${priced}.`,
      `${s(withMemory, 'lane has', 'lanes have')} a price in memory; ${s(lanes.size - withMemory, 'lane has', 'lanes have')} none yet.`,
      `Your own quote was found in the thread for ${s(sentFound, 'request', 'requests')}.`,
      ...(biggest.length
        ? [
            `The biggest differences: ${biggest.map((b) => `${b.customer}, ${b.lane} (${b.difference})`).join('; ')}.`,
          ]
        : []),
    ],
  };
}
