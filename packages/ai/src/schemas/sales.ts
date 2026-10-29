import { z } from 'zod';
import { Lang } from './common';

/** A draft's language: English or Arabic (a mixed request is answered in one of them). */
const Language = z.enum(['en', 'ar']);

// Schemas of the Sales Coordinator's and the Customer Service Officer's prompts (06 §10: followup.draft,
// quote.classify_outcome, concierge.reply). Every price, date and reference reaches the model already
// written by code; the number guard compares what it writes with what it was given.

export const FollowupDraftInput = z.object({
  kind: z.enum(['quote_followup', 'dormant_checkin']),
  channel: z.enum(['email', 'whatsapp']),
  customer: z.object({ name: z.string(), contactName: z.string().nullable(), language: Language }),
  /** 1: a friendly reminder; 2: offer help (another option, a call). */
  followupNumber: z.number().int().min(1).max(3),
  quote: z
    .object({
      number: z.string(),
      /** "Air freight DXB → Frankfurt, 3 pallets". */
      route: z.string(),
      /** The option to mention, as code wrote it ("Option B · via Doha, 2 days: AED 5,816"). */
      bestOption: z.string().nullable(),
      /** "Thursday 29 October". */
      validUntil: z.string().nullable(),
      /** "on Friday", "3 days ago". */
      sent: z.string(),
    })
    .nullable(),
  history: z
    .object({
      /** "58 days ago". */
      lastShipment: z.string(),
      /** "6 containers / month". */
      usually: z.string(),
      /** "Jebel Ali → Riyadh", when one lane stands out. */
      usualLane: z.string().nullable(),
    })
    .nullable(),
  signature: z.string(),
});
export type FollowupDraftInput = z.infer<typeof FollowupDraftInput>;

export const FollowupDraft = z.object({
  /** Null for WhatsApp. */
  subject: z.string().nullable(),
  body: z.string(),
  notes: z.string().nullable(),
});
export type FollowupDraft = z.infer<typeof FollowupDraft>;

export const QuoteOutcomeInput = z.object({
  quote: z.object({
    number: z.string(),
    options: z.array(z.object({ label: z.string(), sellTotal: z.string() })).min(1),
    validUntil: z.string().nullable(),
  }),
  reply: z.object({ from: z.string().nullable(), bodyText: z.string() }),
  language: Lang,
});
export type QuoteOutcomeInput = z.infer<typeof QuoteOutcomeInput>;

export const QuoteOutcome = z.object({
  outcome: z.enum(['won', 'lost', 'still_open', 'needs_revision', 'unclear']),
  /** Must be one of the option labels. */
  chosenOptionLabel: z.string().nullable(),
  lostReason: z
    .enum([
      'price',
      'transit_time',
      'service',
      'went_with_competitor',
      'shipment_cancelled',
      'no_response',
      'other',
    ])
    .nullable(),
  /** The words of the reply that support the outcome. */
  reasonQuote: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  notes: z.string().nullable(),
});
export type QuoteOutcome = z.infer<typeof QuoteOutcome>;

export const ConciergeReplyInput = z.object({
  customer: z.object({
    /** The organisation, or null for an unknown number. */
    name: z.string().nullable(),
    contactName: z.string().nullable(),
    language: Language.nullable(),
    verified: z.boolean(),
  }),
  message: z.string(),
  recentConversation: z.array(z.object({ from: z.enum(['customer', 'us']), text: z.string() })).max(10),
  /** Only the sender's own shipments, with every fact already written by code. */
  customerShipments: z
    .array(
      z.object({
        ref: z.string(),
        route: z.string(),
        stage: z.string(),
        /** "ETA Monday 2 November", "arrived Saturday 24 October". */
        eta: z.string().nullable(),
        lastEvent: z.string().nullable(),
        /**
         * The latest transport milestone with its source and age, written by code ("Departed Ningbo on
         * Wednesday 21 October, from the carrier email, 2 days ago"); absent when there is none.
         */
        tracking: z.string().optional(),
        /** Said when that milestone is older than the tenant's limit: the reply must not sound sure. */
        trackingStale: z.string().optional(),
        /** Documents the customer still has to send. */
        missingFromCustomer: z.array(z.string()),
      }),
    )
    .max(10),
  /** Facts the assistant may share: office hours, address, required documents. */
  faq: z.array(z.string()).max(10),
  /** Pre-approved prices (off in v1, D7). */
  instantPriceLanes: z.array(z.object({ lane: z.string(), priceText: z.string() })),
  /** "A colleague will reply in the morning" is added outside office hours. */
  outsideOfficeHours: z.boolean(),
  handoverContact: z.string().nullable(),
});
export type ConciergeReplyInput = z.infer<typeof ConciergeReplyInput>;

export const ConciergeReply = z.object({
  intent: z.enum([
    'shipment_status',
    'document_copy',
    'quote_request',
    'booking_request',
    'faq',
    'complaint',
    'human_request',
    'greeting',
    'other',
  ]),
  /** How sure the assistant is of the intent. */
  confidence: z.number().min(0).max(1),
  /** WhatsApp-length, in the customer's language. */
  reply: z.string(),
  language: Language,
  needsHandover: z.boolean(),
  handoverReason: z.string().nullable(),
  /** Must be the customer's own shipments. */
  referencedShipmentRefs: z.array(z.string()),
  notes: z.string().nullable(),
});
export type ConciergeReply = z.infer<typeof ConciergeReply>;
