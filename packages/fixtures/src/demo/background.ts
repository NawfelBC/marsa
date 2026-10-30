import type { AnchorOffset } from '@marsa/core/anchor';
import type { DocType, Mode, ShipmentDirection, ShipmentStage } from '@marsa/core/enums';
import { SHIPMENT_STAGES } from '@marsa/core/enums';
import { containerCheckDigit } from '@marsa/core/refs';
import {
  ALL_DEMO_ORGANIZATIONS,
  BACKGROUND_CONSIGNEE_KEYS,
  SHIPPING_CUSTOMER_KEYS,
  BACKGROUND_SHIPPER_KEYS,
} from './organizations';
import { doc, requirements, type RequirementPlan } from './requirements';
import type { Rng } from './rng';
import { minutesOf, wallClock } from './time';
import type { SeedMessage, SeedShipment } from './types';

// Background shipments around the fixed points (09 §1.6): realistic lanes and dates, every stage
// consistent with its dates, requirements from the templates with documents for whatever is due. The
// counts that the Shipments KPIs show are hit exactly; build.ts verifies them.

type Family = 'sea' | 'air' | 'road';

interface Lane {
  family: Family;
  direction: ShipmentDirection;
  origin: [string, string];
  destination: [string, string];
  transitDays: [number, number];
}

const JEA: [string, string] = ['AEJEA', 'Jebel Ali'];
const DXB: [string, string] = ['AEDXB', 'Dubai'];

const LANES: Lane[] = [
  ...(
    [
      [
        ['CNSHA', 'Shanghai'],
        [18, 24],
      ],
      [
        ['CNNGB', 'Ningbo'],
        [17, 23],
      ],
      [
        ['CNSHK', 'Shekou'],
        [16, 21],
      ],
      [
        ['INNSA', 'Nhava Sheva'],
        [5, 8],
      ],
      [
        ['INMUN', 'Mundra'],
        [4, 7],
      ],
      [
        ['BRSSZ', 'Santos'],
        [26, 32],
      ],
      [
        ['DEHAM', 'Hamburg'],
        [20, 26],
      ],
      [
        ['ITGOA', 'Genoa'],
        [16, 20],
      ],
      [
        ['TRAMR', 'Ambarli'],
        [14, 18],
      ],
      [
        ['VNSGN', 'Ho Chi Minh'],
        [15, 20],
      ],
      [
        ['KRPUS', 'Busan'],
        [20, 25],
      ],
      [
        ['PKKHI', 'Karachi'],
        [4, 6],
      ],
    ] as Array<[[string, string], [number, number]]>
  ).map(([origin, transitDays]) => ({
    family: 'sea' as const,
    direction: 'import' as const,
    origin,
    destination: JEA,
    transitDays,
  })),
  ...(
    [
      [
        ['INMUN', 'Mundra'],
        [4, 6],
      ],
      [
        ['INNSA', 'Nhava Sheva'],
        [5, 8],
      ],
      [
        ['KEMBA', 'Mombasa'],
        [10, 14],
      ],
      [
        ['TZDAR', 'Dar es Salaam'],
        [12, 16],
      ],
      [
        ['SAJED', 'Jeddah'],
        [8, 11],
      ],
      [
        ['SADMM', 'Dammam'],
        [2, 4],
      ],
      [
        ['NGLOS', 'Lagos'],
        [20, 26],
      ],
      [
        ['PKKHI', 'Karachi'],
        [4, 6],
      ],
    ] as Array<[[string, string], [number, number]]>
  ).map(([destination, transitDays]) => ({
    family: 'sea' as const,
    direction: 'export' as const,
    origin: JEA,
    destination,
    transitDays,
  })),
  ...(
    [
      [
        ['CNSZX', 'Shenzhen'],
        [1, 2],
      ],
      [
        ['CNPVG', 'Shanghai'],
        [1, 2],
      ],
      [
        ['HKHKG', 'Hong Kong'],
        [1, 2],
      ],
      [
        ['DEFRA', 'Frankfurt'],
        [1, 1],
      ],
      [
        ['ITMXP', 'Milan'],
        [1, 1],
      ],
      [
        ['INBOM', 'Mumbai'],
        [1, 1],
      ],
      [
        ['KRICN', 'Seoul'],
        [1, 2],
      ],
      [
        ['JPKIX', 'Osaka'],
        [1, 2],
      ],
    ] as Array<[[string, string], [number, number]]>
  ).map(([origin, transitDays]) => ({
    family: 'air' as const,
    direction: 'import' as const,
    origin,
    destination: DXB,
    transitDays,
  })),
  ...(
    [
      [
        ['KZALA', 'Almaty'],
        [1, 1],
      ],
      [
        ['UZTAS', 'Tashkent'],
        [1, 1],
      ],
      [
        ['KENBO', 'Nairobi'],
        [1, 1],
      ],
      [
        ['GBLHR', 'London'],
        [1, 1],
      ],
      [
        ['AZGYD', 'Baku'],
        [1, 1],
      ],
      [
        ['DEFRA', 'Frankfurt'],
        [1, 1],
      ],
    ] as Array<[[string, string], [number, number]]>
  ).map(([destination, transitDays]) => ({
    family: 'air' as const,
    direction: 'export' as const,
    origin: DXB,
    destination,
    transitDays,
  })),
  ...(
    [
      [
        ['SARUH', 'Riyadh'],
        [2, 4],
      ],
      [
        ['SADMM', 'Dammam'],
        [2, 3],
      ],
      [
        ['OMMCT', 'Muscat'],
        [1, 1],
      ],
      [
        ['QADOH', 'Doha'],
        [1, 2],
      ],
      [
        ['BHBAH', 'Manama'],
        [2, 3],
      ],
      [
        ['KWKWI', 'Kuwait'],
        [2, 4],
      ],
    ] as Array<[[string, string], [number, number]]>
  ).flatMap(([city, transitDays]) => [
    { family: 'road' as const, direction: 'export' as const, origin: JEA, destination: city, transitDays },
    { family: 'road' as const, direction: 'import' as const, origin: city, destination: JEA, transitDays },
  ]),
];

