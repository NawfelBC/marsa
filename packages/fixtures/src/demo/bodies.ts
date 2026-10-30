import type { AnchorOffset } from '@marsa/core/anchor';
import type { DemoOrganization } from './identity';
import { ALL_DEMO_ORGANIZATIONS } from './organizations';
import { minutesOf, wallClock } from './time';
import type { SeedMessage, SeedQuote, SeedShipment } from './types';

// The text of every seeded email that has none of its own: the inbox shows it, so a demo email must read
// like a real one. Written last and with no random stream: the wording follows each message and its
// shipment (or quote), so nothing else in the dataset moves. Dates are relative ("in 3 days") because a
// reset moves every timestamp with the anchor.

type Voice = 'carrier' | 'agent' | 'customer' | 'shipper';

const orgByKey = new Map(ALL_DEMO_ORGANIZATIONS.map((o) => [o.key, o]));
const orgByName = new Map(ALL_DEMO_ORGANIZATIONS.map((o) => [o.name, o]));

/** A stable pick from the message itself, so the wording varies between emails without randomness. */
function hash(m: SeedMessage): number {
  let h = 2166136261;
  for (const c of `${m.subject}|${minutesOf(m.received)}|${m.fromAddress}`)
    h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
const pick = <T>(m: SeedMessage, options: readonly T[], salt = 0): T =>
  options[(hash(m) + salt * 7919) % options.length]!;

const num = (n: number) => n.toLocaleString('en-US');
const day = (o: AnchorOffset) => wallClock(o).day;

/** "today", "tomorrow", "in 3 days", "2 days ago", from the email's point of view. */
function rel(from: AnchorOffset, to: AnchorOffset): string {
  const d = day(to) - day(from);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d === -1) return 'yesterday';
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
}

const plusDays = (o: AnchorOffset, days: number): AnchorOffset => ({ minutes: minutesOf(o) + days * 1440 });

function voiceOf(org: DemoOrganization | undefined): Voice {
  if (!org) return 'customer';
  if (org.kind === 'carrier') return 'carrier';
  if (org.kind === 'partner_agent') return 'agent';
  if (org.kind === 'customer' || org.kind === 'consignee') return 'customer';
  return 'shipper';
}

const BEFORE_DEPARTURE = new Set(['quoted', 'booked', 'documents_pending']);

/** Where the cargo was when the email was written. */
function phase(s: SeedShipment, at: AnchorOffset): 'before' | 'moving' | 'arrived' {
  const t = minutesOf(at);
  if (s.ata && minutesOf(s.ata) <= t) return 'arrived';
  if (s.atd && minutesOf(s.atd) <= t) return 'moving';
  if (s.atd || BEFORE_DEPARTURE.has(s.stage)) return 'before';
  // History without actual times: the plan stands in for them.
  if (s.eta && minutesOf(s.eta) <= t) return 'arrived';
  if (s.etd && minutesOf(s.etd) <= t) return 'moving';
  return 'before';
}

const vehicle = (s: SeedShipment) => (s.mode === 'air' ? 'flight' : s.mode === 'road' ? 'truck' : 'vessel');
const atPlace = (s: SeedShipment, name: string) => `${s.mode.startsWith('sea') ? 'at' : 'in'} ${name}`;

function movement(s: SeedShipment, at: AnchorOffset): string {
  const origin = s.origin[1];
  const dest = atPlace(s, s.destination[1]);
  const p = phase(s, at);
  if (p === 'arrived') {
    const arrived = s.ata ?? s.eta;
    return arrived
      ? `The ${vehicle(s)} arrived ${dest} ${rel(at, arrived)}.`
      : `The cargo has arrived ${dest}.`;
  }
  if (p === 'moving') {
    const left = s.atd ?? s.etd;
    const eta =
      s.eta && day(s.eta) >= day(at)
        ? `ETA ${s.destination[1]} ${rel(at, s.eta)}.`
        : `We will confirm the new arrival time ${dest} shortly.`;
    return left ? `The ${vehicle(s)} left ${origin} ${rel(at, left)}. ${eta}` : eta;
  }
  if (!s.etd) return `Departure from ${origin} is still to be confirmed.`;
  if (day(s.etd) < day(at))
    return `Departure from ${origin} is being rescheduled; we will confirm the new date.`;
  return `Departure from ${origin} is planned ${rel(at, s.etd)}${s.eta ? `, arriving ${dest} ${rel(at, s.eta)}` : ''}.`;
}

