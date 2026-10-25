import { z } from 'zod';

// Shared response pieces (06-ai-layer §8.1, §10). Nullable, never optional: the model always returns
// every key.

export const Lang = z.enum(['en', 'ar', 'mixed']);

export const RefKind = z.enum([
  'container',
  'mbl',
  'hbl',
  'awb',
  'hawb',
  'booking',
  'job_ref',
  'quote_number',
  'invoice_number',
  'other',
]);

export const Source = z.object({
  quote: z.string().nullable(),
  page: z.number().int().nullable(),
});

/** A field with its evidence: value, the model's confidence, and the exact supporting text. */
export const F = <T extends z.ZodType>(t: T) =>
  z.object({ value: t.nullable(), confidence: z.number().min(0).max(1), source: Source });
