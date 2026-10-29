import { currencyExponent } from '@marsa/core/format';

/**
 * A typed number, or null when it is not one. Spaces and thousands commas are allowed ("50,000",
 * "1,250.5"); a single comma with one or two digits after it is a decimal comma ("1,5").
 */
export function numberOf(raw: string | undefined): number | null {
  let text = (raw ?? '').trim().replace(/[\s\u00a0]/g, '');
  if (text === '') return null;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replace(/,/g, '');
  else if (/^-?\d+,\d{1,2}$/.test(text)) text = text.replace(',', '.');
  if (!/^-?\d*\.?\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** Numbers from the form; `money` fields are typed in the tenant currency and stored in its minor units. */
export function readNumbers(
  values: Record<string, string>,
  fields: Record<string, 'number' | 'money'>,
  currency: string,
): { numbers: Record<string, number>; errors: Record<string, string> } {
  const numbers: Record<string, number> = {};
  const errors: Record<string, string> = {};
  const unit = 10 ** currencyExponent(currency);
  for (const [key, kind] of Object.entries(fields)) {
    const n = numberOf(values[key]);
    if (n === null) errors[key] = 'Enter a number';
    else numbers[key] = kind === 'money' ? Math.round(n * unit) : n;
  }
  return { numbers, errors };
}