const PACKAGES: Record<string, [one: string, many: string]> = {
  CTN: ['carton', 'cartons'],
  PLT: ['pallet', 'pallets'],
  BDL: ['bundle', 'bundles'],
  breakbulk: ['breakbulk piece', 'breakbulk pieces'],
  pallets: ['pallet', 'pallets'],
};
const packages = (count: number, type: string | undefined) => {
  const [one, many] = PACKAGES[type ?? ''] ?? ['package', 'packages'];
  return `${num(count)} ${count === 1 ? one : many}`;
};
/** "Machine parts" → "machine parts", "LED panels" stays. */
const lowerFirst = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t);

function cargo(s: SeedShipment): string {
  const what = s.commodity ? lowerFirst(s.commodity) : 'general cargo';
  if (s.mode === 'sea_fcl' && s.containers.length > 0)
    return `${what} in ${s.containers.map((c) => `${c.number} (${c.type})`).join(', ')}`;
  const count = s.pieces ? packages(s.pieces, s.packageType) : null;
  const weight = s.grossWeightKg ? `${num(s.grossWeightKg)} kg` : null;
  return [count ? `${count} of ${what}` : what, weight].filter(Boolean).join(', ');
}

/** The cargo as asked for before booking: container types, not numbers. */
function cargoAsked(s: SeedShipment): string {
  if (s.mode !== 'sea_fcl' || s.containers.length === 0) return cargo(s);
  const counts = new Map<string, number>();
  for (const c of s.containers) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  const units = [...counts].map(([type, n]) => `${n} x ${type}`).join(' and ');
  return `${units} of ${s.commodity ? lowerFirst(s.commodity) : 'general cargo'}`;
}

function transportRef(s: SeedShipment): string | null {
  if (s.mblNo) return `B/L ${s.mblNo}`;
  if (s.awbNo) return `AWB ${s.awbNo.slice(0, 3)}-${s.awbNo.slice(3)}`;
  if (s.bookingNo) return `booking ${s.bookingNo}`;
  return null;
}

const orgName = (key: string | undefined) => (key ? orgByKey.get(key)?.name : undefined);

function signature(m: SeedMessage, org: DemoOrganization | undefined, voice: Voice, desk: string): string[] {
  const close = pick(m, ['Regards,', 'Best regards,', 'Kind regards,', 'Thanks,'], 1);
  const name = org?.name ?? m.fromName;
  if (voice === 'carrier') return ['', close, desk, name];
  if (voice === 'agent') return ['', close, 'Operations', name];
  const contact = org?.contacts?.length ? pick(m, org.contacts, 2).name : null;
  return ['', close, contact ?? (voice === 'shipper' ? 'Export department' : 'Logistics'), name];
}

function greeting(m: SeedMessage, voice: Voice): string {
  if (voice === 'carrier') return 'Dear Customer,';
  if (voice === 'agent') return 'Dear Kanzara team,';
  if (voice === 'shipper') return pick(m, ['Dear Kanzara team,', 'Dear Sir or Madam,'], 3);
  return pick(m, ['Hi team,', 'Hello Kanzara team,', 'Dear Kanzara team,'], 3);
}

/** A courier waybill number for originals sent by courier. */
const courier = (m: SeedMessage) => `DHL ${String(1_000_000_000 + (hash(m) % 8_999_999_999)).slice(0, 10)}`;

type Topic =
  | 'schedule'
  | 'delivery'
  | 'documents'
  | 'prealert'
  | 'customs'
  | 'booking'
  | 'booking_request'
  | 'ready'
  | 'arrival'
  | 'invoice';

const TOPICS: Array<[RegExp, Topic]> = [
  [/booking request/i, 'booking_request'],
  [/booking confirm/i, 'booking'],
  [/schedule|transit update/i, 'schedule'],
  [/delivery appointment/i, 'delivery'],
  [/documents for/i, 'documents'],
  [/pre-alert/i, 'prealert'],
  [/customs clearance/i, 'customs'],
  [/cargo ready/i, 'ready'],
  [/arrival notice/i, 'arrival'],
  [/freight invoice/i, 'invoice'],
];

