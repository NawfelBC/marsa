import type { AnchorOffset } from '@marsa/core/anchor';
import {
  cargoTypesOf,
  planLegs,
  routeSupplier,
  type ContactCoverage,
  type ContactRouting,
  type LegKey,
  type LegPlan,
  type OwnTariffItem,
  type RoutableContact,
} from '@marsa/core/freight';
import type { DemoOrganization } from './identity';
import { RR_994_SLOT } from './crew-facts';
import { minutesOf, when } from './time';
import type { SeedMessage } from './types';

// Per-leg supplier contacts in the demo (B271): four fictional suppliers of the demo company whose people
// each handle part of a shipment (a shipping line agent's Jebel Ali export, import and reefer desks; a
// trucker's UAE local and UAE–KSA cross-border desks; a customs broker's export and import desks; a KSA
// partner for destination customs and delivery), and one door-to-door request whose three supplier legs
// went to three different people. Who got each leg, and why, is worked out by the same code as live
// (`planLegs`, `routeSupplier`), never written here. Names and domains are fictional (B92).

const cov = (c: Partial<ContactCoverage>): ContactCoverage => ({
  modes: [],
  legs: [],
  lanes: [],
  cargo: [],
  ...c,
});

const supplier = (
  key: string,
  name: string,
  type: 'carrier' | 'trucker' | 'customs_broker' | 'agent',
  country: string,
  city: string,
  contacts: NonNullable<DemoOrganization['contacts']>,
  covers: string[] = [],
): DemoOrganization => ({
  key,
  name,
  kind: 'partner_agent',
  country,
  city,
  emails: contacts.map((c) => c.email!),
  tags: [...covers, ...(type === 'agent' ? [] : [type])],
  contacts,
});

export const CONTACT_SUPPLIERS: DemoOrganization[] = [
  supplier('sp_tidewell', 'Tidewell Line Agencies', 'carrier', 'AE', 'Dubai', [
    {
      name: 'Rashid Al Marri',
      roleTitle: 'Jebel Ali export desk',
      email: 'export@tidewell-lines.example',
      phone: '+971 4 881 2201',
      isDefault: true,
      coverage: cov({
        modes: ['sea_fcl', 'sea_lcl'],
        legs: ['main'],
        lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }],
        cargo: ['general'],
      }),
    },
    {
      name: 'Priya Nair',
      roleTitle: 'Jebel Ali import desk',
      email: 'import@tidewell-lines.example',
      phone: '+971 4 881 2207',
      coverage: cov({
        modes: ['sea_fcl', 'sea_lcl'],
        legs: ['main'],
        lanes: [{ side: 'destination', level: 'port', code: 'AEJEA' }],
        cargo: ['general'],
      }),
    },
    {
      name: 'Omar Siddiqui',
      roleTitle: 'Reefer desk',
      email: 'reefer@tidewell-lines.example',
      phone: '+971 4 881 2215',
      notes: 'Plug-in and pre-trip inspection quoted separately',
      coverage: cov({
        modes: ['sea_fcl'],
        legs: ['main'],
        lanes: [{ side: 'any', level: 'port', code: 'AEJEA' }],
        cargo: ['reefer'],
      }),
    },
  ]),
  supplier(
    'sp_rimal',
    'Rimal Overland Transport',
    'trucker',
    'AE',
    'Dubai',
    [
      {
        name: 'Sameer Khan',
        roleTitle: 'UAE local delivery',
        email: 'local@rimal-overland.example',
        phone: '+971 50 418 2290',
        isDefault: true,
        coverage: cov({
          legs: ['origin_pickup', 'destination_delivery'],
          lanes: [{ side: 'any', level: 'country', code: 'AE' }],
        }),
      },
      {
        name: 'Yousef Haddad',
        roleTitle: 'UAE–KSA cross-border',
        email: 'crossborder@rimal-overland.example',
        phone: '+971 50 418 2291',
        notes: 'Batha border: 1–2 days clearance',
        coverage: cov({
          modes: ['road'],
          legs: ['main'],
          lanes: [
            { side: 'origin', level: 'country', code: 'AE' },
            { side: 'destination', level: 'country', code: 'SA' },
          ],
        }),
      },
    ],
    ['gcc'],
  ),
  supplier('sp_dunecrest', 'Dunecrest Customs Brokers', 'customs_broker', 'AE', 'Dubai', [
    {
      name: 'Hamad Saif',
      roleTitle: 'Export desk',
      email: 'export@dunecrest-customs.example',
      isDefault: true,
      coverage: cov({ legs: ['origin_customs'], lanes: [{ side: 'origin', level: 'country', code: 'AE' }] }),
    },
    {
      name: 'Mariam Al Suwaidi',
      roleTitle: 'Import desk',
      email: 'import@dunecrest-customs.example',
      coverage: cov({
        legs: ['destination_customs'],
        lanes: [{ side: 'destination', level: 'country', code: 'AE' }],
      }),
    },
  ]),
  supplier('sp_tuwaiq', 'Tuwaiq Logistics', 'agent', 'SA', 'Riyadh', [
    {
      name: 'Turki Al Harbi',
      roleTitle: 'Destination desk, KSA',
      email: 'imports@tuwaiq-logistics.example',
      isDefault: true,
      coverage: cov({
        legs: ['destination_customs', 'destination_delivery'],
        lanes: [{ side: 'destination', level: 'country', code: 'SA' }],
      }),
    },
  ]),
];

