import type { SupplierInvoiceStatus } from '@marsa/core/enums';
import { formatAmount, formatMoney } from '@marsa/core/format';
import { flagCategory, type FlagCategory } from '@marsa/core/invoices';
import type { metrics } from '@marsa/db';
import { clockTime, shortDate, weekdayName } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';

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

// `accent`: waiting for someone's decision; the kit's STATUS_COLOUR draws it orange (DECISIONS UI11).
export type Tone = 'ok' | 'warn' | 'crit' | 'accent' | 'info' | 'muted';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

const find = (checks: CheckRow[], kind: string) => checks.find((c) => c.kind === kind);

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
        ? { text: 'Not in quote · bill to customer?', tone: 'accent' }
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
  /** The phone's one line: "Bill the AED 600 waiting time at port?". */
  question: string;
  /** "AED 600 of waiting time at port is a real cost on this shipment." */
  fact: string;
  /** The customer page's heading: "AED 600 of waiting time at port was never billed". */
  unbilled: string;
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
    question: `Bill the ${formatMoney(first.amountMinor, currency)} ${what}?`,
    fact: `${formatMoney(first.amountMinor, currency)} of ${what} is a real cost on this shipment.`,
    unbilled: `${formatMoney(first.amountMinor, currency)} of ${what} was never billed`,
    customerName,
  };
}

/** What the list says about an invoice in each state (beside the issue of a flagged one). */
export const STATUS_LINE: Record<SupplierInvoiceStatus, { text: string; tone: Tone }> = {
  received: { text: 'Being checked', tone: 'muted' },
  checking: { text: 'Being checked', tone: 'muted' },
  flagged: { text: 'Needs review', tone: 'warn' },
  ready_to_post: { text: 'Passed every check', tone: 'ok' },
  pending_approval: { text: 'In the batch to post', tone: 'info' },
  posted: { text: 'Posted', tone: 'ok' },
  rejected: { text: 'Not for payment', tone: 'muted' },
  duplicate: { text: 'Closed as a duplicate', tone: 'muted' },
};

/** The status badge on an invoice's page. */
export const STATUS_BADGE: Record<SupplierInvoiceStatus, { text: string; tone: Tone }> = {
  ...STATUS_LINE,
  ready_to_post: { text: 'Ready to post', tone: 'ok' },
  pending_approval: { text: 'Waiting for approval', tone: 'accent' },
};

/** The line under a flagged invoice's issue: what is at stake, or when it was sent back. */
export function issueNote(
  failed: CheckRow[],
  currency: string,
  base: string,
  declined: { note: string | null; at: string } | null,
): string | null {
  if (declined) return `${declined.note ?? 'Sent back'} · ${declined.at}`;
  const category = flagCategory(failed);
  const check = failed.find((c) => c.result === 'fail' && categoryOfKind(c.kind) === category);
  if (!check) return null;
  const d = check.details;
  switch (category) {
    case 'totals': {
      const difference = num(d.differenceMinor);
      if (difference !== null && difference !== 0)
        return `${formatMoney(Math.abs(difference), currency)} too ${difference > 0 ? 'high' : 'low'}`;
      const at = num(d.amountAtStakeMinor);
      return at !== null ? `${formatMoney(at, base)} at stake` : null;
    }
    case 'vat':
      if (check.kind === 'invoice_trn')
        return str(d.trn) ? 'Not 15 digits' : "VAT can't be reclaimed without it";
      return num(d.vatAtRiskMinor) !== null
        ? `${formatMoney(num(d.vatAtRiskMinor)!, base)} VAT at risk`
        : null;
    default:
      return null;
  }
}

/** The page's heading for a flagged invoice: "Total is AED 2,150 above its lines". */
export function headlineOf(failed: CheckRow[], currency: string, base: string): string {
  const arithmetic = failed.find((c) => c.kind === 'invoice_arithmetic' && c.result === 'fail');
  const difference = num(arithmetic?.details.differenceMinor);
  if (flagCategory(failed) === 'totals' && difference !== null && difference !== 0)
    return `Total is ${formatMoney(Math.abs(difference), currency)} ${difference > 0 ? 'above' : 'below'} its lines`;
  return issueOf(failed, base).text;
}

