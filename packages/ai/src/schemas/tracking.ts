import { AIR_STATUSES, ROAD_STATUSES, SEA_STATUSES } from '@marsa/core/tracking';
import { z } from 'zod';
import { F, Lang } from './common';

// tracking.extract_milestones (FEATURES-WOW §6.1): a carrier's, airline's or trucker's status email read
// into the source's own status words, with the exact words each value came from. The model never
// translates to milestones and never computes a date: code maps statuses through its tables and parses
// the dates, and a value whose quote is not in the email is dropped.

export const TrackingExtractInput = z.object({
  from: z.object({ address: z.string().nullable(), name: z.string().nullable() }),
  subject: z.string().nullable(),
  bodyText: z.string(),
  /** The email's local date and weekday, so "arrived yesterday" resolves ("2026-10-27 (Tuesday)"). */
  messageDate: z.string(),
  /** Known references of the linked shipment (hints only; never copied unless the email shows them). */
  expectedRefs: z.array(z.string()).max(20),
});
export type TrackingExtractInput = z.infer<typeof TrackingExtractInput>;

const STATUSES = [...new Set<string>([...SEA_STATUSES, ...AIR_STATUSES, ...ROAD_STATUSES])] as [
  string,
  ...string[],
];

export const MilestoneExtraction = z.object({
  isStatusUpdate: z.boolean(),
  sourceKind: z.enum(['sea_carrier', 'airline', 'road_carrier', 'unknown']),
  events: z.array(
    z.object({
      /** One of the source's status words (sea, IATA FSU or road); `other` when none fits. */
      status: z.enum(STATUSES),
      classifier: z.enum(['actual', 'estimated', 'planned']),
      /** YYYY-MM-DD, or YYYY-MM-DDTHH:MM local time as written (an offset only when the email gives one). */
      time: F(z.string()),
      location: F(z.string()),
      /** UN/LOCODE only when the email writes it. */
      locode: F(z.string()),
      containerNumber: F(z.string()),
      vessel: F(z.string()),
      voyage: F(z.string()),
      flight: F(z.string()),
    }),
  ),
  language: Lang,
  notes: z.string().nullable(),
});
export type MilestoneExtraction = z.infer<typeof MilestoneExtraction>;
