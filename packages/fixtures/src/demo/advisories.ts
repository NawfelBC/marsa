import type { AdvisoryItem } from '@marsa/core/advisories';
import type { SeedQuote, SeedShipment } from './types';

// Disruption Watch in the demo (M16, B264): two advisories from the fictional Meridian Container Line,
// already read, that touch the demo company's work: an emergency surcharge on UAE cargo and a port switch
// with shorter free time at Jebel Ali. A few background shipments and two sent quotes are on Meridian
// (`onMeridian`), chosen last and without a random stream, so the rest of the dataset stays as it was.

export const MERIDIAN = 'sp_meridian';
export const MERIDIAN_NAME = 'Meridian Container Line';

export interface DemoAdvisory {
  key: string;
  title: string;
  /** Days from the anchor. */
  advisoryDay: number;
  effectiveDay: number;
  /** As the advisory email said it. */
  text: string;
  items: Array<Omit<AdvisoryItem, 'effectiveDate'> & { effectiveDay: number | null }>;
}

export const DEMO_ADVISORIES: DemoAdvisory[] = [
  {
    key: 'meridian_eos',
    title: 'Customer Advisory: Emergency Operations Surcharge, Arabian Gulf',
    advisoryDay: -1,
    effectiveDay: 2,
    text: [
      'Dear valued customer,',
      '',
      'Due to continued disruption to vessel operations in the region, Meridian Container Line will apply an Emergency Operations Surcharge (EOS) on all cargo to and from UAE ports.',
      '',
      'EOS: USD 150 per 20ft and USD 300 per 40ft container, for all cargo loaded on or after the effective date.',
      'Dangerous goods: an additional USD 100 per container.',
      '',
      'Meridian Container Line, Customer Service',
    ].join('\n'),
    items: [
      {
        change: 'surcharge',
        title: 'Emergency Operations Surcharge (EOS)',
        amountMinor: 15_000,
        currency: 'USD',
        basis: 'per_20',
        ports: ['AE'],
        cargo: [],
        effectiveDay: null,
        source: 'EOS: USD 150 per 20ft',
      },
      {
        change: 'surcharge',
        title: 'Emergency Operations Surcharge (EOS)',
        amountMinor: 30_000,
        currency: 'USD',
        basis: 'per_40',
        ports: ['AE'],
        cargo: [],
        effectiveDay: null,
        source: 'USD 300 per 40ft container',
      },
      {
        change: 'surcharge',
        title: 'EOS on dangerous goods',
        amountMinor: 10_000,
        currency: 'USD',
        basis: 'per_container',
        ports: ['AE'],
        cargo: ['dg'],
        effectiveDay: null,
        source: 'Dangerous goods: an additional USD 100 per container.',
      },
    ],
  },
  {
    key: 'meridian_port',
    title: 'Service update: Jebel Ali calls on the Gulf–India service move to Khor Fakkan',
    advisoryDay: 0,
    effectiveDay: 7,
    text: [
      'Dear customer,',
      '',
      'To protect schedule reliability, vessels on our Gulf–India (GIX) service will call Khor Fakkan instead of Jebel Ali.',
      'Cargo booked to or from Jebel Ali will be discharged or loaded at Khor Fakkan; onward trucking to Jebel Ali is for the merchant’s account.',
      'Free time at Khor Fakkan for this cargo is 4 days instead of 7.',
      '',
      'Meridian Container Line, Network Operations',
    ].join('\n'),
    items: [
      {
        change: 'port_change',
        title: 'Jebel Ali calls move to Khor Fakkan; trucking to Jebel Ali for the merchant’s account',
        amountMinor: null,
        currency: null,
        basis: 'unknown',
        ports: ['AEJEA'],
        cargo: [],
        effectiveDay: null,
        source: 'Cargo booked to or from Jebel Ali will be discharged or loaded at Khor Fakkan',
      },
      {
        change: 'free_time_change',
        title: 'Free time 4 days instead of 7',
        amountMinor: null,
        currency: null,
        basis: 'unknown',
        ports: ['AEJEA', 'AEKLF'],
        cargo: [],
        effectiveDay: null,
        source: 'Free time at Khor Fakkan for this cargo is 4 days instead of 7.',
      },
    ],
  },
];

