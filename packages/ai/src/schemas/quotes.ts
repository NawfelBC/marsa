import { z } from 'zod';
import { F, Lang } from './common';

// Schemas of the Pricing Officer's and the Procurement Officer's prompts (06 §10: quote.extract_request,
// quote.draft_question, quote.draft_reply, rates.draft_request, rates.parse_reply). The AI reads and
// writes; every number used as a fact (weights, prices, dates) is checked against the input by code.

export const QuoteExtractInput = z.object({
  channel: z.enum(['email', 'whatsapp']),
  from: z.object({ address: z.string().nullable(), name: z.string().nullable() }),
  subject: z.string().nullable(),
  bodyText: z.string(),
  /** Text layer of small attachments (a packing list in the email), if any. */
  attachmentsText: z.string().nullable(),
  /** The message's local date and weekday, so "ready Thursday" resolves ("2026-10-27 (Tuesday)"). */
  messageDate: z.string(),
  customer: z.object({ name: z.string(), preferredLanguage: z.enum(['en', 'ar']).nullable() }).nullable(),
});
export type QuoteExtractInput = z.infer<typeof QuoteExtractInput>;

export const QuoteRequestExtraction = z.object({
  isQuoteRequest: z.boolean(),
  mode: F(z.enum(['air', 'sea_fcl', 'sea_lcl', 'road', 'unknown'])),
  /** As written ("DXB", "Frankfurt", "Jebel Ali"); code resolves the UN/LOCODE. */
  origin: F(z.string()),
  destination: F(z.string()),
  serviceScope: F(z.enum(['port_to_port', 'door_to_port', 'port_to_door', 'door_to_door', 'unknown'])),
  incoterm: F(z.string()),
  pieces: F(z.number().int()),
  packageType: F(z.string()),
  dimensions: z.array(
    z.object({
      l: F(z.number()),
      w: F(z.number()),
      h: F(z.number()),
      unit: F(z.enum(['cm', 'in', 'm'])),
      qty: F(z.number().int()),
    }),
  ),
  /** The total gross weight; `grossWeightIsPerPiece` when the message gave it per piece. */
  grossWeight: F(z.number()),
  grossWeightUnit: F(z.enum(['kg', 'lb', 't'])),
  grossWeightIsPerPiece: z.boolean(),
  volumeCbm: F(z.number()),
  containers: z.array(z.object({ type: F(z.string()), count: F(z.number().int()) })),
  commodity: F(z.string()),
  isHazardous: F(z.enum(['yes', 'no', 'unknown'])),
  unNumber: F(z.string()),
  temperatureControlled: F(z.enum(['yes', 'no', 'unknown'])),
  /** YYYY-MM-DD resolved against messageDate, or "asap"; the source quotes the words used. */
  readyDate: F(z.string()),
  /** What a person must ask before pricing, in English (code decides what is required). */
  missingInfo: z.array(z.string()),
  language: Lang,
  notes: z.string().nullable(),
});
export type QuoteRequestExtraction = z.infer<typeof QuoteRequestExtraction>;

export const QuestionInput = z.object({
  language: z.enum(['en', 'ar']),
  customer: z.object({ name: z.string(), contactName: z.string().nullable() }),
  missingInfo: z.array(z.object({ field: z.string(), why: z.string() })).min(1),
  requestSummary: z.string(),
  originalSubject: z.string().nullable(),
  originalMessageExcerpt: z.string(),
  signature: z.string(),
  channel: z.enum(['email', 'whatsapp']),
});
export type QuestionInput = z.infer<typeof QuestionInput>;

export const QuestionDraft = z.object({
  subject: z.string().nullable(),
  body: z.string(),
  notes: z.string().nullable(),
});

