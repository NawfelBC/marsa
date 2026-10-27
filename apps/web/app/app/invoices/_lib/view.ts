import { formatAmount, formatMoney } from '@marsa/core/format';
import { flagCategory, type FlagCategory } from '@marsa/core/invoices';

// What the Invoices screens say about an invoice (02 §2.8), from its check rows only: the one-line
// issue in "Needs review", the four check tiles, the lines against the quote, the totals and the
// unbilled-cost hint. Amounts come from the checks' details, computed by code.

export interface CheckRow {
  kind: string;
  result: string;
  message: string;
  details: Record<string, unknown>;
}

export interface InvoiceLine {
  description: string;
  qty: number | null;
  /** As printed beside the quantity ("h"); absent on most lines. */
  unit?: string | null;
  unitPriceMinor: number | null;
  amountMinor: number;
  chargeCode: string | null;
}

export type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'muted';

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The headline of a flagged invoice in "Needs review", with its tone and the kind of icon. */
export function issueOf(
  failed: CheckRow[],
  base: string,
): { text: string; tone: Tone; category: FlagCategory | null } {
  const category = flagCategory(failed);
  const first = failed.find((c) => c.result === 'fail');
  if (!first || !category) return { text: 'Needs a look', tone: 'warn', category: null };
  const check = failed.find((c) => c.result === 'fail' && categoryOfKind(c.kind) === category) ?? first;
  const d = check.details;
  switch (category) {
    case 'totals': {
      const twice = str(d.duplicateLine);
      return { text: twice ? `${twice} charged twice` : "Total doesn't match lines", tone: 'warn', category };
    }
    case 'vat':
      return check.kind === 'invoice_trn'
        ? {
            text: str(d.trn) ? 'Tax number not valid' : 'Tax number missing',
            tone: 'crit',
            category,
          }
        : { text: "VAT doesn't match the charges", tone: 'crit', category };
    case 'duplicate':
      return {
        text: str(d.duplicateOf) ? `Possible duplicate of ${str(d.duplicateOf)}` : 'Possible duplicate',
        tone: 'warn',
        category,
      };
    case 'above_quote': {
      // A cost billed again on the shipment (B152) is not an amount above the quote: the check says what.
      if (d.alreadyBilled === true) return { text: check.message, tone: 'warn', category };
      const over = num(d.amountAtStakeMinor);
      return {
        text: over !== null ? `${formatMoney(over, base)} above the quoted cost` : check.message,
        tone: 'warn',
        category,
      };
    }
  }
}

function categoryOfKind(kind: string): FlagCategory | null {
  return flagCategory([{ kind, result: 'fail' }]);
}

export interface Tile {
  label: string;
  value: string;
  tone: 'ok' | 'warn' | 'muted';
}

const find = (checks: CheckRow[], kind: string) => checks.find((c) => c.kind === kind);

/** The four check tiles: Total vs lines, VAT, Supplier tax number, Duplicate. */
/** Amounts at stake and VAT at risk are stored in the base currency (D14), so they show in it. */
export function checkTiles(checks: CheckRow[], base: string, vatRatePercent: number): Tile[] {
  const currency = base;
  const arithmetic = find(checks, 'invoice_arithmetic');
  const vat = find(checks, 'invoice_vat');
  const trn = find(checks, 'invoice_trn');
  const duplicate = find(checks, 'invoice_duplicate');
  const tile = (
    label: string,
    check: CheckRow | undefined,
    pass: string,
    fail: (c: CheckRow) => string,
  ): Tile =>
    !check
      ? { label, value: 'Not checked', tone: 'muted' }
      : check.result === 'pass'
        ? { label, value: pass, tone: 'ok' }
        : { label, value: fail(check), tone: check.result === 'fail' ? 'warn' : 'muted' };
  return [
    tile('Total vs lines', arithmetic, 'Matches', (c) => {
      const twice = str(c.details.duplicateLine);
      const at = num(c.details.amountAtStakeMinor);
      if (c.result !== 'fail') return str(c.details.repeatedLine) ? 'Line repeated' : 'No total printed';
      if (twice && at !== null) return `${formatMoney(at, currency)} charged twice`;
      const gap = at ?? num(c.details.differenceMinor);
      return gap !== null ? `${formatMoney(Math.abs(gap), currency)} gap` : 'Lines do not add up';
    }),
    tile(
      `VAT ${vatRatePercent}%`,
      vat,
      vat?.message.startsWith('No UAE VAT') ? 'None (foreign supplier)' : 'Correct',
      (c) => {
        const risk = num(c.details.vatAtRiskMinor);
        return c.result === 'fail' && risk !== null
          ? `${formatMoney(risk, currency)} at risk`
          : 'Check the VAT';
      },
    ),
    tile(
      'Supplier tax number',
      trn,
      trn?.message.startsWith('Not needed') ? 'Not needed (foreign)' : 'Present, valid format',
      (c) => (c.result === 'fail' ? (str(c.details.trn) ? 'Not 15 digits' : 'Missing') : 'Check the TRN'),
    ),
    tile('Duplicate', duplicate, 'None found', (c) =>
      str(c.details.duplicateOf) ? `Same as ${str(c.details.duplicateOf)}` : 'Possible duplicate',
    ),
  ];
}

