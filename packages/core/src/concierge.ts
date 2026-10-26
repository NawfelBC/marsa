import type { DocType, Weekday } from './enums';
import { localDateString, localParts, weekdayOf } from './time';

// The Customer Service Officer's rules (02 §3.9), all code: which shipments and documents a WhatsApp
// sender may see, when a person takes over, and the channel's manners (answer a burst once, free text
// only inside the 24-hour window, "stop" means stop). The AI only understands and words.

export const CONCIERGE_INTENTS = [
  'shipment_status',
  'document_copy',
  'quote_request',
  'booking_request',
  'faq',
  'complaint',
  'human_request',
  'greeting',
  'other',
] as const;
export type ConciergeIntent = (typeof CONCIERGE_INTENTS)[number];

/** Shipment data only for the customer, shipper or consignee of that shipment. */
export function canSeeShipment(
  organizationId: string | null,
  s: { customerId: string | null; shipperId: string | null; consigneeId: string | null },
): boolean {
  return organizationId !== null && [s.customerId, s.shipperId, s.consigneeId].includes(organizationId);
}

/** Copies of their own invoice and final B/L; the delivery order by its status only; nothing else. */
export function documentShareable(doc: {
  docType: DocType;
  isDraft: boolean;
}): 'send' | 'status_only' | 'no' {
  if (doc.docType === 'customer_invoice') return 'send';
  if (doc.docType === 'bill_of_lading') return doc.isDraft ? 'no' : 'send';
  if (doc.docType === 'delivery_order') return 'status_only';
  return 'no';
}

/** Below this, the assistant is not sure what was asked and a person answers (06 §8.3 "accepted"). */
export const INTENT_ACCEPTED = 0.85;

const SHIPMENT_INTENTS: ConciergeIntent[] = ['shipment_status', 'document_copy'];

/**
 * Who answers (02 §3.9 step 6): price requests go to the Pricing Officer; complaints, requests for a
 * person, anything outside scope, low confidence, unknown numbers asking about shipments and questions
 * about someone else's shipment go to a person; the rest is drafted for a person to approve (D7).
 */
export function conciergeRoute(input: {
  intent: ConciergeIntent;
  confidence: number;
  aiHandover: boolean;
  /** The number belongs to a contact of a known organisation. */
  verified: boolean;
  referencedRefs: string[];
  /** Refs of shipments the sender's organisation may see. */
  ownRefs: string[];
}): { route: 'draft' | 'pricing' | 'handover'; reason: string | null } {
  const hand = (reason: string) => ({ route: 'handover' as const, reason });
  if (input.intent === 'complaint') return hand('Complaint');
  if (input.intent === 'human_request') return hand('Asked for a person');
  if (input.intent === 'other') return hand('Outside what the assistant answers');
  // A booking is confirmed by a person (outside the assistant's scope, 02 §3.9).
  if (input.intent === 'booking_request') return hand('Booking request: a colleague confirms it');
  if (input.confidence < INTENT_ACCEPTED) return hand('Not sure what was asked');
  if (input.intent === 'quote_request') return { route: 'pricing', reason: null };
  if (!input.verified && SHIPMENT_INTENTS.includes(input.intent))
    return hand('Unknown number asking about a shipment');
  if (input.referencedRefs.some((r) => !input.ownRefs.includes(r)))
    return hand('Asked about a shipment that is not theirs');
  if (input.aiHandover) return hand('The assistant asked for a person');
  return { route: 'draft', reason: null };
}

/** A burst of messages is answered once, after 20 seconds of quiet (02 §3.9 edge case). */
export function readyToAnswer(lastMessageAt: Date, now: Date, quietMs = 20_000): boolean {
  return now.getTime() - lastMessageAt.getTime() >= quietMs;
}

/** WhatsApp allows free text only within 24 hours of the customer's last message; after that a template. */
export function withinSessionWindow(lastCustomerMessageAt: Date | null, now: Date): boolean {
  return lastCustomerMessageAt !== null && now.getTime() - lastCustomerMessageAt.getTime() < 24 * 3_600_000;
}

/** "Stop" (or its Arabic) on its own: the contact is never messaged proactively again. */
export function isOptOut(text: string): boolean {
  return /^\s*(stop|unsubscribe|opt[ -]?out|إلغاء|الغاء|توقف|ايقاف|إيقاف)\s*[.!]?\s*$/i.test(text);
}

/** Outside the working day (handover drafts then say "a colleague will reply in the morning"). */
export function outsideOfficeHours(
  now: Date,
  cal: {
    timeZone: string;
    workingDays: Weekday[];
    publicHolidays: string[];
    workdayStart: string;
    workdayEnd: string;
  },
): boolean {
  const day = localDateString(now, cal.timeZone);
  if (!cal.workingDays.includes(weekdayOf(day)) || cal.publicHolidays.includes(day)) return true;
  const p = localParts(now, cal.timeZone);
  const hhmm = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
  return hhmm < cal.workdayStart || hhmm >= cal.workdayEnd;
}
