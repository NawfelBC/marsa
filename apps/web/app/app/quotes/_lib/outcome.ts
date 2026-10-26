// Why a quote was lost (02 §2.9 "Mark lost"): the Lost card ranks these.
export const LOST_REASONS = ['price', 'transit_time', 'service', 'other'] as const;

export const LOST_REASON_LABEL: Record<(typeof LOST_REASONS)[number], string> = {
  price: 'Price',
  transit_time: 'Transit time',
  service: 'Service or schedule',
  other: 'Something else',
};
