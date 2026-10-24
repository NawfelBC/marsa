import { groupDigits } from './group';

export interface NumberFormatOptions {
  /** Fixed number of decimals (default 0). */
  decimals?: number;
}

/** Thousands separators, Latin digits, fixed decimals: `3,412`, `18,040.000`. */
export function formatNumber(value: number, options: NumberFormatOptions = {}): string {
  if (!Number.isFinite(value)) throw new TypeError(`Cannot format non-finite number: ${value}`);
  const fixed = Math.abs(value).toFixed(options.decimals ?? 0);
  const [intPart = '0', fraction] = fixed.split('.');
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${sign}${groupDigits(intPart)}${fraction ? `.${fraction}` : ''}`;
}

/** A ratio (0.86) as a percentage: integer unless precision matters (`86%`, `15.9%`). */
export function formatPercent(ratio: number, options: NumberFormatOptions = {}): string {
  return `${formatNumber(ratio * 100, options)}%`;
}
