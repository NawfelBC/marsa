import { z } from 'zod';

// Schemas of the Shipment Controller's and the Chief of Staff's prompts (06 §10: chase.draft, brief.write,
// brief.parse_owner_reply, report.write_narrative). Every number reaches the model already formatted by
// code, so the number guard can compare what it writes with what it was given.

const language = z.enum(['en', 'ar']);

export const ChaseDraftInput = z.object({
  recipient: z.object({
    /** The organisation ("Ningbo Hengda Export Co."). */
    name: z.string(),
    /** The person ("Ms. Chen"), when known. */
    contactName: z.string().nullable(),
    role: z.enum(['shipper', 'carrier', 'partner_agent']),
    language,
  }),
  /** One entry per shipment: a chase may ask one contact for documents of several shipments. */
  shipments: z
    .array(
      z.object({
        ref: z.string(),
        route: z.string().nullable(),
        /** "arrives in Jebel Ali on Thursday 29 October" — dates already written out by code. */
        keyDate: z.string().nullable(),
        /** "container MSCU6612083", "B/L MEDU7724519". */
        keyRefs: z.array(z.string()).max(4),
        /** Plain names: "signed commercial invoice", "packing list". */
        missingDocs: z.array(z.string()).min(1).max(8),
        /** Why it is needed, e.g. "to clear customs". */
        reason: z.string().nullable(),
      }),
    )
    .min(1)
    .max(6),
  chaseNumber: z.number().int().min(1).max(3),
  channel: z.enum(['email', 'whatsapp']),
  signature: z.string(),
});
export type ChaseDraftInput = z.infer<typeof ChaseDraftInput>;

export const ChaseDraft = z.object({
  /** Null for WhatsApp. */
  subject: z.string().nullable(),
  body: z.string(),
  tone: z.enum(['polite', 'firm', 'urgent']),
  notes: z.string().nullable(),
});
export type ChaseDraft = z.infer<typeof ChaseDraft>;

export const BriefWriteInput = z.object({
  ownerSalutation: z.string(),
  language,
  /** "Yesterday", "Since Friday". */
  periodLabel: z.string(),
  /** The figures as code formats them; only context for the titles. */
  metrics: z.record(z.string(), z.union([z.string(), z.number()])),
  /** Up to three decisions, by priority: plain facts from code. */
  decisions: z.array(z.object({ index: z.number().int().min(1).max(3), facts: z.string() })).max(3),
  highlights: z.array(z.string()).max(5).default([]),
});
export type BriefWriteInput = z.infer<typeof BriefWriteInput>;

const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\n\t]*$/, 'one line');

export const BriefDraft = z.object({
  /** One per decision, same order as the input, e.g. "Al Majid quote, AED 5,816". */
  decisionTitles: z.array(oneLine(60)).max(3),
  highlight: oneLine(80).nullable(),
  notes: z.string().nullable(),
});
export type BriefDraft = z.infer<typeof BriefDraft>;

export const OwnerReplyInput = z.object({
  message: z.string().max(2000),
  language,
  /** The decisions the owner can refer to, by their number in the brief. */
  briefDecisions: z.array(z.object({ index: z.number().int().min(1), title: z.string() })).max(10),
  /** A "Reply YES to send …" waiting for the owner's answer. */
  pendingConfirmation: z.object({ question: z.string() }).nullable(),
});
export type OwnerReplyInput = z.infer<typeof OwnerReplyInput>;

export const OwnerReplyIntent = z.object({
  intent: z.enum(['approve', 'reject', 'confirm_yes', 'confirm_no', 'question', 'open_app', 'other']),
  /** Which brief decision the owner means, if any. */
  decisionIndex: z.number().int().nullable(),
  question: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  notes: z.string().nullable(),
});
export type OwnerReplyIntent = z.infer<typeof OwnerReplyIntent>;

export const ReportNarrativeInput = z.object({
  period: z.object({ kind: z.enum(['week', 'month']), label: z.string() }),
  /** Figures as code formats them ("3,412", "~186 h", "AED 6,910", "14 min"). */
  metrics: z.record(z.string(), z.string()),
  previousMetrics: z.record(z.string(), z.string()).nullable(),
  /** "Before" figures from the diagnostic, when measured. */
  baseline: z.record(z.string(), z.string()).nullable(),
  perCrew: z.array(z.object({ crew: z.string(), tasks: z.string() })).max(13),
  notableItems: z.array(z.string()).max(8).default([]),
});
export type ReportNarrativeInput = z.infer<typeof ReportNarrativeInput>;

const Narrative = z.object({
  headline: z.string().max(140),
  paragraphs: z.array(z.string()).min(1).max(4),
  highlights: z.array(z.string()).max(6),
});

export const ReportNarrative = z.object({
  en: Narrative,
  ar: Narrative,
  notes: z.string().nullable(),
});
export type ReportNarrative = z.infer<typeof ReportNarrative>;
