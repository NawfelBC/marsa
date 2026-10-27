import { toBase } from './invoices';
import { markupPercent } from './freight/quote';
import type { ExpectedCostLine, Tolerances } from './invoices';

// The Cost Controller's rules (02 §3.10), all code: what a shipment cost against what was billed, by
// charge code and in the tenant's base currency (credit notes netted). An extra cost of a rebillable
// kind with nothing billed for it is an unbilled item; a cost above the quoted cost line is above
// quote; a markup under the floor (D2: margin ÷ cost) is flagged. The AI only maps free-text lines to
// charge codes, upstream.

/** The extra costs a forwarder bills on when they happen (02 §3.10 step 3), as AE charge codes. */
export const WATCHED_CODES = ['STORAGE', 'DO', 'INSPECTION', 'WAITING', 'TRANSPORT_LOCAL'] as const;

/** Surcharges priced into the freight line by the pricing engine (BAF, CAF, fuel, security). */
const FREIGHT_LINE_CODES = new Set(['FRT', 'FSC', 'SSC', 'BAF', 'CAF', 'PSS', 'LSS', 'EBS']);

/**
 * A quote line's code as a charge code (02 §3.10 step 3): the engine's freight and surcharge lines are
 * FREIGHT; local charges already carry the tenant's charge codes.
 */
export function quoteLineCode(code: string, chargeCodes: string[]): string | null {
  const upper = code.toUpperCase();
  if (FREIGHT_LINE_CODES.has(upper)) return 'FREIGHT';
  return chargeCodes.includes(upper) ? upper : null;
}

/**
 * The cost a quote option expected, one line per charge (02 §3.4, B158). An option with cost lines (seeded
 * or imported) gives them as they are. An option the engine priced gives its own lines: freight and its
 * surcharges summed as FREIGHT, local charges by their code, anything else (a partner's price) by its
 * label, all in the option's currency.
 */
export function expectedCostOf(
  option: Record<string, unknown> | null,
  chargeCodes: string[],
  baseCurrency: string,
): ExpectedCostLine[] {
  const costLines = Array.isArray(option?.costLines)
    ? (option.costLines as Array<Record<string, unknown>>)
    : [];
  const fromCostLines = costLines
    .filter((l) => typeof l.amountMinor === 'number')
    .map((l) => ({
      chargeCode: typeof l.chargeCode === 'string' ? l.chargeCode : null,
      description: String(l.description ?? ''),
      amountMinor: l.amountMinor as number,
      currency: typeof l.currency === 'string' ? l.currency : baseCurrency,
    }));
  if (fromCostLines.length > 0) return fromCostLines;
  const engine = Array.isArray(option?.lines) ? (option.lines as Array<Record<string, unknown>>) : [];
  const currency = typeof option?.currency === 'string' ? option.currency : baseCurrency;
  const byCode = new Map<string, ExpectedCostLine>();
  const out: ExpectedCostLine[] = [];
  for (const l of engine) {
    if (typeof l.costMinor !== 'number') continue;
    const code = typeof l.code === 'string' ? quoteLineCode(l.code, chargeCodes) : null;
    const seen = code ? byCode.get(code) : undefined;
    if (seen) {
      seen.amountMinor += l.costMinor;
      continue;
    }
    const line = { chargeCode: code, description: String(l.label ?? ''), amountMinor: l.costMinor, currency };
    if (code) byCode.set(code, line);
    out.push(line);
  }
  return out;
}

/** Government fees paid for the customer are billed at cost: no margin expected (02 §3.10 edge case). */
export const DISBURSEMENT_CODES = ['CUSTOMS_DECL_FEE'] as const;

export interface CostItem {
  chargeCode: string | null;
  description: string;
  amountMinor: number;
  currency: string;
  /** A credit note's line: money back, netted against the cost. */
  credit: boolean;
  /** Where it came from (the supplier invoice), for the approval's evidence. */
  ref: string;
}

export interface BilledItem {
  chargeCode: string | null;
  description: string;
  amountMinor: number;
  currency: string;
}

export interface QuotedLine {
  chargeCode: string;
  costMinor: number;
  currency: string;
}

export interface UnbilledItem {
  chargeCode: string;
  description: string;
  /** In the base currency. */
  amountMinor: number;
  refs: string[];
}

export interface AboveQuote {
  chargeCode: string;
  quotedMinor: number;
  actualMinor: number;
  differenceMinor: number;
}

export interface MoneyReview {
  currency: string;
  costTotalMinor: number;
  billedTotalMinor: number;
  marginMinor: number;
  /** Margin ÷ cost (D2), one decimal; null without cost. */
  markupPercent: number | null;
  /** Margin ÷ billed (D2), one decimal; null without billing. */
  grossMarginPercent: number | null;
  unbilled: UnbilledItem[];
  aboveQuote: AboveQuote[];
  belowFloor: boolean;
}