export const QuoteReplyInput = z.object({
  language: z.enum(['en', 'ar']),
  channel: z.enum(['email', 'whatsapp']),
  customer: z.object({ name: z.string(), contactName: z.string().nullable() }),
  /** "Air freight DXB → Frankfurt, 3 pallets 120 × 80 × 100 cm, 420 kg (480 kg chargeable), ready Thu 29 Oct". */
  request: z.string(),
  /** Already formatted by code: "AED 5,816", "Thu 29 Oct", "1 day". */
  options: z
    .array(
      z.object({
        label: z.string(),
        routing: z.string(),
        transitDays: z.string().nullable(),
        sellTotal: z.string(),
        keyInclusions: z.array(z.string()),
        keyExclusions: z.array(z.string()),
      }),
    )
    .min(1),
  validUntil: z.string(),
  assumptions: z.array(z.string()),
  missingInfo: z.array(z.string()),
  /** The tenant's learned rules and tone ("Write 'all-in' next to every price"). */
  styleRules: z.array(z.string()),
  tone: z.enum(['formal', 'friendly']),
  originalSubject: z.string().nullable(),
  originalMessageExcerpt: z.string(),
  signature: z.string(),
});
export type QuoteReplyInput = z.infer<typeof QuoteReplyInput>;

export const QuoteReplyDraft = z.object({
  subject: z.string().nullable(),
  body: z.string(),
  language: Lang,
  usedOptionLabels: z.array(z.string()),
  notes: z.string().nullable(),
});

export const RateRequestInput = z.object({
  partner: z.object({
    name: z.string(),
    contactName: z.string().nullable(),
    language: z.enum(['en', 'ar']),
    /** Shipping line, airline, NVOCC, overseas agent or trucker (B251). */
    type: z.string(),
  }),
  lane: z.object({ origin: z.string(), destination: z.string(), scope: z.string(), mode: z.string() }),
  /** "2 × 20′, paint, 18,000 kg, ready Mon 9 Nov". */
  cargo: z.string(),
  service: z.string(),
  /** Every cargo fact the supplier needs, in code's words ("DG: Class 3, UN1263, packing group II"). */
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  /** What the price must show: base freight, each surcharge named, local charges, … (B252). */
  ask: z.array(z.string()),
  /** "14:00 Dubai time today". */
  deadline: z.string(),
  /** "[RR-1042]": must appear in the subject (D28). */
  requestRef: z.string(),
  signature: z.string(),
  /** The start of the last email the forwarder wrote to this supplier, to match its tone; null if none. */
  styleSample: z.string().nullable(),
});
export type RateRequestInput = z.infer<typeof RateRequestInput>;

export const RateRequestDraft = z.object({
  subject: z.string(),
  body: z.string(),
  notes: z.string().nullable(),
});

export const RateReplyInput = z.object({
  originalRequest: z.object({ ref: z.string(), lane: z.string(), cargo: z.string() }),
  /** email, or whatsapp for text a person pasted from a chat (a screenshot comes as a file). */
  channel: z.enum(['email', 'whatsapp']),
  reply: z.object({ from: z.string().nullable(), subject: z.string().nullable(), bodyText: z.string() }),
  /** Text of the reply's attachments (a PDF or Excel rate), if any. */
  attachmentsText: z.string().nullable(),
  /** A screenshot (or a scanned rate) comes as a file: its text is read from the image. */
  hasImage: z.boolean(),
});
export type RateReplyInput = z.infer<typeof RateReplyInput>;

const Basis = z.enum(['per_shipment', 'per_kg', 'per_cbm', 'per_container', 'per_wm', 'per_bl', 'unknown']);
const OfferLineKind = z.enum(['freight', 'surcharge', 'origin_charge', 'destination_charge', 'other']);

export const RateReplyParse = z.object({
  /** False when the partner declines or only asks questions. */
  quoted: z.boolean(),
  declinedReason: z.string().nullable(),
  questions: z.array(z.string()),
  lines: z.array(
    z.object({
      /** freight (base ocean/air/road), surcharge (BAF, war risk…), origin or destination local charge. */
      kind: OfferLineKind,
      description: F(z.string()),
      amount: F(z.number()),
      currency: F(z.string()),
      basis: F(Basis),
    }),
  ),
  total: F(z.number()),
  currency: F(z.string()),
  /** The supplier says local charges are included ("all-in incl. THC"). */
  localChargesIncluded: F(z.boolean()),
  /** YYYY-MM-DD. */
  validUntil: F(z.string()),
  transitDays: F(z.number().int()),
  /** Transshipment or discharge port as written ("via Khor Fakkan"). */
  transshipmentPort: F(z.string()),
  /** A trucking leg in the routing, as written ("Khor Fakkan to Jebel Ali by truck"). */
  truckingLeg: F(z.string()),
  /** Free days at destination (before demurrage/detention). */
  freeDays: F(z.number().int()),
  conditions: z.array(z.string()),
  exclusions: z.array(z.string()),
  isOutOfOffice: z.boolean(),
  confidence: z.number().min(0).max(1),
});
export type RateReplyParse = z.infer<typeof RateReplyParse>;