// An anchor offset in days, whatever its form ({ days, at } or minutes and hours).
const day = (o: SeedShipment['etd']) =>
  o === undefined
    ? null
    : 'at' in o
      ? o.days
      : (o.days ?? 0) + (o.hours ?? 0) / 24 + (o.minutes ?? 0) / 1440 + (o.seconds ?? 0) / 86_400;
const byRef = (a: { ref: string }, b: { ref: string }) => a.ref.localeCompare(b.ref);

/**
 * Puts the advisories' targets on Meridian: two background FCL exports from Jebel Ali not yet sailed
 * (sailing after the surcharge starts, day 2) and one FCL import into Jebel Ali arriving after the port switch,
 * none with a carrier's tracking email; and the latest two sent FCL quotes from Jebel Ali still valid when
 * the surcharge starts, each given a priced option on Meridian so a revised quote can carry the surcharge.
 */
export function onMeridian(shipments: SeedShipment[], background: Set<SeedShipment>, quotes: SeedQuote[]) {
  const quiet = (s: SeedShipment) =>
    background.has(s) &&
    s.mode === 'sea_fcl' &&
    !(s.milestones ?? []).some((m) => m.source === 'carrier_email');
  const exports = shipments
    .filter(
      (s) =>
        quiet(s) &&
        s.direction === 'export' &&
        s.origin[0] === 'AEJEA' &&
        ['booked', 'documents_pending'].includes(s.stage) &&
        (day(s.etd) ?? -1) >= 2,
    )
    .sort(byRef)
    .slice(0, 2);
  const imports = shipments
    .filter(
      (s) =>
        quiet(s) &&
        s.direction === 'import' &&
        s.destination[0] === 'AEJEA' &&
        s.stage === 'in_transit' &&
        (day(s.eta) ?? -1) >= 7,
    )
    .sort(byRef)
    .slice(0, 1);
  for (const s of [...exports, ...imports]) s.carrier = MERIDIAN;

  // Still valid when the surcharge starts (no validity: open until a person closes it).
  const valid = (q: SeedQuote) => q.validUntil === undefined || (day(q.validUntil) ?? 0) >= 2;
  const sent = quotes
    .filter((q) => q.status === 'sent' && q.mode === 'sea_fcl' && q.origin[0] === 'AEJEA' && valid(q))
    .sort((a, b) => b.number.localeCompare(a.number))
    .slice(0, 2);
  for (const q of sent) {
    const containers =
      Array.isArray(q.cargo.containers) && q.cargo.containers.length
        ? (q.cargo.containers as Array<{ type: string; count: number }>)
        : [{ type: '20GP', count: 2 }];
    q.cargo = { ...q.cargo, containers };
    q.options = q.options.map((o, i) => {
      const total = Number(o.totalMinor ?? 0);
      const currency = String(o.currency ?? 'AED');
      // Cost and margin as the Pricing Officer prices: a 14% markup on cost, the sell rounded already.
      const cost = Math.round(total / 1.14);
      const units = containers.reduce((n, c) => n + c.count, 0);
      return {
        id: String(o.id ?? String.fromCharCode(65 + i)),
        label: String(o.label ?? `Option ${String.fromCharCode(65 + i)}`),
        routing: 'direct',
        transitDays: typeof o.transitDays === 'number' ? o.transitDays : null,
        carrier: i === 0 ? MERIDIAN_NAME : null,
        currency,
        costMinor: cost,
        totalMinor: total,
        marginMinor: total - cost,
        markupPercent: Math.round(((total - cost) / cost) * 1000) / 10,
        lines: [
          {
            code: 'FRT',
            label: 'Ocean freight and local charges',
            basis: `${units} × ${containers[0]!.type}${i === 0 ? `, ${MERIDIAN_NAME}` : ''}`,
            costMinor: cost,
            sellMinor: total,
            vatCategory: 'zero',
          },
        ],
        rateRefs: [],
        pivot: false,
        recommended: i === 0,
      };
    });
  }
  return { shipments: [...exports, ...imports].map((s) => s.ref), quotes: sent.map((q) => q.number) };
}