/** The earlier invoice a flagged one may duplicate, so its number opens it; null when not flagged as one. */
export function duplicateRef(checks: CheckRow[]): { label: string; href: string } | null {
  const c = find(checks, 'invoice_duplicate');
  if (!c || c.result === 'pass') return null;
  const label = str(c.details.duplicateOf);
  // Only a row id opens a page; demo data seeded before the id was written there holds the number.
  const id = str(c.details.duplicateOfId);
  return label && id && UUID.test(id) ? { label, href: `/app/invoices/${id}` } : null;
}

/** "Waiting for carrier" once the posting was declined and the supplier asked. */
export function waitingFor(kind: string | null): string {
  return kind === 'carrier' ? 'Waiting for carrier' : 'Waiting for supplier';
}

/** A phone row's "received 09:17" today, "received 22 Oct" before. */
export function receivedShort(at: Date, now: Date, timeZone: string): string {
  return localDateString(at, timeZone) === localDateString(now, timeZone)
    ? `received ${clockTime(at, timeZone)}`
    : `received ${shortDate(at, timeZone)}`;
}

/** "Today 09:17", "Yesterday 16:40", then "Thu 22 Oct". */
export function receivedText(at: Date, now: Date, timeZone: string): string {
  const day = localDateString(at, timeZone);
  if (day === localDateString(now, timeZone)) return `Today ${clockTime(at, timeZone)}`;
  if (day === localDateString(new Date(now.getTime() - 86_400_000), timeZone))
    return `Yesterday ${clockTime(at, timeZone)}`;
  return `${weekdayName(at, timeZone).slice(0, 3)} ${shortDate(at, timeZone)}`;
}

const CATEGORY_WORDS: Array<[keyof metrics.InvoiceStats['flaggedByCategory'], string, string]> = [
  ['totals', 'total', 'totals'],
  ['vat', 'VAT', 'VAT'],
  ['duplicate', 'duplicate', 'duplicates'],
  ['above_quote', 'above quote', 'above quote'],
];

/** "9 totals · 6 VAT · 5 duplicates · 3 above quote" (categories with none are left out). */
export function breakdown(by: metrics.InvoiceStats['flaggedByCategory']): string {
  return CATEGORY_WORDS.filter(([k]) => by[k] > 0)
    .map(([k, one, many]) => `${by[k]} ${by[k] === 1 ? one : many}`)
    .join(' · ');
}

export interface CheckLineView {
  status: 'pass' | 'warn' | 'fail';
  /** The finding in a few words, set in bold before the detail ("Total doesn't add up."). */
  lead: string | null;
  text: string;
}

/** The checks, as the page lists them: what failed first, then what passed (design/screens/InvoiceDetail). */
export function checkLines(checks: CheckRow[], vatRatePercent: number): CheckLineView[] {
  const line = (
    kind: string,
    pass: (c: CheckRow) => string,
    lead: (c: CheckRow) => string,
  ): CheckLineView | null => {
    const c = find(checks, kind);
    if (!c) return null;
    if (c.result === 'pass') return { status: 'pass', lead: null, text: pass(c) };
    return {
      status: c.result === 'fail' ? 'fail' : 'warn',
      lead: c.result === 'fail' ? lead(c) : null,
      text: c.message,
    };
  };
  const lines = [
    line(
      'invoice_arithmetic',
      () => 'Lines and VAT add up to the total',
      (c) => (str(c.details.duplicateLine) ? 'A line is charged twice.' : "Total doesn't add up."),
    ),
    line(
      'invoice_vat',
      (c) =>
        c.message.startsWith('No UAE VAT')
          ? 'No UAE VAT (foreign supplier)'
          : `VAT at ${vatRatePercent}% is correct`,
      () => "VAT doesn't match.",
    ),
    line(
      'invoice_trn',
      (c) =>
        c.message.startsWith('Not needed')
          ? 'Supplier tax number not needed (foreign supplier)'
          : 'Supplier tax number present, valid format',
      (c) => (str(c.details.trn) ? 'Tax number not valid.' : 'Tax number missing.'),
    ),
    line(
      'invoice_duplicate',
      () => 'No duplicate found',
      () => 'Possible duplicate.',
    ),
    line(
      'invoice_vs_expected_cost',
      () => 'Every line matches the quote',
      (c) => (c.details.alreadyBilled === true ? 'Billed before.' : 'Above the quoted cost.'),
    ),
  ].filter((l): l is CheckLineView => l !== null);
  const rank = { fail: 0, warn: 1, pass: 2 } as const;
  return lines.sort((a, b) => rank[a.status] - rank[b.status]);
}