const SEA_CARRIERS = ['msc', 'maersk', 'cma_cgm', 'hapag', 'one'];
const AIR_CARRIERS = ['emirates', 'qatar', 'lufthansa', 'turkish'];
const AIRLINE_PREFIX: Record<string, string> = {
  emirates: '176',
  qatar: '157',
  lufthansa: '020',
  turkish: '235',
};
const OWNER_CODES: Record<string, string> = {
  msc: 'MSCU',
  maersk: 'MAEU',
  cma_cgm: 'CMAU',
  hapag: 'HLXU',
  one: 'ONEU',
};
const COMMODITIES: Record<Family, string[]> = {
  sea: [
    'Ceramic tiles',
    'Furniture',
    'Auto spare parts',
    'Rice',
    'Garments',
    'Steel coils',
    'Electronics',
    'Tyres',
    'Spices',
    'Home appliances',
  ],
  air: [
    'Mobile phone accessories',
    'Pharmaceuticals',
    'Machine parts',
    'Fashion samples',
    'Medical devices',
    'Cosmetics',
    'Watches',
  ],
  road: ['Foodstuff', 'Building materials', 'Air conditioners', 'Textiles', 'Furniture', 'Beverages'],
};

function containerNumber(rng: Rng, owner: string): string {
  const serial = String(rng.int(100000, 999999));
  const first10 = `${owner}${serial}`;
  return `${first10}${containerCheckDigit(first10)}`;
}

/** AWB: 3-digit airline prefix + 7-digit serial + serial mod 7. */
function awbNumber(rng: Rng, carrier: string): string {
  const serial = rng.int(1000000, 9999999);
  return `${AIRLINE_PREFIX[carrier] ?? '176'}${serial}${serial % 7}`;
}

/** A local day offset + random working-ish time, as a minute offset from now. */
function dayAt(rng: Rng, day: number, from = 6 * 60, to = 22 * 60): AnchorOffset {
  let minute = rng.int(from, to);
  // Nothing in the background happens between 09:39 and now: the 09:40 email batch is the latest
  // activity on the first Shipments page (09 §1.5).
  if (day === 0 && minute >= 9 * 60 + 39 && minute < 9 * 60 + 47) minute = 9 * 60 + 20;
  return { minutes: day * 1440 + minute - (9 * 60 + 46) };
}

const inWeek = (o: AnchorOffset) => {
  const { day } = wallClock(o);
  return day >= -1 && day <= 5;
};

