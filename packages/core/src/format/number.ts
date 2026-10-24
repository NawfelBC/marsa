import { groupDigits } from './group';

export interface NumberFormatOptions {
  /** Fixed number of decimals (default 0). */
  decimals?: number;
}

/** Thousands separators, Latin digits, fixed decimals: `3,412`, `18,040.000`. */
export function formatNumber(value: number, options: NumberFormatOptions = {}): string {
  if (!Number.isFinite(value)) throw new TypeError(`Cannot format non-finite number: ${value}`);
  if (Math.abs(value) >= 1e21) throw new RangeError(`Number too large to format: ${value}`);
  const decimals = options.decimals ?? 0;
  // Round in decimal (via the exponent string) so 1.005 → 1.01, not the binary-float 1.00.
  const rounded = Number(`${Math.round(Number(`${Math.abs(value)}e${decimals}`))}e-${decimals}`);
  const fixed = rounded.toFixed(decimals);
  const [intPart = '0', fraction] = fixed.split('.');
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${sign}${groupDigits(intPart)}${fraction ? `.${fraction}` : ''}`;
}

/** A ratio (0.86) as a percentage: integer unless precision matters (`86%`, `15.9%`). */
export function formatPercent(ratio: number, options: NumberFormatOptions = {}): string {
  return `${formatNumber(ratio * 100, options)}%`;
}
