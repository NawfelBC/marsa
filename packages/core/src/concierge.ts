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

export type CopyType = 'customer_invoice' | 'bill_of_lading' | 'delivery_order';

/** The copies a message names (the AI says a copy is wanted; code says which, in English or Arabic). */
export function requestedCopies(text: string): CopyType[] {
  const out: CopyType[] = [];
  // Our invoice, not the shipper's commercial or proforma invoice (that is their document, a person sends it).
  const ours = text.replace(
    /\b(commercial|proforma|pro-forma)\s+invoices?\b|فاتور[ةه]\s+(ال)?(تجارية|مبدئية)/gi,
    '',
  );
  if (/\binvoice\b|فاتور/i.test(ours)) out.push('customer_invoice');
  if (/\bb\s*\/\s*l\b|\bbl\b|bill of lading|بوليص/i.test(text)) out.push('bill_of_lading');
  // "DO" only in capitals: "do" is a verb.
  if (/delivery order|[إا]ذن\s+(ال)?تسليم/i.test(text) || /\bD\.?O\b/.test(text)) out.push('delivery_order');
  return out;
}

export interface ShipmentDocument {
  docType: DocType;
  isDraft: boolean;
  superseded: boolean;
  fileId: string;
  filename: string;
  /** No other document was read from the same file (a combined PDF would leak its other papers). */
  soleOnFile: boolean;
  createdAt: Date;
}

export type CopyDecision =
  | { docType: CopyType; outcome: 'attach'; fileId: string; filename: string }
  | { docType: CopyType; outcome: 'issued' | 'not_yet' | 'person' };

/**
 * What each requested copy becomes (02 §3.9 step 3): the latest final copy of their own invoice or B/L
 * is attached; the delivery order is answered by its status; a copy shared with other papers in one
 * file, or one we do not hold, goes to a person.
 */
export function decideCopies(
  wanted: CopyType[],
  docs: ShipmentDocument[],
  sender: { isCustomer: boolean },
): CopyDecision[] {
  return wanted.map((docType) => {
    // Our invoice goes to the customer we billed, never to the shipper or consignee on the other side.
    if (docType === 'customer_invoice' && !sender.isCustomer) return { docType, outcome: 'person' };
    const current = docs
      .filter((d) => d.docType === docType && !d.superseded)
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime());
    const share = documentShareable({ docType, isDraft: false });
    if (share === 'status_only') return { docType, outcome: current.length > 0 ? 'issued' : 'not_yet' };
    const final = current.filter((d) => documentShareable(d) === 'send');
    const sendable = final.find((d) => d.soleOnFile);
    if (sendable) return { docType, outcome: 'attach', fileId: sendable.fileId, filename: sendable.filename };
    // Only a draft B/L so far: the final one is not issued yet.
    if (final.length === 0 && current.length > 0) return { docType, outcome: 'not_yet' };
    return { docType, outcome: 'person' };
  });
}

/** Country calling codes of the Gulf tenants (local numbers are written without them). */
export const CALLING_CODES: Record<string, string> = {
  AE: '971',
  SA: '966',
  OM: '968',
  QA: '974',
  KW: '965',
  BH: '973',
};

/**
 * One key per phone number however it is written: "+971 50 123 4567", "00971501234567" and the local
 * "050 123 4567" (with the tenant's country code) are the same; null when it is too short to be one.
 */
export function phoneKey(raw: string | null | undefined, callingCode: string): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, '').replace(/^00/, '');
  if (!raw.trim().startsWith('+') && d.startsWith('0')) d = `${callingCode}${d.replace(/^0+/, '')}`;
  return d.length >= 8 ? d : null;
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
}): { route: 'draft' | 'pricing' | 'handover'; reason: string | null; aiWords: boolean } {
  const hand = (reason: string, aiWords = false) => ({ route: 'handover' as const, reason, aiWords });
  const foreign = input.referencedRefs.some((r) => !input.ownRefs.includes(r));
  // The model's own holding reply is kept only where it chose the handover for a known sender talking
  // about their own shipments; a handover code decides gets code's words (nothing to echo or leak).
  const aiWords = input.verified && !foreign;
  if (input.intent === 'complaint') return hand('Complaint', aiWords);
  if (input.intent === 'human_request') return hand('Asked for a person', aiWords);
  if (input.intent === 'other') return hand('Outside what the assistant answers');
  // A booking is confirmed by a person (outside the assistant's scope, 02 §3.9).
  if (input.intent === 'booking_request') return hand('Booking request: a colleague confirms it');
  if (input.confidence < INTENT_ACCEPTED) return hand('Not sure what was asked');
  if (input.intent === 'quote_request') return { route: 'pricing', reason: null, aiWords: true };
  if (!input.verified && SHIPMENT_INTENTS.includes(input.intent))
    return hand('Unknown number asking about a shipment');
  if (foreign) return hand('Asked about a shipment that is not theirs');
  if (input.aiHandover) return hand('The assistant asked for a person', aiWords);
  return { route: 'draft', reason: null, aiWords: true };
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

/**
 * After the 24-hour window, the approved template that carries a reply (`marsa_customer_update`: "Hello,
 * this is {{1}} with an update: {{2}}"). Template parameters are single lines (Meta), so line breaks fold
 * into " · " and the text is cut at 1,000 characters.
 */
export function customerUpdateTemplate(
  companyName: string,
  body: string,
  language: 'en' | 'ar',
): { name: string; language: string; params: [string, string]; rendered: string } {
  const line = body
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' · ')
    .replace(/\s{4,}/g, ' ')
    .slice(0, 1000);
  const rendered =
    language === 'ar'
      ? `مرحباً، معكم ${companyName} بتحديث: ${line}`
      : `Hello, this is ${companyName} with an update: ${line}`;
  return { name: 'marsa_customer_update', language, params: [companyName, line], rendered };
}