/** The Mumbai agent's people: the company mailbox (untagged default) and its origin desk. */
export const KONKAN_CONTACTS: NonNullable<DemoOrganization['contacts']> = [
  { name: 'Konkan Coast Agencies', email: 'rates@konkancoast.example', isDefault: true },
  {
    name: 'Anil Deshmukh',
    roleTitle: 'Mumbai origin desk',
    email: 'origin@konkancoast.example',
    coverage: cov({
      legs: ['origin_pickup', 'origin_customs'],
      lanes: [{ side: 'origin', level: 'country', code: 'IN' }],
    }),
  },
];

/** The legs the demo company does itself, at its own prices (B260); the demo's settings. */
export const DEMO_OWN_TARIFF: OwnTariffItem[] = [
  {
    leg: 'origin',
    modes: ['sea_fcl'],
    label: 'Export customs and trucking to Jebel Ali',
    amountMinor: 65_000,
    currency: 'AED',
    basis: 'per_container',
    vatCategory: 'zero',
  },
  {
    leg: 'destination_clearance',
    modes: [],
    label: 'Import customs clearance in Dubai',
    amountMinor: 35_000,
    currency: 'AED',
    basis: 'per_shipment',
    vatCategory: 'standard',
  },
  {
    leg: 'destination_delivery',
    modes: ['air'],
    label: 'Delivery in Dubai',
    amountMinor: 30_000,
    currency: 'AED',
    basis: 'per_shipment',
    vatCategory: 'zero',
  },
];

export interface SeedContactRfq {
  quote: {
    number: string;
    customer: string;
    mode: 'sea_lcl';
    direction: 'import';
    origin: [code: string, name: string];
    destination: [code: string, name: string];
    cargo: Record<string, unknown>;
    received: AnchorOffset;
  };
  request: {
    ref: string;
    lane: Record<string, unknown>;
    plan: LegPlan;
    created: AnchorOffset;
    deadline: AnchorOffset;
  };
  recipients: Array<{
    supplier: string;
    leg: LegKey;
    /** Why the supplier was asked for the leg, as the ranking says it. */
    reason: string;
    /** Who at the supplier, and why: from `routeSupplier`; pick ids are the contacts' emails. */
    routing: ContactRouting;
    status: 'pending' | 'replied';
    /** Followed up after the working hours without an answer (B253). */
    chased?: AnchorOffset;
    reply?: {
      message: SeedMessage;
      lines: Array<{ description: string; amountMinor: number; currency: string; basis: string }>;
      totalMinor: number;
      currency: string;
      transitDays: number | null;
      validUntilDay: number;
    };
  }>;
}

const routable = (org: DemoOrganization): RoutableContact[] =>
  (org.contacts ?? []).map((c, i) => ({
    id: c.email!,
    name: c.name,
    email: c.email!,
    active: true,
    isDefault: c.isDefault ?? i === 0,
    priority: c.priority ?? 1,
    coverage: c.coverage ?? cov({}),
  }));

/**
 * Q-1170: Palm Furniture Gallery's furniture from a factory near Mumbai to its Al Quoz showroom, LCL, EXW,
 * door to door. Entered by a person (not a customer email), so October's request figures are unchanged.
 * Three legs went to three people two days ago; clearance is the company's own tariff. Konkan answered,
 * the line and the trucker were followed up.
 */
