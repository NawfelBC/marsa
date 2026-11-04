import { z } from 'zod';
import { F } from './common';

// advisory.extract (M16, B263): a carrier's customer advisory read into items, each with its source
// line. Code resolves the ports, checks every amount against the text and matches the items.

export const AdvisoryExtractInput = z.object({
  from: z.string().nullable(),
  subject: z.string().nullable(),
  /** The email body or the pasted text. */
  text: z.string(),
  /** Text of an attached or uploaded PDF, if any. */
  attachmentsText: z.string().nullable(),
  /** YYYY-MM-DD, to resolve "from 1 November" without a year. */
  today: z.string(),
});
export type AdvisoryExtractInput = z.infer<typeof AdvisoryExtractInput>;

const Change = z.enum([
  'surcharge',
  'port_change',
  'booking_suspension',
  'free_time_change',
  'schedule_change',
  'other',
]);
const Basis = z.enum(['per_container', 'per_20', 'per_40', 'per_teu', 'per_bl', 'per_shipment', 'unknown']);
const Cargo = z.enum(['dg', 'reefer', 'oog', 'general']);

export const AdvisoryExtraction = z.object({
  /** False for a newsletter, a marketing mail or anything that changes nothing. */
  isAdvisory: z.boolean(),
  carrier: F(z.string()),
  title: F(z.string()),
  /** YYYY-MM-DD. */
  advisoryDate: F(z.string()),
  effectiveDate: F(z.string()),
  items: z.array(
    z.object({
      change: Change,
      description: F(z.string()),
      amount: F(z.number()),
      currency: F(z.string()),
      basis: F(Basis),
      /** Ports, terminals or countries as written ("Jebel Ali", "all Arabian Gulf ports"). */
      ports: z.array(z.string()),
      cargoTypes: z.array(Cargo),
      effectiveDate: F(z.string()),
    }),
  ),
  confidence: z.number().min(0).max(1),
});
export type AdvisoryExtraction = z.infer<typeof AdvisoryExtraction>;