const NOW: AnchorOffset = { minutes: 0 };
const before = (a: AnchorOffset, b: AnchorOffset) => minutesOf(a) < minutesOf(b);
const plusDays = (o: AnchorOffset, days: number): AnchorOffset => ({ minutes: minutesOf(o) + days * 1440 });

function modeFor(rng: Rng, family: Family): Mode {
  if (family === 'air') return 'air';
  if (family === 'road') return 'road';
  return rng.chance(0.25) ? 'sea_lcl' : 'sea_fcl';
}

function stageFromDates(etd: AnchorOffset, eta: AnchorOffset, rng: Rng): ShipmentStage {
  if (before(NOW, etd)) return rng.chance(0.5) ? 'booked' : 'documents_pending';
  if (before(NOW, eta)) return 'in_transit';
  const r = rng.next();
  return r < 0.25 ? 'arrived' : r < 0.5 ? 'customs' : 'delivered';
}

const STAGE_ORDER = (s: ShipmentStage) => SHIPMENT_STAGES.indexOf(s);

export interface BackgroundOptions {
  rng: Rng;
  arrivals: Record<Family, number>;
  departures: number;
  /** Background active shipments in total (arrivals + departures + the rest). */
  activeTotal: number;
  closed: number;
}

interface Draft {
  lane: Lane;
  etd: AnchorOffset;
  eta: AnchorOffset;
  stage: ShipmentStage;
  closed?: AnchorOffset;
}

/** Shipment drafts per allocation bucket (dates and stage only). */
function drafts(o: BackgroundOptions): Draft[] {
  const { rng } = o;
  const lanesOf = (family: Family, direction?: ShipmentDirection) =>
    LANES.filter((l) => l.family === family && (!direction || l.direction === direction));
  const out: Draft[] = [];

  // Arriving this week (ETA Mon 26 Oct – Sun 1 Nov), imports, departed well before this week.
  for (const family of ['sea', 'air', 'road'] as const) {
    for (let i = 0; i < o.arrivals[family]; i++) {
      const lane = rng.pick(lanesOf(family, 'import'));
      const eta = dayAt(rng, rng.int(-1, 5));
      const transit = Math.max(lane.transitDays[0], family === 'sea' ? 4 : 2);
      const etd = plusDays(eta, -transit - rng.int(0, 2));
      out.push({ lane, etd, eta, stage: stageFromDates(etd, eta, rng) });
    }
  }
  // Departing this week, arriving after it (exports with a longer leg); arrivals that also left this
  // week already count.
  const departing = o.departures - out.filter((d) => inWeek(d.etd)).length;
  for (let i = 0; i < departing; i++) {
    const family: Family = rng.chance(0.75) ? 'sea' : 'road';
    const lane = rng.pick(lanesOf(family, 'export'));
    const etd = dayAt(rng, rng.int(-1, 5));
    let eta = plusDays(etd, rng.int(lane.transitDays[0], lane.transitDays[1]));
    if (wallClock(eta).day < 6) eta = dayAt(rng, rng.int(6, 12));
    out.push({ lane, etd, eta, stage: stageFromDates(etd, eta, rng) });
  }
  // Everything else active: dates outside this week.
  const familyCycle: Family[] = ['sea', 'sea', 'air', 'sea', 'air', 'road', 'sea', 'air', 'sea', 'road'];
  const others = o.activeTotal - out.length;
  for (let i = 0; i < others; i++) {
    const family = familyCycle[i % familyCycle.length]!;
    const lane = rng.pick(lanesOf(family));
    const shape = rng.next();
    let etd: AnchorOffset;
    let eta: AnchorOffset;
    if (shape < 0.35) {
      // Departs next week or later.
      etd = dayAt(rng, rng.int(6, 20));
      eta = plusDays(etd, rng.int(lane.transitDays[0], lane.transitDays[1]));
    } else if (shape < 0.65 && family !== 'air') {
      // Long leg in transit, arriving after this week.
      eta = dayAt(rng, rng.int(6, 25));
      etd = plusDays(eta, -Math.max(lane.transitDays[1], 8) - rng.int(0, 6));
      if (wallClock(etd).day >= -1) etd = dayAt(rng, rng.int(-20, -3));
    } else {
      // Arrived before this week, still being cleared or delivered.
      eta = dayAt(rng, rng.int(-12, -2));
      etd = plusDays(eta, -rng.int(lane.transitDays[0], lane.transitDays[1]) - 1);
    }
    out.push({ lane, etd, eta, stage: stageFromDates(etd, eta, rng) });
  }
  // Closed in the last 90 days.
  for (let i = 0; i < o.closed; i++) {
    const family = familyCycle[(i + 3) % familyCycle.length]!;
    const lane = rng.pick(lanesOf(family));
    const eta = dayAt(rng, rng.int(-90, -10));
    const etd = plusDays(eta, -rng.int(lane.transitDays[0], lane.transitDays[1]));
    out.push({ lane, etd, eta, stage: 'closed', closed: plusDays(eta, rng.int(4, 9)) });
  }
  return out;
}

