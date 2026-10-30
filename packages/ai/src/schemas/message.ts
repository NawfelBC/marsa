import { MESSAGE_CLASSIFICATIONS } from '@marsa/core/enums';
import { z } from 'zod';
import { Lang, RefKind } from './common';

/** message.classify input (06 §10): code runs the reference regexes first and passes their results. */
export const MessageClassifyInput = z.object({
  channel: z.enum(['email', 'whatsapp']),
  mailboxPurpose: z.string().nullable(),
  from: z.object({ address: z.string().nullable(), name: z.string().nullable() }),
  subject: z.string().nullable(),
  /** At most the first 8,000 characters of the body (06 §10). */
  bodyText: z.string().max(8000),
  attachments: z.array(z.object({ filename: z.string(), mimeType: z.string(), sizeBytes: z.number().int() })),
  regexReferences: z.array(z.object({ kind: RefKind, value: z.string() })),
});
export type MessageClassifyInput = z.infer<typeof MessageClassifyInput>;

/** What the model may answer: `quote_sent` is set by code for outbound history (M14), never by the model. */
const INBOUND_CLASSES = MESSAGE_CLASSIFICATIONS.filter((c) => c !== 'quote_sent') as [
  Exclude<(typeof MESSAGE_CLASSIFICATIONS)[number], 'quote_sent'>,
  ...Array<Exclude<(typeof MESSAGE_CLASSIFICATIONS)[number], 'quote_sent'>>,
];

export const MessageClassification = z.object({
  classification: z.enum(INBOUND_CLASSES),
  confidence: z.number().min(0).max(1),
  language: Lang,
  isAutoReply: z.boolean(),
  urgency: z.enum(['urgent', 'normal', 'low']),
  references: z.array(z.object({ kind: RefKind, value: z.string(), quote: z.string() })),
  /** At most 25 words, English. */
  summary: z.string(),
  notes: z.string().nullable(),
});
export type MessageClassification = z.infer<typeof MessageClassification>;

/** message.link_shipment input (06 §10): at most 10 candidates, pre-filtered by code. */
export const MessageLinkInput = z.object({
  message: z.object({
    subject: z.string().nullable(),
    summary: z.string().nullable(),
    from: z.object({ address: z.string().nullable(), name: z.string().nullable() }),
    references: z.array(z.object({ kind: RefKind, value: z.string() })),
  }),
  candidates: z
    .array(
      z.object({
        shipmentId: z.string(),
        ref: z.string(),
        customer: z.string().nullable(),
        route: z.string().nullable(),
        mode: z.string().nullable(),
        eta: z.string().nullable(),
        keyRefs: z.array(z.string()),
      }),
    )
    .max(10),
});
export type MessageLinkInput = z.infer<typeof MessageLinkInput>;

export const ShipmentLink = z.object({
  /** Must be one of the candidates, or null. */
  shipmentId: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
});
export type ShipmentLink = z.infer<typeof ShipmentLink>;