export interface NumberSource {
  /** "Invoice PDF · page 1", or "As read from the invoice" when the reading kept no quotes. */
  label: string;
  lines: Array<{ text: string; marked: boolean }>;
}

const quoteOf = (field: unknown): { quote: string; page: number | null } | null => {
  const source = (field as { source?: { quote?: unknown; page?: unknown } } | null)?.source;
  return typeof source?.quote === 'string' && source.quote.trim() !== ''
    ? { quote: source.quote.trim(), page: typeof source.page === 'number' ? source.page : null }
    : null;
};

/**
 * Where the numbers come from: the text the reading quoted for each line, the VAT and the total (06 §8.2),
 * the total marked when it is what failed. Without quotes (an invoice read before quotes were kept), the
 * lines as read, labelled as such.
 */
export function numberSource(
  extracted: Record<string, unknown> | null,
  invoice: { lines: InvoiceLine[]; currency: string; vatMinor: number | null; totalMinor: number | null },
  totalFailed: boolean,
): NumberSource | null {
  const fields = Array.isArray(extracted?.lines) ? (extracted.lines as Array<Record<string, unknown>>) : [];
  const quoted = [
    ...fields.map((l) => ({ q: quoteOf(l.amount) ?? quoteOf(l.description), total: false })),
    { q: quoteOf(extracted?.vatTotal), total: false },
    { q: quoteOf(extracted?.total), total: true },
  ].filter((x): x is { q: { quote: string; page: number | null }; total: boolean } => x.q !== null);
  const seen = new Set<string>();
  const unique = quoted.filter((x) => !seen.has(x.q.quote) && seen.add(x.q.quote));
  if (unique.length > 0) {
    const page = unique.find((x) => x.q.page !== null)?.q.page ?? null;
    return {
      label: page === null ? 'Invoice PDF' : `Invoice PDF · page ${page}`,
      lines: unique.map((x) => ({ text: x.q.quote, marked: x.total && totalFailed })),
    };
  }
  const { lines, currency } = invoice;
  if (lines.length === 0) return null;
  const amount = (minor: number) => formatAmount(minor, currency, { decimals: 'always' });
  return {
    label: 'As read from the invoice',
    lines: [
      ...lines.map((l) => ({
        text: [
          l.description,
          l.qty !== null && l.unitPriceMinor !== null
            ? `${l.qty}${l.unit ? ` ${l.unit}` : ''} × ${amount(l.unitPriceMinor)} =`
            : null,
          amount(l.amountMinor),
        ]
          .filter(Boolean)
          .join(' '),
        marked: false,
      })),
      ...(invoice.vatMinor !== null ? [{ text: `VAT ${amount(invoice.vatMinor)}`, marked: false }] : []),
      ...(invoice.totalMinor !== null
        ? [{ text: `Total ${currency} ${amount(invoice.totalMinor)}`, marked: totalFailed }]
        : []),
    ],
  };
}