const pct = (part: number, whole: number) => (whole === 0 ? null : Math.round((part / whole) * 1000) / 10);

/**
 * One shipment's money (02 §3.10 steps 1–3). `includedCodes` are the codes the accepted quote priced
 * in (an all-in price bills them inside the freight line, so they are never "unbilled").
 */
export function reviewShipmentMoney(input: {
  costs: CostItem[];
  billed: BilledItem[];
  quoted: QuotedLine[] | null;
  includedCodes: string[];
  floorPercent: number;
  fx: Tolerances['fx'];
  unbilledMinimumMinor: number;
  expectedCostThreshold: Tolerances['expectedCostThreshold'];
}): MoneyReview {
  const base = input.fx.base;
  const signed = (c: CostItem) => (c.credit ? -1 : 1) * toBase(Math.abs(c.amountMinor), c.currency, input.fx);
  const costByCode = new Map<string, { amount: number; description: string; refs: string[] }>();
  for (const c of input.costs) {
    const code = c.chargeCode ?? 'OTHER';
    const entry = costByCode.get(code) ?? { amount: 0, description: c.description, refs: [] };
    entry.amount += signed(c);
    if (!c.credit && !entry.refs.includes(c.ref)) entry.refs.push(c.ref);
    costByCode.set(code, entry);
  }
  const costTotalMinor = [...costByCode.values()].reduce((n, e) => n + e.amount, 0);
  const billedTotalMinor = input.billed.reduce((n, b) => n + toBase(b.amountMinor, b.currency, input.fx), 0);
  const billedCodes = new Set(input.billed.map((b) => b.chargeCode).filter((c): c is string => c !== null));
  const covered = new Set([...billedCodes, ...input.includedCodes]);

  const unbilled: UnbilledItem[] = [];
  for (const code of WATCHED_CODES) {
    const entry = costByCode.get(code);
    if (!entry || covered.has(code) || entry.amount < input.unbilledMinimumMinor) continue;
    unbilled.push({
      chargeCode: code,
      description: entry.description,
      amountMinor: entry.amount,
      refs: entry.refs,
    });
  }

  const aboveQuote: AboveQuote[] = [];
  for (const q of input.quoted ?? []) {
    const entry = costByCode.get(q.chargeCode);
    if (!entry) continue;
    const quotedMinor = toBase(q.costMinor, q.currency, input.fx);
    const difference = entry.amount - quotedMinor;
    const allowed = Math.max(
      input.expectedCostThreshold.amountMinor,
      Math.round((quotedMinor * input.expectedCostThreshold.percent) / 100),
    );
    if (difference > allowed)
      aboveQuote.push({
        chargeCode: q.chargeCode,
        quotedMinor,
        actualMinor: entry.amount,
        differenceMinor: difference,
      });
  }

  const marginMinor = billedTotalMinor - costTotalMinor;
  // Disbursements are billed at cost: the margin floor is measured on the rest (02 §3.10 edge case).
  const disbursed = DISBURSEMENT_CODES.reduce((n, code) => n + (costByCode.get(code)?.amount ?? 0), 0);
  const ownCost = costTotalMinor - disbursed;
  const markup = costTotalMinor > 0 ? markupPercent(marginMinor, costTotalMinor) : null;
  const ownMarkup = ownCost > 0 ? markupPercent(marginMinor, ownCost) : null;
  return {
    currency: base,
    costTotalMinor,
    billedTotalMinor,
    marginMinor,
    markupPercent: markup,
    grossMarginPercent: pct(marginMinor, billedTotalMinor),
    unbilled,
    aboveQuote,
    // Only once something was billed: before that there is no margin to judge.
    belowFloor: billedTotalMinor > 0 && ownMarkup !== null && ownMarkup < input.floorPercent,
  };
}

/**
 * When a shipment's money is judged (02 §3.10 edge case): once the customer was invoiced, the file is
 * closed, or a week after delivery (an invoice may follow the delivery by a few days).
 */
export function moneyReviewDue(s: {
  stage: string;
  customerInvoiced: boolean;
  deliveredAt: Date | null;
  now: Date;
}): boolean {
  if (s.stage === 'closed') return true;
  // Invoiced while still moving (a split or advance invoice) is not yet the whole picture.
  if (s.stage !== 'delivered') return false;
  if (s.customerInvoiced) return true;
  return s.deliveredAt !== null && s.now.getTime() - s.deliveredAt.getTime() >= 7 * 86_400_000;
}

/** The note the demo's "Back to Growth" leaves on what it withdraws: those never count as decided. */
export const DEMO_WITHDRAWN_NOTE = 'Back to the Growth package';
