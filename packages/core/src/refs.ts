// Reference numbers with check digits (03-freight-domain): containers (ISO 6346) and air waybills.

const LETTER_VALUES: Record<string, number> = (() => {
  const values: Record<string, number> = {};
  let v = 10;
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (v % 11 === 0) v++;
    values[letter] = v++;
  }
  return values;
})();

/** ISO 6346 check digit of the first 10 characters (owner code, category, serial). */
export function containerCheckDigit(first10: string): number {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = first10[i]!;
    sum += (/\d/.test(c) ? Number(c) : LETTER_VALUES[c]!) * 2 ** i;
  }
  return (sum % 11) % 10;
}

/** A well-formed container number with a valid check digit ("MSCU6612083"; spaces and dashes ignored). */
export function isValidContainerNumber(value: string): boolean {
  const v = value.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z]{3}[UJZ]\d{7}$/.test(v) && Number(v[10]) === containerCheckDigit(v.slice(0, 10));
}

/** A well-formed air waybill: 3-digit airline prefix, 7-digit serial, check digit = serial mod 7. */
export function isValidAwbNumber(value: string): boolean {
  const v = value.replace(/[\s-]/g, '');
  return /^\d{11}$/.test(v) && Number(v[10]) === Number(v.slice(3, 10)) % 7;
}
