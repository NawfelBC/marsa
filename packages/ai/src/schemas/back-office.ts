import { z } from 'zod';
import { Lang } from './common';

// The Full package's prompts (06 §10): the Credit Controller's reminders, the Tender Analyst's mapping,
// locations and cover email, the Knowledge Officer's query and answer, the nightly rule proposal and
// OCR for scanned knowledge sources. Numbers in drafts come from the input only (number guard).

const Language = z.enum(['en', 'ar']);

// ---- reminder.draft (Credit Controller) ----

export const ReminderDraftInput = z.object({
  customer: z.object({ name: z.string() }),
  contact: z.object({ name: z.string().nullable() }),
  language: Language,
  /** 1 friendly, 2 firm, 3 final (02 §3.11). */
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  invoices: z
    .array(
      z.object({
        number: z.string(),
        issueDate: z.string(),
        dueDate: z.string(),
        daysOverdue: z.number().int(),
        /** Written by code ("AED 12,400.00"). */
        balance: z.string(),
        currency: z.string(),
      }),
    )
    .min(1)
    .max(30),
  /** Written by code, per currency ("AED 18,640.00"). */
  totalOverdue: z.string(),
  statementAttached: z.boolean(),
  staffSignature: z.string(),
});
export const ReminderDraft = z.object({
  subject: z.string(),
  body: z.string(),
  notes: z.string().nullable(),
});

// ---- payment.read_reply (Credit Controller) ----

export const PaymentReplyInput = z.object({
  customer: z.object({ name: z.string() }),
  /** Today in the tenant's time zone, YYYY-MM-DD: a promised day is read against it. */
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The customer's invoices still owed, written by code. */
  openInvoices: z.array(z.object({ number: z.string(), dueDate: z.string(), balance: z.string() })).max(30),
  reply: z.object({ subject: z.string().nullable(), bodyText: z.string().max(8000) }),
});
export const PaymentReply = z.object({
  intent: z.enum(['dispute', 'promise', 'paid', 'question', 'other']),
  /** Only numbers from openInvoices that the reply names (code drops any other). */
  invoiceNumbers: z.array(z.string()),
  /** promise only: the day they will pay, YYYY-MM-DD. */
  promisedDate: z.string().nullable(),
  /** The reply's own words that show the intent. */
  quote: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  notes: z.string().nullable(),
});

// ---- tender.map_columns ----

export const TENDER_MAP_FIELDS = [
  'origin',
  'destination',
  'origin_country',
  'destination_country',
  'mode',
  'equipment',
  'volume',
  'volume_unit',
  'currency',
  'price_to_fill',
  'transit_to_fill',
  'validity',
  'remarks',
  'ignore',
] as const;

export const TenderMapInput = z.object({
  /** First 25 rows of each visible sheet, cells cut to 60 characters. */
  sheets: z
    .array(z.object({ name: z.string(), rows: z.array(z.array(z.string())) }))
    .min(1)
    .max(10),
  customerName: z.string().nullable(),
});
export const TenderSheetMapping = z.object({
  sheet: z.string(),
  headerRow: z.number().int(),
  dataStartRow: z.number().int(),
  columns: z.array(
    z.object({
      index: z.number().int(),
      header: z.string(),
      field: z.enum(TENDER_MAP_FIELDS),
      /** A price column for one weight band or equipment ("+45 kg", "40HC"); null for a single price. */
      band: z.string().nullable(),
      confidence: z.number().min(0).max(1),
    }),
  ),
  outputColumns: z.object({ price: z.number().int().nullable(), transit: z.number().int().nullable() }),
  notes: z.string().nullable(),
});

// ---- tender.normalize_locations ----

export const LocationInput = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        text: z.string(),
        countryHint: z.string().nullable(),
        /** Found by code in the bundled table; the AI only chooses among them. */
        candidates: z.array(z.object({ code: z.string(), name: z.string(), country: z.string() })).max(5),
      }),
    )
    .min(1)
    .max(60),
});
export const LocationResolution = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      code: z.string().nullable(),
      confidence: z.number().min(0).max(1),
      reason: z.string().nullable(),
    }),
  ),
});

// ---- tender.draft_cover ----

export const TenderCoverInput = z.object({
  customer: z.object({ name: z.string(), contactName: z.string().nullable(), language: Language }),
  tender: z.object({
    name: z.string(),
    laneCount: z.number().int(),
    pricedCount: z.number().int(),
    gapCount: z.number().int(),
    validUntil: z.string().nullable(),
    currency: z.string().nullable(),
  }),
  assumptions: z.array(z.string()).max(10),
  exclusions: z.array(z.string()).max(10),
  signature: z.string(),
});
export const TenderCoverDraft = z.object({
  subject: z.string(),
  body: z.string(),
  notes: z.string().nullable(),
});

// ---- knowledge.rewrite_query ----

export const KnowledgeQueryInput = z.object({
  question: z.string(),
  language: Language,
  recentQuestions: z.array(z.string()).max(3),
  knownCustomers: z.array(z.object({ id: z.string(), name: z.string() })).max(20),
});
export const KnowledgeQuery = z.object({
  searchQuery: z.string(),
  searchQueryAr: z.string().nullable(),
  /** Must be one of knownCustomers. */
  mentionedCustomerId: z.string().nullable(),
  notes: z.string().nullable(),
});

// ---- knowledge.answer (the single knowledge answer schema, 06 §10) ----

export const KnowledgeAnswerInput = z.object({
  question: z.string(),
  language: Language,
  chunks: z.array(z.object({ chunkId: z.string(), sourceTitle: z.string(), text: z.string() })).max(8),
  userRole: z.string(),
  /** Who usually knows, for the "I couldn't find this" answer. */
  escalationContact: z.string().nullable(),
});
export const KnowledgeAnswer = z.object({
  grounded: z.boolean(),
  answer: z.string(),
  citations: z.array(z.string()),
  followUpQuestion: z.string().nullable(),
});

// ---- memory.propose_rule ----

export const RuleProposalInput = z.object({
  crewRoleKey: z.string(),
  promptKey: z.string(),
  customerName: z.string().nullable(),
  /** 3–10 similar corrections selected by code: what the draft said, what the person sent. */
  corrections: z
    .array(z.object({ before: z.string(), after: z.string(), changed: z.array(z.string()) }))
    .min(3)
    .max(10),
});
export const RuleProposal = z.object({
  propose: z.boolean(),
  instruction: z.string().nullable(),
  scope: z.object({
    organizationId: z.string().nullable(),
    lane: z.string().nullable(),
    docType: z.string().nullable(),
  }),
  evidenceCount: z.number().int(),
  notes: z.string().nullable(),
});

// ---- document.ocr_text ----

export const OcrInput = z.object({
  filename: z.string(),
  /** The pages requested (1-based, inclusive). */
  fromPage: z.number().int().min(1),
  toPage: z.number().int().min(1),
});
export const OcrText = z.object({
  pages: z.array(z.object({ page: z.number().int(), text: z.string(), language: Lang })),
  notes: z.string().nullable(),
});