function shipmentParagraphs(
  topic: Topic,
  s: SeedShipment,
  m: SeedMessage,
  org: DemoOrganization | undefined,
  voice: Voice,
): { lines: string[]; desk: string } {
  const at = m.received;
  const ref = s.ref;
  const tref = transportRef(s);
  const refs = tref ? `${ref} (${tref})` : ref;
  const p = phase(s, at);
  const route = `${s.origin[1]} to ${s.destination[1]}`;
  const carrierVoice = voice === 'carrier' || voice === 'agent';
  const city = org?.city ?? 'Dubai';
  const exportSide = s.direction === 'export';
  switch (topic) {
    case 'schedule':
      return carrierVoice
        ? {
            lines: [`Please note the latest schedule for ${refs}.`, '', movement(s, at)],
            desk: 'Customer Service',
          }
        : {
            lines: [
              `Thanks for the update on ${ref}.`,
              '',
              movement(s, at),
              '',
              'Please let us know if anything changes.',
            ],
            desk: '',
          };
    case 'delivery':
      if (carrierVoice)
        return {
          lines:
            p === 'before'
              ? [
                  `Noted for ${ref}. We will propose a delivery slot once the cargo has arrived and is released.`,
                ]
              : [
                  `The delivery appointment for ${ref} is confirmed for tomorrow morning.`,
                  '',
                  'Please make sure the delivery order and customs release are in place before the truck is dispatched.',
                ],
          desk: 'Customer Service',
        };
      if (voice === 'shipper')
        return {
          lines: [
            `Noted, thank you. We have passed the delivery appointment for ${ref} to ${orgName(s.consignee) ?? 'the consignee'}.`,
          ],
          desk: '',
        };
      if (exportSide)
        return {
          lines:
            p === 'before' && s.etd
              ? [
                  `For ${ref}, the cargo can be collected from our ${city} warehouse ${day(plusDays(s.etd, -2)) > day(at) ? rel(at, plusDays(s.etd, -2)) : 'tomorrow'}, from 09:00.`,
                  '',
                  'Please send the truck number and driver’s name the day before.',
                ]
              : [`Thanks, the consignee has confirmed the delivery appointment for ${ref}.`],
          desk: '',
        };
      return {
        lines:
          p === 'arrived'
            ? [
                `Delivery of ${ref} is fine for tomorrow morning at our ${city} warehouse, between 08:00 and 12:00.`,
                '',
                'Please ask the driver to call 30 minutes before arrival.',
              ]
            : [
                `For ${ref}, please book the delivery with us at least 24 hours ahead once the cargo is cleared.`,
                '',
                `We receive Monday to Friday, 08:00 to 16:00, at our ${city} warehouse.`,
              ],
        desk: '',
      };
    case 'documents': {
      if (voice === 'carrier') {
        const lines =
          s.mode === 'air'
            ? [`The AWB copy and cargo manifest for ${refs} are ready at our cargo terminal counter.`]
            : s.mode === 'road'
              ? [`The CMR for ${ref} is ready. The driver carries the originals with the cargo.`]
              : p === 'before'
                ? [
                    `The draft B/L for ${refs} is ready for checking.`,
                    '',
                    'Please reply with any corrections within 24 hours; after that the B/L will be issued as drafted.',
                  ]
                : [
                    `The original B/L for ${refs} has been released.`,
                    '',
                    'The delivery order can be issued once the local charges are settled.',
                  ];
        return { lines, desk: 'Documentation' };
      }
      const docs = s.requirements.some((r) => r.docType === 'certificate_of_origin')
        ? 'commercial invoice, packing list and certificate of origin'
        : 'commercial invoice and packing list';
      return {
        lines: [
          `The original ${docs} for ${ref} went out by courier today, waybill ${courier(m)}.`,
          '',
          'Please let us know if customs needs anything else.',
        ],
        desk: '',
      };
    }
    case 'prealert':
      if (carrierVoice)
        return {
          lines: [
            `Pre-alert for ${ref}:`,
            '',
            ...(tref ? [tref] : []),
            `Route: ${route}${s.carrier && orgName(s.carrier) ? `, ${orgName(s.carrier)}` : ''}`,
            `Cargo: ${cargo(s)}`,
            '',
            movement(s, at),
          ],
          desk: 'Customer Service',
        };
      return {
        lines:
          voice === 'customer' && !exportSide
            ? [
                `Thanks for the pre-alert for ${ref}.`,
                '',
                movement(s, at),
                '',
                'Please tell us when the documents are in.',
              ]
            : [`Please take this as the pre-alert for ${ref}: ${cargo(s)}, ${route}.`, '', movement(s, at)],
        desk: '',
      };
    case 'customs':
      if (carrierVoice)
        return {
          lines: [
            exportSide
              ? `Customs status for ${ref}: the export declaration is filed and the cargo is cleared for loading.`
              : p === 'arrived'
                ? `Customs status for ${ref}: the declaration is submitted and we are waiting for release. We will share the release as soon as it comes.`
                : `Customs status for ${ref}: nothing to do yet. Clearance starts once the cargo arrives ${atPlace(s, s.destination[1])}.`,
          ],
          desk: 'Customer Service',
        };
      if (voice === 'shipper')
        return {
          lines: [
            `For customs: the values on our commercial invoice for ${ref} are final. Please let us know if the broker needs anything else from us.`,
          ],
          desk: '',
        };
      return {
        lines: exportSide
          ? p === 'before'
            ? [
                `Has the export declaration for ${ref} been filed? Please send us the declaration number for our records.`,
              ]
            : [`Thanks for filing the export declaration for ${ref}. Please send us a copy for our records.`]
          : p === 'before'
            ? [
                `Please start preparing the customs declaration for ${ref}, so it can go in as soon as the cargo arrives.`,
                '',
                'The invoice and packing list are the ones you already have.',
              ]
            : [
                `Any news on customs clearance for ${ref}? Our team is waiting for the goods.`,
                '',
                'Let us know straight away if customs asks for anything.',
              ],
        desk: '',
      };
    case 'booking':
      if (carrierVoice)
        return {
          lines: [
            p === 'before'
              ? `We confirm the booking for ${ref}${tref ? ` under ${tref}` : ''}:`
              : `Updated booking confirmation for ${ref}${tref ? ` (${tref})` : ''}, routing unchanged:`,
            '',
            `Route: ${route}`,
            `Cargo: ${cargo(s)}`,
            '',
            movement(s, at),
          ],
          desk: 'Booking Desk',
        };
      return {
        lines: [
          p === 'before' && s.etd
            ? `Thank you for the booking confirmation for ${ref}. We will have everything ready before departure ${rel(at, s.etd)}.`
            : `Thank you for the booking confirmation for ${ref}; noted on our side.`,
        ],
        desk: '',
      };
    case 'booking_request':
      if (p === 'before' && !m.subject.startsWith('Re:'))
        return {
          lines: [
            `Please book ${cargoAsked(s)}, ${route}${s.etd ? `, for departure ${rel(at, s.etd)}` : ''}.`,
            '',
            'Same consignee and terms as last time.',
          ],
          desk: '',
        };
      return {
        lines: [`Thanks for confirming the booking for ${ref}.`, '', movement(s, at)],
        desk: '',
      };
    case 'ready': {
      if (carrierVoice)
        return {
          lines: [`Noted the cargo ready date for ${ref}. We will hold the space accordingly.`],
          desk: 'Customer Service',
        };
      if (p !== 'before') {
        const left = s.atd ?? s.etd;
        return {
          lines: [
            `For your records, the cargo for ${ref} was ready on time${left ? ` and left ${s.origin[1]} ${rel(at, left)}` : ''}.`,
          ],
          desk: '',
        };
      }
      const ready = s.etd ? plusDays(s.etd, -2) : null;
      const when = ready && day(ready) > day(at) ? `will be ready ${rel(at, ready)}` : 'is ready now';
      // An importer passes on its supplier's date; an exporter gives its own.
      return {
        lines:
          voice === 'customer' && !exportSide
            ? [
                `Our supplier says the cargo for ${ref} (${cargoAsked(s)}) ${when} in ${s.origin[1]}.`,
                '',
                'Please arrange the pickup with your agent there.',
              ]
            : [`The cargo for ${ref} (${cargoAsked(s)}) ${when}.`, '', 'Please arrange the pickup.'],
        desk: '',
      };
    }
    case 'arrival':
      if (voice === 'carrier') {
        const sea = s.mode.startsWith('sea');
        return {
          lines: [
            `Arrival notice for ${ref}:`,
            '',
            ...(tref ? [tref] : []),
            `${sea ? 'Port of loading' : 'From'}: ${s.origin[1]}`,
            `${sea ? 'Port of discharge' : 'To'}: ${s.destination[1]}`,
            `Cargo: ${cargo(s)}`,
            '',
            p === 'arrived' ? movement(s, at) : s.eta ? `Expected ${rel(at, s.eta)}.` : movement(s, at),
            'Please arrange the delivery order and customs clearance.',
          ],
          desk: 'Import Documentation',
        };
      }
      if (p === 'before')
        return {
          lines: [
            voice === 'customer'
              ? `Please send us the arrival notice for ${ref} as soon as the carrier issues it.`
              : `The arrival notice for ${ref} will come from the carrier.`,
            '',
            movement(s, at),
          ],
          desk: 'Operations',
        };
      return {
        lines:
          voice === 'customer'
            ? [
                `We have the arrival notice for ${ref}. ${movement(s, at)}`,
                '',
                'Please go ahead with clearance and book the delivery with us.',
              ]
            : [
                `Arrival details for ${ref}: ${movement(s, at)}`,
                '',
                'Please arrange customs clearance and delivery.',
              ],
        desk: 'Operations',
      };
    case 'invoice':
      return carrierVoice
        ? {
            lines: [`Our invoice for ${refs} is issued, payable as per the agreed terms.`],
            desk: 'Accounts',
          }
        : {
            lines: [
              `Thank you, we received your invoice for ${ref}. It is with our accounts team for payment within our ${org?.paymentTermsDays ?? 30}-day terms.`,
            ],
            desk: '',
          };
  }
}

