import { formatMoney, formatNumber } from './format';

// The words of the crew's steps (FEATURES-WOW §0.1): "Found: 3 pallets · 120×80×100 cm · 420 kg · ready
// Thu". Built by code from validated data, the same functions for the pipelines and the demo seed, so a
// label can never say something the data does not.

const plural = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;
const join = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(' · ');

/** "Reading email from Hassan Al Majid". */
export function readingLabel(channel: 'email' | 'whatsapp', from: string | null): string {
  const what = channel === 'whatsapp' ? 'WhatsApp message' : 'email';
  return from ? `Reading ${what} from ${from}` : `Reading the ${what}`;
}

/** "3 pallets", "1 carton", "2 × 40HC". */
export function packagesText(pieces: number | null, packageType: string | null): string | null {
  if (pieces === null) return null;
  const type = (packageType ?? 'piece').toLowerCase().replace(/s$/, '');
  return plural(pieces, type);
}

/** "Found: 3 pallets · 120×80×100 cm · 420 kg · ready Thu". Missing facts are left out, never guessed. */
export function foundCargoLabel(input: {
  pieces: number | null;
  packageType: string | null;
  dimensions: Array<{ l: number; w: number; h: number; unit: string | null }>;
  containers?: Array<{ count: number; type: string }>;
  grossKg: number | null;
  readyDay: string | null;
}): string {
  const dims =
    input.dimensions.length === 1
      ? `${formatNumber(input.dimensions[0]!.l)}×${formatNumber(input.dimensions[0]!.w)}×${formatNumber(input.dimensions[0]!.h)} ${input.dimensions[0]!.unit ?? 'cm'}`
      : input.dimensions.length > 1
        ? `${input.dimensions.length} sizes`
        : null;
  const containers = input.containers?.length
    ? input.containers.map((c) => `${formatNumber(c.count)} × ${c.type}`).join(' + ')
    : null;
  return `Found: ${
    join([
      containers,
      packagesText(input.pieces, input.packageType),
      dims,
      input.grossKg !== null ? `${formatNumber(input.grossKg)} kg` : null,
      input.readyDay ? `ready ${input.readyDay}` : null,
    ]) || 'the request'
  }`;
}

/** "Chargeable weight 480 kg (3 × 120×80×100 ÷ 6,000)". */
export function chargeableLabel(chargeableKg: number | null, formula: string): string {
  // The formula may already state its result ("… = 480 kg chargeable"): the label says it once.
  const working = formula.split(' = ')[0]!;
  return chargeableKg === null
    ? `Priced by ${working}`
    : `Chargeable weight ${formatNumber(chargeableKg)} kg (${working})`;
}

/** "Air rate sheet Oct v3 · DXB → FRA · 2 options". */
export function ratesLabel(input: {
  sheet: string | null;
  from: string;
  to: string;
  options: number;
}): string {
  return join([input.sheet ?? 'Rate sheet', `${input.from} → ${input.to}`, plural(input.options, 'option')]);
}

/** "4 checks passed · margin above floor", or how many need a person. */
export function checksLabel(checks: Array<{ result: 'pass' | 'warn' | 'fail'; kind?: string }>): string {
  const passed = checks.filter((c) => c.result === 'pass').length;
  const margin = checks.find((c) => c.kind === 'margin_floor');
  const marginText = margin ? (margin.result === 'pass' ? 'margin above floor' : 'margin below floor') : null;
  if (passed === checks.length) return join([`${plural(passed, 'check')} passed`, marginText]);
  return join([`${formatNumber(passed)} of ${plural(checks.length, 'check')} passed`, marginText]);
}

/** "Quote ready · AED 5,816". */
export function quoteReadyLabel(totalMinor: number, currency: string): string {
  return `Quote ready · ${formatMoney(totalMinor, currency)}`;
}

/** "Matching against packing list and commercial invoice". */
export function matchingLabel(others: string[]): string {
  if (others.length === 0) return 'Reading the fields';
  const list = others.length === 1 ? others[0]! : `${others.slice(0, -1).join(', ')} and ${others.at(-1)}`;
  return `Matching against ${list}`;
}

/** "11 of 12 fields match" (or "All 12 fields match"). */
export function fieldsMatchLabel(matching: number, total: number): string {
  return matching === total
    ? `All ${plural(total, 'field')} match`
    : `${formatNumber(matching)} of ${plural(total, 'field')} match`;
}

/** "Gross weight: B/L 18,400 kg vs packing list 18,040 kg". */
export function mismatchLabel(
  field: string,
  a: { doc: string; value: string },
  b: { doc: string; value: string },
): string {
  return `${field}: ${a.doc} ${a.value} vs ${b.doc} ${b.value}`;
}

/** "Lines 3,170.00 + VAT 5% 158.50 = 3,328.50". */
export function invoiceSumLabel(
  subtotalMinor: number,
  vatMinor: number,
  totalMinor: number,
  currency: string,
): string {
  const amount = (m: number) => formatMoney(m, currency, { decimals: 'always' }).replace(`${currency} `, '');
  return `Lines ${amount(subtotalMinor)} + VAT ${amount(vatMinor)} = ${amount(totalMinor)}`;
}

/** "Printed total 5,478.50 · AED 2,150 too high". */
export function invoiceGapLabel(printedMinor: number, gapMinor: number, currency: string): string {
  const printed = formatMoney(printedMinor, currency, { decimals: 'always' }).replace(`${currency} `, '');
  return gapMinor === 0
    ? `Printed total ${printed} · matches its lines`
    : `Printed total ${printed} · ${formatMoney(Math.abs(gapMinor), currency)} too ${gapMinor > 0 ? 'high' : 'low'}`;
}

/** "Linked to KCS-10318 · Al Noor Trading". */
export function linkedLabel(ref: string, customer: string | null): string {
  return join([`Linked to ${ref}`, customer]);
}

/** "Checking the 7 documents customs needs". */
export function requirementsLabel(count: number, stageWord: string): string {
  return `Checking the ${plural(count, 'document')} ${stageWord} needs`;
}

/** "Arrival notice from MSC · 1 attachment" (the coordinator's task title). */
export function newMessageTitle(
  channel: 'email' | 'whatsapp',
  from: string | null,
  subject: string | null,
  attachments: number,
): string {
  const what = channel === 'whatsapp' ? 'WhatsApp' : (subject?.trim().slice(0, 60) ?? 'Email');
  return join([
    from ? `${what} from ${from}` : what,
    attachments > 0 ? plural(attachments, 'attachment') : null,
  ]);
}

/** "New email from MSC · Arrival notice". */
export function newMessageLabel(
  channel: 'email' | 'whatsapp',
  from: string | null,
  subject: string | null,
): string {
  const what = channel === 'whatsapp' ? 'WhatsApp message' : 'email';
  return join([from ? `New ${what} from ${from}` : `New ${what}`, subject?.trim().slice(0, 60)]);
}

/** "Found KCS-10318, MSCU6612083" (references read in the email, first three). */
export function referencesLabel(values: string[]): string {
  const shown = values.slice(0, 3).join(', ');
  return values.length > 3 ? `Found ${shown} and ${formatNumber(values.length - 3)} more` : `Found ${shown}`;
}

/** "Read as a booking update" (or "Not sure what it is", a person looks). */
export function classifiedLabel(classification: string, sure: boolean): string {
  return sure ? `Read as ${classification}` : 'Not sure what it is · a person will look';
}