// From the customer, so each reads as the customer's side of the thread.
const SUBJECTS = [
  'Booking request',
  'Re: Booking request',
  'Cargo ready date',
  'Re: Pre-alert',
  'Documents for customs',
  'Re: Delivery appointment',
  'Re: Schedule update',
  'Customs clearance status',
  'Re: Documents for customs',
  'Re: Freight invoice',
];

function messagesFor(
  rng: Rng,
  s: Pick<SeedShipment, 'customer' | 'booked'>,
  latest: AnchorOffset,
): SeedMessage[] {
  const customer = ALL_DEMO_ORGANIZATIONS.find((o) => o.key === s.customer)!;
  const count = rng.int(1, 6);
  const start = minutesOf(s.booked ?? latest);
  const end = minutesOf(latest);
  return Array.from({ length: count }, (_, i) => ({
    subject: rng.pick(SUBJECTS),
    fromName: customer.name,
    fromAddress: customer.emails?.[0] ?? 'ops@example.com',
    mailbox: 'operations' as const,
    received: { minutes: Math.round(start + ((end - start) * (i + 1)) / (count + 1)) },
    classification: 'shipment_update' as const,
  }));
}

/** Requirement statuses for a background shipment: due or passed → received (mostly checked); later → missing. */
function planFor(
  rng: Rng,
  stage: ShipmentStage,
  generated: ReturnType<typeof requirements>,
): Partial<Record<string, RequirementPlan>> {
  const plan: Partial<Record<string, RequirementPlan>> = {};
  for (const r of generated) {
    const key =
      r.docType === 'bill_of_lading' && r.isDraft !== null
        ? `bill_of_lading:${r.isDraft ? 'draft' : 'final'}`
        : r.docType;
    const due = r.due;
    const passed = STAGE_ORDER(stage) > STAGE_ORDER(r.requiredForStage) || stage === 'closed';
    const isDue = due !== null && minutesOf(due) <= 0;
    if (passed || isDue) {
      const latest = due && minutesOf(due) < -60 ? due : { minutes: -rng.int(90, 4000) };
      const received = { minutes: minutesOf(latest) - rng.int(60, 6 * 1440) };
      const verified = stage === 'closed' || rng.chance(0.85);
      plan[key] = {
        status: verified ? 'verified' : 'received',
        document: doc(r.docType as DocType, received, { verified }),
      };
    }
  }
  return plan;
}

