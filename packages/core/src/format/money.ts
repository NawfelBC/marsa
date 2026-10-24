import { groupDigits } from './group';

// Money is always integer minor units plus an ISO 4217 code; never floats (CLAUDE.md conventions).

const EXPONENTS: Record<string, number> = {
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  CLP: 0,
  ISK: 0,
  JPY: 0,
  KRW: 0,
  UGX: 0,
  VND: 0,
};

const CURRENCY_RE = /^[A-Z]{3}$/;

function assertCurrency(currency: string): void {
  if (!CURRENCY_RE.test(currency)) throw new TypeError(`Invalid currency code: ${currency}`);
}

/** Number of decimals in the currency's minor unit (AED 2, KWD 3, JPY 0). */
export function currencyExponent(currency: string): number {
  assertCurrency(currency);
  return EXPONENTS[currency] ?? 2;
}

export type MinorUnits = number | bigint;

export interface MoneyFormatOptions {
  /** `auto` drops an all-zero fraction (`AED 5,816`); `always` keeps it (`USD 1,240.00`). */
  decimals?: 'auto' | 'always';
}

function toBigInt(minor: MinorUnits): bigint {
  if (typeof minor === 'bigint') return minor;
  if (!Number.isSafeInteger(minor)) throw new TypeError(`Minor units must be a safe integer, got ${minor}`);
  return BigInt(minor);
}

/** The amount without the currency code: `4,416`, `2,400.00`. */
export function formatAmount(minor: MinorUnits, currency: string, options: MoneyFormatOptions = {}): string {
  const exponent = currencyExponent(currency);
  const value = toBigInt(minor);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(exponent + 1, '0');
  const intPart = digits.slice(0, digits.length - exponent);
  const fraction = exponent > 0 ? digits.slice(digits.length - exponent) : '';
  const showFraction = fraction !== '' && (options.decimals === 'always' || /[1-9]/.test(fraction));
  return `${negative ? '-' : ''}${groupDigits(intPart)}${showFraction ? `.${fraction}` : ''}`;
}

/** `AED 5,816`, `AED 5,478.50`, `-AED 500`, `KWD 1,234.567`. */
export function formatMoney(minor: MinorUnits, currency: string, options: MoneyFormatOptions = {}): string {
  const amount = formatAmount(minor, currency, options);
  return amount.startsWith('-') ? `-${currency} ${amount.slice(1)}` : `${currency} ${amount}`;
}

/**
 * Parses a displayed amount back to minor units (used to verify numbers in AI-drafted text).
 * Accepts an optional currency code that must match. Returns null when the text is not an amount.
 */
export function parseMoneyToMinor(text: string, currency: string): number | null {
  const exponent = currencyExponent(currency);
  const match = /^(-)?\s*(?:([A-Z]{3})\s*)?(-)?(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) return null;
  const [, signBefore, code, signAfter, intPart = '', fraction = ''] = match;
  if (signBefore && signAfter) return null;
  if (code !== undefined && code !== currency) return null;
  if (fraction.length > exponent) return null;
  const digits = intPart.replace(/,/g, '') + fraction.padEnd(exponent, '0');
  const value = Number(digits);
  if (!Number.isSafeInteger(value)) return null;
  return (signBefore || signAfter) && value !== 0 ? -value : value;
}
