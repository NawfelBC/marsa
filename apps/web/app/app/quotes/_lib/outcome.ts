// Why a quote was lost (02 §2.9 "Mark lost"): the Lost card ranks these.
export const LOST_REASONS = ['price', 'transit_time', 'service', 'other'] as const;

export const LOST_REASON_LABEL: Record<(typeof LOST_REASONS)[number], string> = {
  price: 'Price',
  transit_time: 'Transit time',
  service: 'Service or schedule',
  other: 'Something else',
};

type Reason = (typeof LOST_REASONS)[number];

const asReason = (r: string | null): Reason | null =>
  r === null ? null : (LOST_REASONS as readonly string[]).includes(r) ? (r as Reason) : 'other';

/**
 * The Sales Coordinator's reading of a reply, waiting for a person (02 §3.8: below the 0.85 threshold),
 * in words: what it thinks happened, with the customer's own words.
 */
export function suggestionView(
  stored: {
    outcome: string;
    optionIndex: number | null;
    reason: string | null;
    quote: string | null;
  } | null,
  options: Array<{ label?: string | null }>,
): { outcome: 'won' | 'lost'; text: string; optionIndex: number | null; reason: Reason | null } | null {
  if (!stored || (stored.outcome !== 'won' && stored.outcome !== 'lost')) return null;
  const said = stored.quote ? ` The customer wrote: “${stored.quote}”` : '';
  if (stored.outcome === 'won') {
    const index =
      stored.optionIndex !== null && stored.optionIndex < options.length ? stored.optionIndex : null;
    const label = index === null ? '' : ` (${options[index]?.label ?? `option ${index + 1}`})`;
    return {
      outcome: 'won',
      text: `The reply reads as accepted${label}.${said}`,
      optionIndex: index,
      reason: null,
    };
  }
  const reason = asReason(stored.reason);
  const why = reason ? ` (${LOST_REASON_LABEL[reason].toLowerCase()})` : '';
  return { outcome: 'lost', text: `The reply reads as lost${why}.${said}`, optionIndex: null, reason };
}