/** The text of an email about a shipment, from its subject, its sender and where the cargo was. */
export function shipmentEmailText(s: SeedShipment, m: SeedMessage): string {
  const topic = TOPICS.find(([re]) => re.test(m.subject))?.[1];
  if (!topic) throw new Error(`No email text for "${m.subject}" (${s.ref}): add a topic to bodies.ts`);
  const org = (m.organization ? orgByKey.get(m.organization) : undefined) ?? orgByName.get(m.fromName);
  const voice = voiceOf(org);
  const { lines, desk } = shipmentParagraphs(topic, s, m, org, voice);
  return [greeting(m, voice), '', ...lines, ...signature(m, org, voice, desk)].join('\n');
}

// ---- quote requests ----

const COMMODITY_BY_TAG: Record<string, string[]> = {
  'automotive parts': ['auto spare parts', 'brake pads and filters', 'car batteries'],
  foodstuff: ['packaged foodstuff', 'rice in bags', 'canned food'],
  electronics: ['consumer electronics', 'LED lighting', 'mobile accessories'],
  furniture: ['flat-packed furniture', 'office chairs', 'upholstered sofas'],
  medical: ['medical consumables', 'diagnostic equipment', 'surgical gloves'],
  textiles: ['cotton fabric rolls', 'ready-made garments', 'polyester yarn'],
  'building materials': ['ceramic tiles', 'sanitary ware', 'aluminium profiles'],
  cosmetics: ['cosmetics (non-hazardous)', 'perfumes', 'skin care products'],
};
const COMMODITY_BY_CUSTOMER: Record<string, string> = {
  al_majid: 'machine spare parts',
  al_noor: 'household goods',
  gulf_steel: 'steel products',
  bluewave: 'cotton fabric rolls',
  horizon: 'foodstuff',
  zenith: 'electronics',
  desert_rose: 'cosmetics (non-hazardous)',
  al_fajr: 'building materials',
  oasis: 'medical supplies',
  pearl: 'home furnishings',
};