export interface LineRow {
  description: string;
  qty: string;
  rate: string;
  amount: string;
  /** Against the quote; null when the invoice was not compared with a quote. */
  verdict: { text: string; tone: Tone } | null;
}

/** Invoice lines with the verdict of the expected-cost check (as quoted, above, not in quote). */
export function lineRows(
  lines: InvoiceLine[],
  checks: CheckRow[],
  currency: string,
  base: string,
): LineRow[] {
  const expected = find(checks, 'invoice_vs_expected_cost');
  const verdicts = Array.isArray(expected?.details.lines)
    ? (expected.details.lines as Array<{ index: number; verdict: string; differenceMinor: number | null }>)
    : [];
  const unbilled = new Set(
    Array.isArray(expected?.details.unbilled)
      ? (expected.details.unbilled as Array<{ index: number }>).map((u) => u.index)
      : [],
  );
  const amount = (minor: number | null) =>
    minor === null ? '' : formatAmount(minor, currency, { decimals: 'always' });
  return lines.map((l, index) => {
    const v = verdicts.find((x) => x.index === index);
    let verdict: LineRow['verdict'] = null;
    if (v?.verdict === 'as_quoted') verdict = { text: 'As quoted', tone: 'ok' };
    else if (v?.verdict === 'above_quote')
      verdict = { text: `${formatMoney(v.differenceMinor ?? 0, base)} above quote`, tone: 'warn' };
    else if (v?.verdict === 'below_quote') verdict = { text: 'Below quote', tone: 'muted' };
    else if (v?.verdict === 'already_billed') verdict = { text: 'Already billed', tone: 'warn' };
    else if (v?.verdict === 'not_in_quote')
      verdict = unbilled.has(index)
        ? { text: 'Not in quote · bill to customer?', tone: 'info' }
        : { text: 'Not in quote', tone: 'muted' };
    return {
      description: l.description,
      qty: l.qty === null ? '' : l.unit ? `${l.qty} ${l.unit}` : String(l.qty),
      rate: amount(l.unitPriceMinor),
      amount: amount(l.amountMinor),
      verdict,
    };
  });
}

export interface Totals {
  subtotal: string;
  vat: string;
  correct: string;
  printed: string | null;
  /** "AED 2,150 too high" when the printed total is not the correct one. */
  gap: string | null;
}

export function totalsOf(
  lines: InvoiceLine[],
  checks: CheckRow[],
  currency: string,
  vatMinor: number | null,
  totalMinor: number | null,
): Totals {
  const arithmetic = find(checks, 'invoice_arithmetic');
  const fmt = (minor: number) => formatAmount(minor, currency, { decimals: 'always' });
  const subtotal = num(arithmetic?.details.linesMinor) ?? lines.reduce((s, l) => s + l.amountMinor, 0);
  const vat = num(arithmetic?.details.vatMinor) ?? vatMinor ?? 0;
  const correct = num(arithmetic?.details.correctTotalMinor) ?? subtotal + vat;
  const difference = totalMinor === null ? 0 : totalMinor - correct;
  return {
    subtotal: fmt(subtotal),
    vat: fmt(vat),
    correct: fmt(correct),
    printed: totalMinor === null ? null : fmt(totalMinor),
    gap:
      arithmetic?.result === 'fail' && difference !== 0
        ? `${formatMoney(Math.abs(difference), currency)} too ${difference > 0 ? 'high' : 'low'}`
        : null,
  };
}

/** The corrected total "Post corrected total" posts: only when code computed one that differs. */
export function correctedTotal(checks: CheckRow[], totalMinor: number | null): number | null {
  const arithmetic = find(checks, 'invoice_arithmetic');
  const correct = num(arithmetic?.details.correctTotalMinor);
  if (arithmetic?.result !== 'fail' || correct === null || correct === totalMinor) return null;
  return correct;
}

export interface UnbilledHint {
  title: string;
  /** "AED 600 of waiting time at port is a real cost on this shipment." */
  fact: string;
  customerName: string | null;
}

/** A rebillable cost on the invoice that is not in the quote (D31: view-only below the Full package). */
export function unbilledHint(
  lines: InvoiceLine[],
  checks: CheckRow[],
  currency: string,
  customerName: string | null,
): UnbilledHint | null {
  const expected = find(checks, 'invoice_vs_expected_cost');
  const first = Array.isArray(expected?.details.unbilled)
    ? (expected.details.unbilled as Array<{ index: number; amountMinor: number }>)[0]
    : undefined;
  const line = first ? lines[first.index] : undefined;
  if (!first || !line) return null;
  const what = line.description.charAt(0).toLowerCase() + line.description.slice(1);
  return {
    title: `${line.description} wasn't billed to the customer`,
    fact: `${formatMoney(first.amountMinor, currency)} of ${what} is a real cost on this shipment.`,
    customerName,
  };
}
