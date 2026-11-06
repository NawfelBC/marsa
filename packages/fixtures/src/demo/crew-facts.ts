import type { Rng } from './rng';
import { minutesOf, when, wallClock } from './time';
import type { SeedMessage, SeedRateRequest, SeedShipment } from './types';

// The figures behind the Crew page's cards (09 §1.5 Crew) that the rest of the seed does not make on its
// own: six emails a person relinked in the last week (Operations Coordinator accuracy 99.1%), 31 documents
// that arrived after a chase in the last week (Shipment Controller), and the partner requests behind
// "6 to 19 partners" and the 2 h 40 min median reply (Procurement Officer). Nothing here falls on today,
// so today's Mission Control figures stay as they are.

const inLastWeekNotToday = (offset: Parameters<typeof minutesOf>[0]) => {
  const { day } = wallClock(offset);
  return day < 0 && day >= -6;
};

/** Six linked emails of the last six days were linked by a person (a relink after the crew's link). */
export function markManualRelinks(rng: Rng, shipments: SeedShipment[], count = 6): void {
  const candidates = shipments.flatMap((s) => s.messages.filter((m) => inLastWeekNotToday(m.received)));
  for (const m of rng.shuffle(candidates).slice(0, count)) m.linkMethod = 'manual';
}

/**
 * Documents recovered by chasing: requirements received in the last six days had been chased the day
 * before (a chase that worked).
 */
export function markRecoveredAfterChase(
  rng: Rng,
  shipments: SeedShipment[],
  background: Set<SeedShipment>,
  count = 31,
): void {
  const received = shipments
    .filter((s) => background.has(s))
    .flatMap((s) =>
      s.requirements.filter(
        (r) =>
          (r.status === 'received' || r.status === 'verified') &&
          r.document &&
          inLastWeekNotToday(r.document.received) &&
          !r.chaseCount,
      ),
    );
  if (received.length < count) throw new Error(`Only ${received.length} documents to mark as recovered`);
  for (const r of rng.shuffle(received).slice(0, count)) {
    r.chaseCount = 1;
    r.lastChased = { minutes: minutesOf(r.document!.received) - 1440 };
  }
}

interface Lane {
  mode: 'sea_fcl' | 'air' | 'road';
  origin: [string, string];
  destination: [string, string];
  cargo: string;
}

const reply = (
  partner: string,
  name: string,
  ref: string,
  lane: Lane,
  received: SeedRateRequest['created'],
  totalMinor: number,
): SeedRateRequest['recipients'][number] => ({
  partner,
  status: 'replied',
  reply: {
    message: {
      subject: `RE: [${ref}] Rate request: ${lane.origin[1]} to ${lane.destination[1]}`,
      fromName: name,
      fromAddress: `rates@${partner.replace(/_/g, '-')}.example`,
      mailbox: 'quotes',
      received,
      classification: 'rate_reply',
      organization: partner,
      bodyText: `Please find our rate for ${lane.origin[1]} to ${lane.destination[1]}: all-in as per the breakdown below.`,
    } satisfies SeedMessage,
    lines: [
      { description: 'All-in freight', amountMinor: totalMinor, currency: 'USD', basis: 'per_shipment' },
    ],
    totalMinor,
    currency: 'USD',
    transitDays: 18,
    validUntilDay: 20,
    conditions: null,
    isBest: false,
  },
});

const at = (created: SeedRateRequest['created'], minutes: number): SeedRateRequest['created'] => ({
  minutes: minutesOf(created) + minutes,
});

/**
 * Partner requests besides the Horizon one: five still open (15 partners asked, a first reply on each)
 * and five answered over the month. With Horizon's three replies this morning, the median reply over the
 * last 30 days is 160 minutes.
 */