function quoteCommodity(q: SeedQuote, m: SeedMessage, org: DemoOrganization | undefined): string {
  if (typeof q.cargo.commodity === 'string') return lowerFirst(q.cargo.commodity);
  const tag = org?.tags?.find((t) => COMMODITY_BY_TAG[t]);
  if (tag) return pick(m, COMMODITY_BY_TAG[tag]!, 4);
  return COMMODITY_BY_CUSTOMER[q.customer] ?? 'general cargo';
}

/** The cargo as the customer writes it: the quote's own details first, plausible ones where it has none. */
function quoteCargo(q: SeedQuote, m: SeedMessage): string {
  const c = q.cargo;
  const h = hash(m);
  const containers = Array.isArray(c.containers)
    ? (c.containers as Array<{ type?: unknown; count?: unknown }>)
        .map(
          (x) =>
            `${typeof x.count === 'number' ? x.count : 1} x ${typeof x.type === 'string' ? x.type : '40HC'}`,
        )
        .join(' + ')
    : null;
  const weight = typeof c.grossWeightKg === 'number' ? c.grossWeightKg : null;
  const pieces = typeof c.pieces === 'number' ? c.pieces : null;
  const type = typeof c.packageType === 'string' ? c.packageType : null;
  if (type === 'breakbulk') return `${pieces ?? 8 + (h % 10)} pieces, breakbulk, weights to follow`;
  if (q.mode === 'sea_fcl')
    return containers ?? pick(m, ['1 x 40HC', '1 x 20GP', '2 x 40HC', '1 x 40GP', '2 x 20GP'], 5);
  if (q.mode === 'air') {
    const kg = weight ?? 60 + (h % 48) * 25;
    const n = pieces ?? Math.max(1, Math.round(kg / 45));
    return `${packages(n, type ?? 'CTN')}, ${num(kg)} kg`;
  }
  if (q.mode === 'sea_lcl') {
    const n = pieces ?? 4 + (h % 14);
    return `${packages(n, type ?? 'PLT')}, ${num(weight ?? n * 380)} kg, ${(n * 1.6).toFixed(1)} cbm`;
  }
  const n = pieces ?? 6 + (h % 20);
  return `${packages(n, type ?? 'PLT')}, ${num(weight ?? n * 520)} kg`;
}

