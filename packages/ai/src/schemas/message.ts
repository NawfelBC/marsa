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

export const MessageClassification = z.object({
  classification: z.enum(MESSAGE_CLASSIFICATIONS),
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