export function backgroundRateRequests(): SeedRateRequest[] {
  const lanes: Lane[] = [
    {
      mode: 'sea_fcl',
      origin: ['AEJEA', 'Jebel Ali'],
      destination: ['DEHAM', 'Hamburg'],
      cargo: '2 × 40HC, ceramic tiles',
    },
    {
      mode: 'sea_fcl',
      origin: ['AEJEA', 'Jebel Ali'],
      destination: ['INNSA', 'Nhava Sheva'],
      cargo: '1 × 20GP, machinery parts',
    },
    {
      mode: 'road',
      origin: ['AEJEA', 'Jebel Ali'],
      destination: ['KZALA', 'Almaty'],
      cargo: '1 × 40ft curtain-sider, 18 t',
    },
    {
      mode: 'road',
      origin: ['AEJEA', 'Jebel Ali'],
      destination: ['SADMM', 'Dammam'],
      cargo: '2 × flatbed, steel coils',
    },
    {
      mode: 'air',
      origin: ['AEDXB', 'Dubai'],
      destination: ['CNSZX', 'Shenzhen'],
      cargo: '640 kg, electronics',
    },
  ];
  const partners: Array<Array<[string, string]>> = [
    [
      ['eu_hamburg', 'Hanse Forwarding GmbH'],
      ['eu_rotterdam', 'Maas Cargo Partners'],
      ['cn_shenzhen', 'Pearl River Pacific Logistics'],
    ],
    [
      ['in_nhava', 'Western Ghats Logistics'],
      ['in_mundra', 'Kutch Shipping Agency'],
      ['eu_rotterdam', 'Maas Cargo Partners'],
    ],
    [
      ['ca_almaty', 'Steppe Trans Logistics'],
      ['ca_tashkent', 'Silk Route Cargo Link'],
      ['ksa_riyadh', 'Najd Express Freight'],
    ],
    [
      ['ksa_dammam', 'Eastern Province Port Agency'],
      ['ksa_riyadh', 'Najd Express Freight'],
      ['ca_tashkent', 'Silk Route Cargo Link'],
    ],
    [
      ['cn_shenzhen', 'Pearl River Pacific Logistics'],
      ['in_nhava', 'Western Ghats Logistics'],
      ['eu_hamburg', 'Hanse Forwarding GmbH'],
    ],
  ];
  // Reply minutes: the open requests' first replies, then the answered requests' (3, 3, 3, 2, 2).
  const openReplies = [150, 165, 170, 180, 200];
  const answeredReplies = [
    [120, 125, 135],
    [140, 145, 155],
    [160, 160, 190],
    [215, 240],
    [270, 330],
  ];
  const open = lanes.map((lane, i): SeedRateRequest => {
    const ref = `RR-${995 - i}`;
    const created = when(-(i + 1), '10:30');
    const [first, ...rest] = partners[i]!;
    return {
      ref,
      quoteOf: '',
      lane: {
        mode: lane.mode,
        originCode: lane.origin[0],
        destinationCode: lane.destination[0],
        origin: lane.origin[1],
        destination: lane.destination[1],
      },
      cargo: { summary: lane.cargo },
      status: 'partially_answered',
      created,
      deadline: when(i < 2 ? 0 : 1, '16:00'),
      recipients: [
        reply(first![0], first![1], ref, lane, at(created, openReplies[i]!), 180_000 + i * 15_000),
        ...rest.map(([partner]) => ({ partner, status: 'pending' as const })),
      ],
    };
  });
  const answered = answeredReplies.map((minutes, i): SeedRateRequest => {
    const lane = lanes[i]!;
    const ref = `RR-${985 - i}`;
    const created = when(-(8 + i * 4), '09:15');
    return {
      ref,
      quoteOf: '',
      lane: {
        mode: lane.mode,
        originCode: lane.origin[0],
        destinationCode: lane.destination[0],
        origin: lane.origin[1],
        destination: lane.destination[1],
      },
      cargo: { summary: lane.cargo },
      status: 'answered',
      created,
      deadline: at(created, 8 * 60),
      recipients: minutes.map((m, j) => {
        const [partner, name] = partners[i]![j]!;
        return reply(partner, name, ref, lane, at(created, m), 170_000 + j * 10_000);
      }),
    };
  });
  // RR-994 (Jebel Ali → Nhava Sheva) gives its place to the per-leg contacts request (B271, `contactRfq`):
  // the same ref, three partners and first reply after 165 min, so the Procurement Officer's figures
  // (6 open requests to 19 partners, median reply 2 h 40 min) stay as designed.
  return [...open.filter((r) => r.ref !== 'RR-994'), ...answered];
}

/** When RR-994 was sent and when its first reply came: kept by the request that takes its place (B271). */
export const RR_994_SLOT = { created: when(-2, '10:30'), firstReplyMinutes: 165, deadline: when(0, '16:00') };
