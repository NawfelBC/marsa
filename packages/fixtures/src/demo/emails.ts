import type { AnchorOffset } from '@marsa/core/anchor';
import type { MessageClassification } from '@marsa/core/enums';
import { ACTIVE_STAGES } from '@marsa/core/shipments';
import { ALL_DEMO_ORGANIZATIONS } from './organizations';
import type { Rng } from './rng';
import { minutesOf, wallClock } from './time';
import type { SeedMessage, SeedShipment } from './types';

// The everyday operations mail behind "312 emails linked today" and ~2,500 messages over 30 days (09
// §1.4, §1.6): updates, documents and bookings from customers, shippers and carriers, each already
// linked to a background shipment by its reference. Canonical shipments keep their own emails.

const KINDS: Array<{ subject: (s: SeedShipment) => string; classification: MessageClassification }> = [
  {
    subject: (s) =>
      `${s.ref} – ${s.mode === 'air' ? 'flight' : s.mode === 'road' ? 'transit' : 'vessel'} schedule update`,
    classification: 'shipment_update',
  },
  { subject: (s) => `Re: ${s.ref} delivery appointment`, classification: 'shipment_update' },
  { subject: (s) => `Documents for ${s.ref}`, classification: 'document_submission' },
  { subject: (s) => `${s.ref} pre-alert`, classification: 'shipment_update' },
  { subject: (s) => `Re: ${s.ref} customs clearance`, classification: 'shipment_update' },
  { subject: (s) => `${s.ref} booking confirmation`, classification: 'booking' },
  { subject: (s) => `Re: ${s.ref} cargo ready date`, classification: 'customer_query' },
  { subject: (s) => `${s.ref} arrival notice`, classification: 'document_submission' },
];

const OPERATIONS_START = 7 * 60;
const BATCH_AT = 9 * 60 + 40;

const linkedToday = (shipments: SeedShipment[]) =>
  shipments
    .flatMap((s) => s.messages)
    .filter((m) => wallClock(m.received).day === 0 && minutesOf(m.received) <= 0).length;

/** Minute of today (canonical clock) → offset, never after the demo's "now". */
const today = (minuteOfDay: number, seconds: number): AnchorOffset => ({
  minutes: Math.min(minuteOfDay - (9 * 60 + 46), 0),
  seconds: minuteOfDay >= 9 * 60 + 46 ? 0 : seconds,
});

/**
 * Adds emails to active background shipments: enough today to reach `linkedTarget` (overnight, through
 * the morning, and the 14-email batch at 09:40), and `history` more over the previous 29 days.
 */
export function addBackgroundEmails(
  rng: Rng,
  shipments: SeedShipment[],
  background: Set<SeedShipment>,
  options: { linkedTarget: number; history: number },
): void {
  const pool = shipments.filter((s) => background.has(s) && ACTIVE_STAGES.includes(s.stage));
  const make = (received: AnchorOffset) => {
    const shipment = rng.pick(pool);
    const kind = rng.pick(KINDS);
    const party = rng.pick([shipment.customer, shipment.shipper, shipment.consignee, shipment.carrier]);
    const org = ALL_DEMO_ORGANIZATIONS.find((o) => o.key === (party ?? shipment.customer))!;
    const message: SeedMessage = {
      subject: kind.subject(shipment),
      fromName: org.name,
      fromAddress: org.emails?.[0] ?? `ops@${org.key}.example`,
      mailbox: 'operations',
      received,
      classification: kind.classification,
      organization: org.key,
    };
    shipment.messages.push(message);
  };
  const needed = Math.max(0, options.linkedTarget - linkedToday(shipments));
  const batch = Math.min(14, needed);
  const overnight = Math.min(30, needed - batch);
  const morning = needed - batch - overnight;
  for (let i = 0; i < overnight; i++) make(today(10 + Math.floor((i * 400) / overnight), rng.int(0, 59)));
  for (let i = 0; i < morning; i++)
    make(today(OPERATIONS_START + Math.floor((i * 159) / Math.max(1, morning)), rng.int(0, 59)));
  for (let i = 0; i < batch; i++) make(today(BATCH_AT, i * 3));
  // History: working days weigh more than weekends (UAE weekend Saturday–Sunday).
  const days = Array.from({ length: 29 }, (_, i) => -(i + 1));
  const weight = (day: number) => {
    const weekday = (((2 + day) % 7) + 7) % 7; // the anchor is a Tuesday (2)
    return weekday === 0 || weekday === 6 ? 1 : 4;
  };
  const totalWeight = days.reduce((n, d) => n + weight(d), 0);
  for (const day of days) {
    const count = Math.round((options.history * weight(day)) / totalWeight);
    for (let i = 0; i < count; i++)
      make({ minutes: day * 1440 + rng.int(7 * 60, 19 * 60) - (9 * 60 + 46), seconds: rng.int(0, 59) });
  }
}