export function contactRfq(orgs: DemoOrganization[]): SeedContactRfq {
  const byKey = (k: string) => orgs.find((o) => o.key === k)!;
  const customer = orgs.find((o) => o.name === 'Palm Furniture Gallery')!;
  const cargo = {
    incoterm: 'EXW',
    serviceScope: 'door_to_door',
    commodity: 'Wooden furniture (sofas and dining sets)',
    pieces: 18,
    packageType: 'crates',
    volumeCbm: 11.5,
    grossWeightKg: 2850,
    pickupAddress: 'Bhiwandi, Mumbai',
    deliveryAddress: 'Al Quoz Industrial Area 3, Dubai',
  };
  const plan = planLegs({
    mode: 'sea_lcl',
    direction: 'import',
    incoterm: 'EXW',
    serviceScope: 'door_to_door',
    originCountry: 'IN',
    destinationCountry: 'AE',
    homeCountry: 'AE',
    ownTariff: DEMO_OWN_TARIFF,
  });
  const need = (leg: LegKey) => ({
    mode: 'sea_lcl' as const,
    leg,
    covers: plan.legs.find((l) => l.key === leg)!.covers,
    origin: { code: 'INNSA', country: 'IN' },
    destination: { code: 'AEJEA', country: 'AE' },
    cargo: cargoTypesOf(cargo),
  });
  const ask = (key: string, leg: LegKey) =>
    routeSupplier(
      { name: byKey(key).name, emails: byKey(key).emails ?? [] },
      routable(byKey(key)),
      need(leg),
    );
  const konkanPick = ask('sp_konkan', 'origin');
  return {
    quote: {
      number: 'Q-1170',
      customer: customer.key,
      mode: 'sea_lcl',
      direction: 'import',
      origin: ['INNSA', 'Nhava Sheva'],
      destination: ['AEJEA', 'Jebel Ali'],
      cargo,
      received: when(-2, '10:05'),
    },
    request: {
      ref: 'RR-994',
      lane: {
        mode: 'sea_lcl',
        originCode: 'INNSA',
        destinationCode: 'AEJEA',
        origin: 'Nhava Sheva',
        destination: 'Jebel Ali',
      },
      plan,
      created: RR_994_SLOT.created,
      deadline: RR_994_SLOT.deadline,
    },
    recipients: [
      {
        supplier: 'sp_konkan',
        leg: 'origin',
        reason: 'Covers IN, answered 100% of requests',
        routing: konkanPick,
        status: 'replied',
        reply: {
          message: {
            subject: 'RE: [RR-994] Rate request: Nhava Sheva to Jebel Ali',
            fromName: 'Anil Deshmukh',
            fromAddress: 'origin@konkancoast.example',
            mailbox: 'quotes',
            received: { minutes: minutesOf(RR_994_SLOT.created) + RR_994_SLOT.firstReplyMinutes },
            classification: 'rate_reply',
            organization: 'sp_konkan',
            summary: 'Konkan Coast Agencies quoted pickup in Bhiwandi and export customs: USD 420.',
            bodyText: [
              'Dear Kanzara team,',
              '',
              'For the 18 crates (11.5 cbm, 2,850 kg) ex Bhiwandi:',
              '- Pickup Bhiwandi to Nhava Sheva CFS: USD 260',
              '- Export customs clearance: USD 85',
              '- CFS handling: USD 75',
              'Total USD 420, valid 14 days.',
              '',
              'Regards,',
              'Anil Deshmukh',
              'Konkan Coast Agencies',
            ].join('\n'),
          },
          lines: [
            {
              description: 'Pickup Bhiwandi → Nhava Sheva CFS',
              amountMinor: 26_000,
              currency: 'USD',
              basis: 'per shipment',
            },
            {
              description: 'Export customs clearance',
              amountMinor: 8_500,
              currency: 'USD',
              basis: 'per shipment',
            },
            { description: 'CFS handling', amountMinor: 7_500, currency: 'USD', basis: 'per shipment' },
          ],
          totalMinor: 42_000,
          currency: 'USD',
          transitDays: null,
          validUntilDay: 14,
        },
      },
      {
        supplier: 'sp_tidewell',
        leg: 'main',
        reason: 'Shipping line, not asked on this lane before, no reply history yet',
        routing: ask('sp_tidewell', 'main'),
        status: 'pending',
        chased: when(-1, '09:30'),
      },
      {
        supplier: 'sp_rimal',
        leg: 'destination_delivery',
        reason: 'Has a contact for this leg; covers AE, no reply history yet',
        routing: ask('sp_rimal', 'destination_delivery'),
        status: 'pending',
        chased: when(-1, '09:30'),
      },
    ],
  };
}