/** Generates the background shipments (refs are assigned by build.ts). */
export function backgroundShipments(o: BackgroundOptions): Array<Omit<SeedShipment, 'ref'>> {
  const { rng } = o;
  return drafts(o).map((d) => {
    const mode = modeFor(rng, d.lane.family);
    const customer = rng.pick(SHIPPING_CUSTOMER_KEYS);
    const customerOrg = ALL_DEMO_ORGANIZATIONS.find((x) => x.key === customer)!;
    const overseas =
      d.lane.direction === 'import' ? rng.pick(BACKGROUND_SHIPPER_KEYS) : rng.pick(BACKGROUND_CONSIGNEE_KEYS);
    const carrier =
      d.lane.family === 'sea'
        ? rng.pick(SEA_CARRIERS)
        : d.lane.family === 'air'
          ? rng.pick(AIR_CARRIERS)
          : 'al_sahra';
    // Booked days before departure, and never later than yesterday.
    const bookedGuess = plusDays(d.etd, -rng.int(4, 14));
    const booked = before(bookedGuess, { minutes: -1440 })
      ? bookedGuess
      : { minutes: -rng.int(1440, 6 * 1440) };
    const departed = !before(NOW, d.etd);
    const arrived = !before(NOW, d.eta) && STAGE_ORDER(d.stage) >= STAGE_ORDER('arrived');
    const facts = {
      mode,
      direction: d.lane.direction,
      stage: d.stage === 'closed' ? ('delivered' as const) : d.stage,
      isInsured: rng.chance(0.3),
      isRegulated: rng.chance(0.1),
      weBookedMainFreight: d.lane.direction === 'export' || rng.chance(0.4),
      booked,
      etd: d.etd,
      eta: d.eta,
      ata: arrived ? d.eta : undefined,
      origin: d.lane.origin,
      requiresCertificateOfOrigin: Boolean(customerOrg.flags?.requiresCertificateOfOrigin),
    };
    const generated = requirements(facts, {});
    const reqs = requirements(facts, planFor(rng, d.stage, generated) as never);
    const containerCount = mode === 'sea_fcl' ? rng.int(1, 3) : 0;
    const latestActivity: AnchorOffset =
      d.closed && before(d.closed, NOW) ? d.closed : { minutes: -rng.int(8, 7 * 1440) };
    const events: SeedShipment['events'] = [
      { kind: 'created', title: 'Shipment created', at: booked, actor: 'operations_coordinator' },
    ];
    if (departed)
      events.push({
        kind: 'stage_changed',
        title: `Departed ${d.lane.origin[1]}`,
        at: d.etd,
        toStage: 'in_transit',
        actor: 'operations_coordinator',
      });
    if (arrived)
      events.push({
        kind: 'stage_changed',
        title: `Arrived ${d.lane.destination[1]}`,
        at: d.eta,
        toStage: 'arrived',
        actor: 'operations_coordinator',
      });
    // Delivered the day after arrival (the brief's "N delivered").
    if (arrived && (d.stage === 'delivered' || d.stage === 'closed') && before(plusDays(d.eta, 1), NOW))
      events.push({
        kind: 'stage_changed',
        title: 'Delivered to the consignee',
        at: plusDays(d.eta, 1),
        toStage: 'delivered',
        actor: 'operations_coordinator',
      });
    if (minutesOf(latestActivity) > minutesOf(events[events.length - 1]!.at)) {
      events.push({
        kind: 'email_linked',
        title: 'Update from the customer linked',
        at: latestActivity,
        actor: 'operations_coordinator',
      });
    }
    const billed = rng.int(3_000, 30_000) * 100;
    const withMoney = d.stage === 'closed' || d.stage === 'delivered' || rng.chance(0.5);
    return {
      mode,
      direction: d.lane.direction,
      stage: d.stage,
      statusFlag: 'ok' as const,
      customer,
      shipper: d.lane.direction === 'import' ? overseas : customer,
      consignee: d.lane.direction === 'import' ? customer : overseas,
      carrier,
      origin: d.lane.origin,
      destination: d.lane.destination,
      booked,
      etd: d.etd,
      atd: departed ? d.etd : undefined,
      eta: d.eta,
      ata: arrived ? d.eta : undefined,
      closed: d.closed,
      containers: Array.from({ length: containerCount }, () => ({
        number: containerNumber(rng, OWNER_CODES[carrier] ?? 'TGHU'),
        type: rng.pick(['20GP', '40GP', '40HC', '40HC']),
      })),
      awbNo: mode === 'air' ? awbNumber(rng, carrier) : undefined,
      mblNo:
        d.lane.family === 'sea'
          ? `${(OWNER_CODES[carrier] ?? 'MEDU').slice(0, 3)}U${rng.int(1000000, 9999999)}`
          : undefined,
      pieces: rng.int(4, 900),
      packageType: d.lane.family === 'air' ? 'CTN' : rng.pick(['CTN', 'PLT', 'BDL']),
      grossWeightKg: d.lane.family === 'air' ? rng.int(80, 2500) : rng.int(1500, 26000),
      commodity: rng.pick(COMMODITIES[d.lane.family]),
      incoterm: rng.pick(['FOB', 'CIF', 'CFR', 'EXW', 'DAP']),
      isInsured: facts.isInsured,
      isHazardous: false,
      isRegulated: facts.isRegulated,
      weBookedMainFreight: facts.weBookedMainFreight,
      requirements: reqs,
      otherDocuments: [],
      events,
      messages: messagesFor(rng, { customer, booked }, latestActivity),
      financials: withMoney
        ? { billedMinor: billed, costMinor: Math.round(billed * (1 - rng.int(8, 22) / 100)) }
        : undefined,
    };
  });
}