/** rates.extract_observations input (M14): one past email, read for the prices in it. */
export const RateObservationsInput = z.object({
  /** outbound: the forwarder sent it (a quote to a customer); inbound: a partner, carrier or customer did. */
  direction: z.enum(['inbound', 'outbound']),
  /** Who code knows the other side to be (from Organizations), or unknown. */
  counterpart: z.object({
    role: z.enum(['customer', 'partner', 'carrier', 'unknown']),
    name: z.string().nullable(),
  }),
  from: z.object({ address: z.string().nullable(), name: z.string().nullable() }),
  subject: z.string().nullable(),
  /** The new text of the email (quoted history removed), at most 12,000 characters. */
  bodyText: z.string().max(12_000),
  /** Text of the attachments (a PDF quotation, an Excel rate sheet), if any. */
  attachmentsText: z.string().nullable(),
  /** YYYY-MM-DD: the email's date, for "valid this month" and "until Friday". */
  messageDate: z.string(),
});
export type RateObservationsInput = z.infer<typeof RateObservationsInput>;

const SurchargeBasis = z.enum([
  'per_kg',
  'per_cbm',
  'per_wm',
  'per_container',
  'per_shipment',
  'percent_of_freight',
  'unknown',
]);

export const RateObservation = z.object({
  /** sold: a price the forwarder gave a customer; bought: a price a partner or carrier gave the forwarder. */
  kind: z.enum(['sold', 'bought']),
  /** Where the price was read: the email body, or an attached quote or rate sheet. */
  foundIn: z.enum(['body', 'attachment']),
  mode: z.enum(['sea_fcl', 'sea_lcl', 'air', 'road']),
  // The fields pricing depends on carry their evidence (06 §8.1); the others are plain values.
  origin: F(z.string()),
  /** A UN/LOCODE suggestion for the origin when sure (code checks it); otherwise null. */
  originLocode: z.string().nullable(),
  destination: F(z.string()),
  destinationLocode: z.string().nullable(),
  via: z.string().nullable(),
  /** FCL container type as written ("40HC", "20'GP"). */
  equipment: z.string().nullable(),
  unit: z.enum(['per_kg', 'per_cbm', 'per_wm', 'per_20', 'per_40', 'per_40hc', 'per_shipment']).nullable(),
  /** The price as a number exactly as written (2,840.00 → 2840): per unit, or the all-in total. */
  price: F(z.number()),
  currency: F(z.string()),
  minCharge: z.number().nullable(),
  transitDays: z.number().int().nullable(),
  /** YYYY-MM-DD. */
  validFrom: z.string().nullable(),
  validTo: F(z.string()),
  /** The customer (sold) or the partner or carrier (bought), as written. */
  party: z.string().nullable(),
  surcharges: z.array(
    z.object({
      name: z.string(),
      amount: z.number(),
      currency: z.string().nullable(),
      basis: SurchargeBasis,
    }),
  ),
  confidence: z.number().min(0).max(1),
});
export type RateObservation = z.infer<typeof RateObservation>;

export const RateObservationsExtraction = z.object({
  /** False when the email gives no price at all ("we will revert", a question, a booking). */
  hasPrices: z.boolean(),
  // No maxItems: Gemini refuses it in a response schema (400); code keeps the first 40.
  observations: z.array(RateObservation),
  confidence: z.number().min(0).max(1),
  notes: z.string().nullable(),
});
export type RateObservationsExtraction = z.infer<typeof RateObservationsExtraction>;