const MODE_WORD: Record<string, string> = {
  air: 'air freight',
  sea_fcl: 'sea freight (FCL)',
  sea_lcl: 'sea freight (LCL)',
  road: 'road freight',
};

/** The text of a customer's quote request. */
export function quoteRequestText(q: SeedQuote): string {
  const m = q.request;
  const org = orgByKey.get(q.customer);
  const name = q.contactName ?? m.fromName;
  const company = org?.name ?? '';
  const what = quoteCommodity(q, m, org);
  const cargoText = quoteCargo(q, m);
  const ready = q.readyDate
    ? rel(m.received, q.readyDate)
    : pick(m, ['next week', 'this week', 'in about 10 days'], 6);
  const door =
    q.cargo.doorDelivery === true
      ? `, door delivery${typeof q.cargo.deliveryPlace === 'string' ? ` in ${q.cargo.deliveryPlace}` : ''}`
      : '';
  const from = q.origin[1];
  const to = q.destination[1];
  const sign = [name, company].filter((x, i, all) => x && all.indexOf(x) === i);
  const variants = [
    [
      'Hi,',
      '',
      `Please quote ${MODE_WORD[q.mode] ?? 'freight'} from ${from} to ${to}${door}: ${cargoText}, ${what}. Ready ${ready}.`,
      '',
      'Thanks,',
      ...sign,
    ],
    [
      'Dear team,',
      '',
      `Could you send us your best rate, ${from} to ${to}${door}? ${what[0]!.toUpperCase()}${what.slice(1)}: ${cargoText}, ready ${ready}.`,
      '',
      'Please include the transit time and how long the rate is valid.',
      '',
      'Regards,',
      ...sign,
    ],
    [
      'Hello,',
      '',
      'We need a rate for the shipment below:',
      '',
      `From: ${from}`,
      `To: ${to}${door ? ` (${door.slice(2)})` : ''}`,
      `Mode: ${MODE_WORD[q.mode] ?? 'to advise'}`,
      `Cargo: ${cargoText}`,
      `Commodity: ${what}`,
      `Ready: ${ready}`,
      '',
      'Best regards,',
      ...sign,
    ],
  ];
  return pick(m, variants, 7).join('\n');
}

/** Gives every shipment email and quote request without text the text it would carry. */
export function addBodies(shipments: SeedShipment[], quotes: SeedQuote[]): void {
  for (const s of shipments)
    for (const m of s.messages) if (!m.bodyText?.trim()) m.bodyText = shipmentEmailText(s, m);
  for (const q of quotes) if (!q.request.bodyText?.trim()) q.request.bodyText = quoteRequestText(q);
}
