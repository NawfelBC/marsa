import type { CheckResult, Severity, SupplierInvoiceStatus, VatCategory } from './enums';
import { currencyExponent, formatMoney } from './format';
import { normalizeDigits } from './ref-extract';
import type { Rules } from './rules';

// The Accounts Payable Officer's checks (02 §3.4 step 3): pure functions over an invoice in minor units.
// Code decides every pass and fail; the AI only read what is printed. One result per check kind, so the
// screen's tiles (total vs lines, VAT, tax number, duplicate) each read one row.

export type InvoiceCheckKind =
  | 'invoice_arithmetic'
  | 'invoice_vat'
  | 'invoice_trn'
  | 'invoice_duplicate'
  | 'invoice_currency'
  | 'invoice_vs_expected_cost';

export interface InvoiceLineInput {
  description: string;
  quantity: number | null;
  unitPriceMinor: number | null;
  amountMinor: number;
  /** Percent as printed (5 = 5%); null when the invoice shows VAT only in the total. */
  vatRate: number | null;
  vatMinor: number | null;
  chargeCode: string | null;
}

export interface InvoiceInput {
  supplier: { id: string | null; country: string | null; trn: string | null; usualCurrency: string | null };
  /** The TRN printed on the invoice. */
  trn: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  currency: string;
  documentKind: 'invoice' | 'credit_note' | 'proforma';
  /** Titled "Tax Invoice" / "فاتورة ضريبية": only a UAE VAT-registered supplier issues one. */
  isTaxInvoice?: boolean;
  lines: InvoiceLineInput[];
  subtotalMinor: number | null;
  vatMinor: number | null;
  totalMinor: number | null;
  fileSha256: string | null;
  /**
   * The currency as printed, when it could not be read as a code (B154): "Dollars", or nothing at all.
   * `currency` then holds the base currency only so amounts can be stored; the invoice goes to a person.
   */
  currencyUnread?: { printed: string | null } | null;
  /** The shipment it was matched to, for the same-shipment duplicate warning (B152). */
  shipmentId?: string | null;
}

export interface EarlierInvoice {
  id: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  totalMinor: number | null;
  currency: string;
  fileSha256: string | null;
  shipmentId?: string | null;
}

/** The cost the shipment expected (the quote's chosen option, 02 §3.4): one line per charge. */
export interface ExpectedCostLine {
  chargeCode: string | null;
  description: string;
  amountMinor: number;
  currency: string;
}

/** A line of an earlier invoice of the shipment that is going to be or was paid (B152). */
export interface BilledCostLine extends ExpectedCostLine {
  invoiceNumber: string | null;
}

export type LineVerdict = 'as_quoted' | 'above_quote' | 'not_in_quote' | 'below_quote' | 'already_billed';

export interface InvoiceCheck {
  kind: InvoiceCheckKind;
  result: CheckResult;
  severity: Severity;
  message: string;
  details: Record<string, unknown>;
}

export type Tolerances = Rules['invoices'];

// ---------- Helpers ----------

/** "INV-077318", "inv 77318", "No. 77318" → "77318" (02 §3.4 duplicates; 10-testing edge 40). */
export function normalizeInvoiceNumber(value: string | null): string {
  return normalizeDigits(value ?? '')
    .toUpperCase()
    .replace(/[\s\-./#:_]/g, '')
    .replace(/^(INVOICE|INV|TAXINVOICE|TI|SI|BILL|NO|NUMBER)+/, '')
    .replace(/^0+(?=\d)/, '');
}

export function normalizeTrn(value: string | null): string | null {
  const digits = normalizeDigits(value ?? '').replace(/[\s\-.]/g, '');
  return digits ? digits : null;
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * An amount in the tenant's base currency (USD peg 3.6725 by default), for money at stake (D14), across
 * minor units of different sizes (KWD has 3 decimals, AED 2). A currency without a rate is counted 1:1
 * here and the currency check flags the invoice, so the figure is never trusted silently.
 */
export function toBase(amountMinor: number, currency: string, fx: Tolerances['fx']): number {
  if (currency === fx.base) return amountMinor;
  const rate = fx.rates[currency];
  const scale = 10 ** (currencyExponent(fx.base) - currencyExponent(currency));
  return Math.round(amountMinor * (rate ?? 1) * scale);
}

export function hasRate(currency: string, fx: Tolerances['fx']): boolean {
  return currency === fx.base || typeof fx.rates[currency] === 'number';
}

/** The VAT rate a charge code carries for UAE suppliers (country pack table, tenant-editable). */
export function vatRateFor(category: VatCategory, standardPercent: number): number {
  return category === 'standard' ? standardPercent : 0;
}

const money = (minor: number, currency: string) => formatMoney(minor, currency, { decimals: 'always' });
const pass = (
  kind: InvoiceCheckKind,
  message: string,
  details: Record<string, unknown> = {},
): InvoiceCheck => ({
  kind,
  result: 'pass',
  severity: 'info',
  message,
  details,
});

// ---------- Checks ----------

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Charges billed once per container, truck or day (03 §9): the same line twice is usually two containers,
 * so it is a warning to look at, not a critical (B155). A delivery order is one per bill of lading.
 */
const PER_UNIT_CODES = new Set([
  'FREIGHT',
  'THC',
  'INSPECTION',
  'TRANSPORT_LOCAL',
  'PORT_FEES',
  'STORAGE',
  'WAITING',
]);

/**
 * Totals: each line's quantity × unit price, the lines against the subtotal, and subtotal + VAT against
 * the printed total, within `arithmeticToleranceMinor` (a few fils of rounding pass, edge 35).
 */
export function checkArithmetic(inv: InvoiceInput, t: Tolerances): InvoiceCheck {
  const c = inv.currency;
  const lineSum = inv.lines.reduce((s, l) => s + l.amountMinor, 0);
  const lineErrors = inv.lines
    .map((l, index) => {
      if (l.quantity === null || l.unitPriceMinor === null) return null;
      const expected = Math.round(l.quantity * l.unitPriceMinor);
      // A unit price printed finer than one fils (480 × 1.855) is stored rounded, so it may be off by half
      // a fils per unit (B155).
      const tolerance = Math.max(1, Math.ceil(Math.abs(l.quantity) * 0.5));
      return Math.abs(expected - l.amountMinor) > tolerance
        ? { index, expected, printed: l.amountMinor }
        : null;
    })
    .filter((e): e is { index: number; expected: number; printed: number } => e !== null);
  const vat =
    inv.lines.every((l) => l.vatMinor !== null) && inv.lines.length > 0
      ? inv.lines.reduce((s, l) => s + (l.vatMinor ?? 0), 0)
      : (inv.vatMinor ?? 0);
  const correctTotalMinor = lineSum + vat;
  const details: Record<string, unknown> = {
    linesMinor: lineSum,
    vatMinor: vat,
    correctTotalMinor,
    lineErrors,
  };
  if (inv.totalMinor === null) {
    return {
      kind: 'invoice_arithmetic',
      result: 'warn',
      severity: 'warn',
      message: 'No total printed on the invoice',
      details,
    };
  }
  // The printed subtotal, VAT and total agree with each other but the lines do not reach the subtotal:
  // most likely a line that was not read (a continuation page), so no "correct" total is offered.
  const printedVat = inv.vatMinor ?? vat;
  if (
    inv.subtotalMinor !== null &&
    Math.abs(inv.subtotalMinor + printedVat - inv.totalMinor) <= t.arithmeticToleranceMinor &&
    Math.abs(inv.subtotalMinor - lineSum) > t.arithmeticToleranceMinor
  ) {
    return {
      kind: 'invoice_arithmetic',
      result: 'fail',
      severity: 'crit',
      message: `Lines add up to ${money(lineSum, c)}; the subtotal says ${money(inv.subtotalMinor, c)} (a line may be missing)`,
      details: {
        ...details,
        correctTotalMinor: null,
        printedTotalMinor: inv.totalMinor,
        amountAtStakeMinor: toBase(Math.abs(inv.subtotalMinor - lineSum), c, t.fx),
      },
    };
  }
  const differenceMinor = inv.totalMinor - correctTotalMinor;
  if (Math.abs(differenceMinor) > t.arithmeticToleranceMinor) {
    return {
      kind: 'invoice_arithmetic',
      result: 'fail',
      severity: 'crit',
      message: `Printed total ${money(inv.totalMinor, c)}; lines and VAT add up to ${money(correctTotalMinor, c)}`,
      details: {
        ...details,
        printedTotalMinor: inv.totalMinor,
        differenceMinor,
        // D14: the gap is money at stake, in the tenant's currency.
        amountAtStakeMinor: toBase(Math.abs(differenceMinor), c, t.fx),
      },
    };
  }
  // The same charge twice on one invoice (same description and amount) asks for more than it should:
  // a totals issue (INV-3307, the delivery order extension charged twice), whatever the quote says. A
  // charge billed per container or truck, or two lines with different quantities, may well be two real
  // charges: a warning (B155).
  const seen = new Map<string, InvoiceLineInput>();
  let repeated: InvoiceLineInput | null = null;
  let twice: InvoiceLineInput | null = null;
  for (const l of inv.lines) {
    const key = `${norm(l.description)}|${l.amountMinor}`;
    const first = seen.get(key);
    if (!first) {
      seen.set(key, l);
      continue;
    }
    const perUnit =
      (l.chargeCode !== null && PER_UNIT_CODES.has(l.chargeCode)) ||
      (l.quantity !== null && first.quantity !== null && l.quantity !== first.quantity);
    if (!perUnit) {
      twice = l;
      break;
    }
    repeated ??= l;
  }
  if (twice) {
    return {
      kind: 'invoice_arithmetic',
      result: 'fail',
      severity: 'crit',
      message: `${twice.description} charged twice (${money(twice.amountMinor, c)})`,
      details: {
        ...details,
        // Without the repeated line (and its VAT): the total the supplier should have asked for.
        correctTotalMinor: correctTotalMinor - twice.amountMinor - (twice.vatMinor ?? 0),
        printedTotalMinor: inv.totalMinor,
        duplicateLine: twice.description,
        amountAtStakeMinor: toBase(twice.amountMinor, c, t.fx),
      },
    };
  }
  if (lineErrors.length > 0) {
    const e = lineErrors[0]!;
    const l = inv.lines[e.index]!;
    return {
      kind: 'invoice_arithmetic',
      result: 'fail',
      severity: 'crit',
      message: `${l.description}: ${l.quantity} × ${money(l.unitPriceMinor!, c)} = ${money(e.expected, c)}, the invoice says ${money(e.printed, c)}`,
      details: {
        ...details,
        printedTotalMinor: inv.totalMinor,
        amountAtStakeMinor: toBase(Math.abs(e.printed - e.expected), c, t.fx),
      },
    };
  }
  if (inv.subtotalMinor !== null && Math.abs(inv.subtotalMinor - lineSum) > t.arithmeticToleranceMinor) {
    return {
      kind: 'invoice_arithmetic',
      result: 'fail',
      severity: 'crit',
      message: `Lines add up to ${money(lineSum, c)}; the subtotal says ${money(inv.subtotalMinor, c)}`,
      details: {
        ...details,
        printedTotalMinor: inv.totalMinor,
        amountAtStakeMinor: toBase(Math.abs(inv.subtotalMinor - lineSum), c, t.fx),
      },
    };
  }
  if (repeated) {
    return {
      kind: 'invoice_arithmetic',
      result: 'warn',
      severity: 'warn',
      message: `${repeated.description} appears twice (${money(repeated.amountMinor, c)}): one per container or truck?`,
      details: { ...details, printedTotalMinor: inv.totalMinor, repeatedLine: repeated.description },
    };
  }
  return pass('invoice_arithmetic', 'Lines and VAT add up to the total', {
    ...details,
    printedTotalMinor: inv.totalMinor,
  });
}

/**
 * A UAE supplier: the country on file, or a TRN. A supplier not yet on file (no country) also counts as one
 * when the document is a tax invoice or charges VAT in AED, so a missing TRN is never waved through as
 * "foreign" (INV-5521 from an unknown supplier).
 */
const isUae = (inv: InvoiceInput) => {
  if (inv.supplier.country === 'AE' || normalizeTrn(inv.trn ?? inv.supplier.trn)) return true;
  if (inv.supplier.country !== null) return false;
  const charged = Math.abs(inv.vatMinor ?? inv.lines.reduce((s, l) => s + (l.vatMinor ?? 0), 0));
  return inv.isTaxInvoice === true || (inv.currency === 'AED' && charged > 0);
};

/**
 * VAT per line category (02 §3.4): for UAE suppliers each line's rate must be its charge code's rate
 * (standard 5%, zero-rated international transport, out of scope disbursements) and its amount the
 * rate × the line. VAT stated only in the total is checked against the standard-rated lines. A foreign
 * supplier charging UAE VAT is a warning.
 */
export function checkVat(inv: InvoiceInput, t: Tolerances): InvoiceCheck {
  const c = inv.currency;
  const standard = t.vatRatePercent;
  const categories = new Map(t.chargeCodes.map((cc) => [cc.code, cc.vatCategory]));
  // A credit note's VAT is negative: the same rules apply to its size.
  const charged = Math.abs(inv.vatMinor ?? inv.lines.reduce((s, l) => s + (l.vatMinor ?? 0), 0));
  if (!isUae(inv)) {
    return charged > 0
      ? {
          kind: 'invoice_vat',
          result: 'warn',
          severity: 'warn',
          message: `A foreign supplier charges ${money(charged, c)} VAT`,
          details: { vatMinor: charged },
        }
      : pass('invoice_vat', 'No UAE VAT (foreign supplier)', { vatMinor: 0 });
  }
  const problems: Array<{
    index: number;
    expectedRate: number;
    printedRate: number | null;
    message: string;
    vatAtRiskMinor: number;
  }> = [];
  inv.lines.forEach((l, index) => {
    const category = l.chargeCode ? categories.get(l.chargeCode) : undefined;
    const expectedRate = category ? vatRateFor(category, standard) : null;
    if (l.vatRate !== null && expectedRate !== null && Math.abs(l.vatRate - expectedRate) > 0.001) {
      problems.push({
        index,
        expectedRate,
        printedRate: l.vatRate,
        message:
          expectedRate === 0
            ? `VAT ${l.vatRate}% charged on ${l.description}, which is ${category === 'zero' ? 'zero-rated' : 'outside VAT'}`
            : `No VAT on ${l.description}, which is standard-rated (${expectedRate}%)`,
        vatAtRiskMinor: Math.abs((l.vatMinor ?? 0) - Math.round((l.amountMinor * expectedRate) / 100)),
      });
      return;
    }
    if (
      l.vatRate !== null &&
      l.vatMinor !== null &&
      Math.abs(Math.round((l.amountMinor * l.vatRate) / 100) - l.vatMinor) > 1
    ) {
      problems.push({
        index,
        expectedRate: l.vatRate,
        printedRate: l.vatRate,
        message: `VAT on ${l.description} should be ${money(Math.round((l.amountMinor * l.vatRate) / 100), c)}, the invoice says ${money(l.vatMinor, c)}`,
        vatAtRiskMinor: Math.abs(Math.round((l.amountMinor * l.vatRate) / 100) - l.vatMinor),
      });
    }
  });
  // VAT only in the total: compare with the standard-rated lines (edge case "VAT at the total level"). A
  // line without a known charge code may or may not be standard-rated (B155): the VAT may lie anywhere
  // between the standard-rated lines alone and with the unknown ones, and outside it is only a warning.
  let uncertain: string | null = null;
  if (inv.lines.every((l) => l.vatRate === null) && inv.vatMinor !== null) {
    const known = (l: InvoiceLineInput) => l.chargeCode !== null && categories.has(l.chargeCode);
    const sum = (ls: InvoiceLineInput[]) => ls.reduce((s, l) => s + l.amountMinor, 0);
    const sure = sum(inv.lines.filter((l) => known(l) && categories.get(l.chargeCode!) === 'standard'));
    const unsure = sum(inv.lines.filter((l) => !known(l)));
    const low = Math.round((sure * standard) / 100);
    const high = Math.round(((sure + unsure) * standard) / 100);
    const tol = t.arithmeticToleranceMinor;
    const printed = inv.vatMinor;
    if (printed < Math.min(low, high) - tol || printed > Math.max(low, high) + tol) {
      const message =
        unsure === 0
          ? `VAT should be ${money(low, c)}, the invoice says ${money(printed, c)}`
          : `VAT ${money(printed, c)} does not fit the lines (${money(low, c)} to ${money(high, c)}): check the lines' VAT`;
      if (unsure === 0)
        problems.push({
          index: -1,
          expectedRate: standard,
          printedRate: null,
          message,
          vatAtRiskMinor: Math.abs(low - printed),
        });
      else uncertain = message;
    }
  }
  if (problems.length === 0 && uncertain) {
    return {
      kind: 'invoice_vat',
      result: 'warn',
      severity: 'warn',
      message: uncertain,
      details: { uncertain: true },
    };
  }
  if (problems.length > 0) {
    return {
      kind: 'invoice_vat',
      result: 'fail',
      severity: 'crit',
      message: problems[0]!.message,
      details: {
        problems,
        vatAtRiskMinor: toBase(
          problems.reduce((s, p) => s + p.vatAtRiskMinor, 0),
          c,
          t.fx,
        ),
      },
    };
  }
  const rates = [...new Set(inv.lines.map((l) => l.vatRate).filter((r): r is number => r !== null))];
  return pass('invoice_vat', rates.length === 1 ? `VAT ${rates[0]}% correct` : 'VAT correct', {
    vatMinor: charged,
  });
}

/**
 * The supplier's tax number (02 §3.4, 03 §10): a UAE supplier charging VAT must print a 15-digit TRN;
 * one not starting with "100" is a warning only. We check the format, never the FTA register.
 */
export function checkTrn(inv: InvoiceInput, t: Tolerances): InvoiceCheck {
  const c = inv.currency;
  const printed = normalizeTrn(inv.trn);
  const charged = Math.abs(inv.vatMinor ?? inv.lines.reduce((s, l) => s + (l.vatMinor ?? 0), 0));
  if (!isUae(inv)) return pass('invoice_trn', 'Not needed (foreign supplier)');
  if (!printed) {
    if (charged > 0 && t.requireSupplierTrnForUae) {
      return {
        kind: 'invoice_trn',
        result: 'fail',
        severity: 'crit',
        message: 'Tax invoice without the supplier TRN',
        details: { vatAtRiskMinor: toBase(charged, c, t.fx) },
      };
    }
    return pass('invoice_trn', 'No VAT charged, no TRN needed');
  }
  if (!/^\d{15}$/.test(printed)) {
    return {
      kind: 'invoice_trn',
      result: 'fail',
      severity: 'crit',
      message: `The supplier TRN ${inv.trn} is not 15 digits`,
      details: { trn: printed, vatAtRiskMinor: toBase(charged, c, t.fx) },
    };
  }
  const known = normalizeTrn(inv.supplier.trn);
  if (known && known !== printed) {
    return {
      kind: 'invoice_trn',
      result: 'warn',
      severity: 'warn',
      message: `TRN differs from the supplier's TRN on file (${known})`,
      details: { trn: printed },
    };
  }
  if (!printed.startsWith('100')) {
    return {
      kind: 'invoice_trn',
      result: 'warn',
      severity: 'warn',
      message: 'TRN does not start with 100: check it',
      details: { trn: printed },
    };
  }
  return pass('invoice_trn', 'Present, valid format', { trn: printed });
}

/**
 * Duplicates (02 §3.4): the same supplier and normalised number, the same file, or the same total within
 * 3 days and an invoice number at most 2 characters away. D14: the whole invoice is at stake.
 */
export function checkDuplicate(inv: InvoiceInput, earlier: EarlierInvoice[], t: Tolerances): InvoiceCheck {
  const number = normalizeInvoiceNumber(inv.invoiceNumber);
  const hit = earlier.find((e) => {
    if (inv.fileSha256 && e.fileSha256 === inv.fileSha256) return true;
    const other = normalizeInvoiceNumber(e.invoiceNumber);
    if (number && other && number === other) return true;
    return (
      inv.totalMinor !== null &&
      e.totalMinor === inv.totalMinor &&
      e.currency === inv.currency &&
      inv.invoiceDate !== null &&
      e.invoiceDate !== null &&
      days(inv.invoiceDate, e.invoiceDate) <= 3 &&
      number.length > 0 &&
      other.length > 0 &&
      editDistance(number, other) <= 2
    );
  });
  // Without a number the invoice cannot be told apart from a re-send, nor posted (02 §3.4 edge case).
  if (!hit && !number) {
    return {
      kind: 'invoice_duplicate',
      result: 'fail',
      severity: 'warn',
      message: 'No invoice number: ask the supplier for one',
      details: { missingNumber: true },
    };
  }
  // The same amount for the same shipment from the same supplier, whatever the number or the date: often
  // a second bill for the same work, sometimes a second container. A person looks (B152).
  const twin = hit
    ? undefined
    : earlier.find(
        (e) =>
          inv.shipmentId &&
          e.shipmentId === inv.shipmentId &&
          inv.totalMinor !== null &&
          e.totalMinor === inv.totalMinor &&
          e.currency === inv.currency,
      );
  if (twin) {
    return {
      kind: 'invoice_duplicate',
      result: 'warn',
      severity: 'warn',
      message: `Same total as ${twin.invoiceNumber ?? 'an earlier invoice'} on this shipment: check it is not billed twice`,
      details: { duplicateOf: twin.invoiceNumber, duplicateOfId: twin.id, sameShipment: true },
    };
  }
  if (!hit) return pass('invoice_duplicate', 'None found');
  return {
    kind: 'invoice_duplicate',
    result: 'fail',
    severity: 'warn',
    message: `Possible duplicate of ${hit.invoiceNumber ?? 'an earlier invoice'}`,
    details: {
      duplicateOf: hit.invoiceNumber,
      duplicateOfId: hit.id,
      amountAtStakeMinor: inv.totalMinor === null ? 0 : toBase(Math.abs(inv.totalMinor), inv.currency, t.fx),
    },
  };
}

/** Currency (02 §3.4): a different currency than the supplier usually bills or the quoted cost is a warning. */
export function checkCurrency(
  inv: InvoiceInput,
  expectedCurrency: string | null,
  fx?: Tolerances['fx'],
): InvoiceCheck | null {
  // A currency that could not be read is never assumed (B154): a person reads it.
  if (inv.currencyUnread) {
    const printed = inv.currencyUnread.printed?.trim();
    return {
      kind: 'invoice_currency',
      result: 'fail',
      severity: 'warn',
      message: printed
        ? `Currency "${printed}" not recognised: check it on the invoice`
        : 'No currency on the invoice: check it',
      details: { currencyUnread: printed ?? null },
    };
  }
  // Without a rate, money at stake and approval limits cannot be worked out in the base currency.
  if (fx && !hasRate(inv.currency, fx)) {
    return {
      kind: 'invoice_currency',
      result: 'fail',
      severity: 'warn',
      message: `No exchange rate for ${inv.currency}: add it in Settings › Invoices`,
      details: { missingRate: inv.currency },
    };
  }
  const usual = inv.supplier.usualCurrency;
  if (usual && usual !== inv.currency) {
    return {
      kind: 'invoice_currency',
      result: 'warn',
      severity: 'warn',
      message: `Billed in ${inv.currency}; this supplier usually bills in ${usual}`,
      details: { usual },
    };
  }
  if (expectedCurrency && expectedCurrency !== inv.currency) {
    return {
      kind: 'invoice_currency',
      result: 'warn',
      severity: 'warn',
      message: `Billed in ${inv.currency}; the quoted cost is in ${expectedCurrency}`,
      details: { expectedCurrency },
    };
  }
  return null;
}

/**
 * Against the expected cost (02 §3.4): each line matched to the quote's cost lines by charge code (or the
 * same description): as quoted, above the quote beyond `expectedCostThreshold` (fail), not in the quote
 * (warn, with an unbilled-cost hint when rebillable). Without a quote there is nothing to compare.
 * What the shipment's earlier invoices already billed is taken off the quote first (B152): a quoted cost
 * is paid once, so the same freight billed again under another number is "already billed" (fail).
 */
export function checkExpectedCost(
  inv: InvoiceInput,
  expected: ExpectedCostLine[] | null,
  t: Tolerances,
  billed: BilledCostLine[] = [],
): InvoiceCheck | null {
  const c = inv.currency;
  const rebillable = new Set(t.chargeCodes.filter((cc) => cc.rebillable).map((cc) => cc.code));
  // A quote without cost lines says nothing about the cost either; a credit note gives money back.
  if (!expected || expected.length === 0 || inv.documentKind === 'credit_note') return null;
  const allowedOn = (expectedMinor: number) =>
    Math.max(
      t.expectedCostThreshold.amountMinor,
      Math.round((expectedMinor * t.expectedCostThreshold.percent) / 100),
    );
  const pool = expected.map((e) => {
    const quoted = toBase(e.amountMinor, e.currency, t.fx);
    return { ...e, quoted, left: quoted, billed: false, billedOn: [] as string[], used: false };
  });
  const sameCharge = (e: (typeof pool)[number], l: { chargeCode: string | null; description: string }) =>
    l.chargeCode !== null ? e.chargeCode === l.chargeCode : norm(e.description) === norm(l.description);
  for (const b of billed) {
    const match =
      pool.find((e) => e.left > 0 && b.chargeCode !== null && e.chargeCode === b.chargeCode) ??
      pool.find((e) => e.left > 0 && norm(e.description) === norm(b.description));
    if (!match) continue;
    match.left -= toBase(b.amountMinor, b.currency, t.fx);
    match.billed = true;
    if (b.invoiceNumber && !match.billedOn.includes(b.invoiceNumber)) match.billedOn.push(b.invoiceNumber);
  }
  // What is left within the tolerance is billed in full: a quote of 1,000 billed at 995 is not open for 5.
  const open = (e: (typeof pool)[number]) => !e.billed || e.left > allowedOn(e.quoted);
  const lines = inv.lines.map((l, index) => {
    const match =
      pool.find((e) => !e.used && open(e) && l.chargeCode !== null && e.chargeCode === l.chargeCode) ??
      pool.find((e) => !e.used && open(e) && norm(e.description) === norm(l.description));
    if (!match) {
      const paid = pool.find((e) => !open(e) && sameCharge(e, l));
      return paid
        ? {
            index,
            verdict: 'already_billed' as LineVerdict,
            expectedMinor: null,
            differenceMinor: toBase(l.amountMinor, c, t.fx),
            billedOn: paid.billedOn,
          }
        : { index, verdict: 'not_in_quote' as LineVerdict, expectedMinor: null, differenceMinor: null };
    }
    match.used = true;
    const expectedMinor = match.left;
    const actual = toBase(l.amountMinor, c, t.fx);
    const difference = actual - expectedMinor;
    const allowed = allowedOn(expectedMinor);
    const verdict: LineVerdict =
      difference > allowed ? 'above_quote' : difference < -allowed ? 'below_quote' : 'as_quoted';
    return { index, verdict, expectedMinor, differenceMinor: difference };
  });
  const again = lines.filter((l) => l.verdict === 'already_billed');
  const above = lines.filter((l) => l.verdict === 'above_quote');
  const missing = lines.filter((l) => l.verdict === 'not_in_quote');
  const unbilled = missing.filter((l) => {
    const line = inv.lines[l.index]!;
    return (
      line.chargeCode !== null &&
      rebillable.has(line.chargeCode) &&
      toBase(line.amountMinor, c, t.fx) >= t.unbilledMinimumMinor
    );
  });
  const atStake = [...again, ...above].reduce((s, l) => s + l.differenceMinor!, 0);
  const details = {
    lines,
    amountAtStakeMinor: atStake,
    unbilled: unbilled.map((l) => ({
      index: l.index,
      amountMinor: inv.lines[l.index]!.amountMinor,
      chargeCode: inv.lines[l.index]!.chargeCode,
    })),
    ...(again.length > 0 ? { alreadyBilled: true } : {}),
  };
  if (again.length > 0) {
    const first = again[0]!;
    const numbers: string[] = ('billedOn' in first && first.billedOn) || [];
    const on = numbers.length > 0 ? numbers.join(', ') : 'an earlier invoice';
    return {
      kind: 'invoice_vs_expected_cost',
      result: 'fail',
      severity: 'warn',
      message: `${inv.lines[first.index]!.description} was already billed on ${on}`,
      details,
    };
  }
  if (above.length > 0) {
    const total = above.reduce((s, l) => s + l.differenceMinor!, 0);
    return {
      kind: 'invoice_vs_expected_cost',
      result: 'fail',
      severity: 'warn',
      message: `${money(total, t.fx.base)} above the quoted cost`,
      details,
    };
  }
  if (missing.length > 0) {
    const l = inv.lines[missing[0]!.index]!;
    return {
      kind: 'invoice_vs_expected_cost',
      result: 'warn',
      severity: 'warn',
      message: `${l.description} is not in the quote${unbilled.length ? ': bill it to the customer?' : ''}`,
      details,
    };
  }
  return expected ? pass('invoice_vs_expected_cost', 'As quoted', details) : null;
}

/** Every check for one invoice, in the screen's order. */
export function checkInvoice(input: {
  invoice: InvoiceInput;
  earlier: EarlierInvoice[];
  expected: ExpectedCostLine[] | null;
  /** Lines of the shipment's earlier invoices that are paid or going to be (B152). */
  billed?: BilledCostLine[];
  rules: Rules;
}): InvoiceCheck[] {
  const t = input.rules.invoices;
  const { invoice } = input;
  return [
    checkArithmetic(invoice, t),
    checkVat(invoice, t),
    checkTrn(invoice, t),
    checkDuplicate(invoice, input.earlier, t),
    checkCurrency(invoice, input.expected?.[0]?.currency ?? null, t.fx),
    checkExpectedCost(invoice, input.expected, t, input.billed ?? []),
  ].filter((c): c is InvoiceCheck => c !== null);
}

/** Status after the checks (02 §3.4 step 4): any fail flags it; a proforma is never posted. */
export function invoiceStatus(
  invoice: InvoiceInput,
  checks: InvoiceCheck[],
): Extract<SupplierInvoiceStatus, 'flagged' | 'ready_to_post' | 'rejected'> {
  if (invoice.documentKind === 'proforma') return 'rejected';
  return checks.some((c) => c.result === 'fail') ? 'flagged' : 'ready_to_post';
}

/** D14: the money at stake on open failed checks, and the VAT at risk, counted apart. */
export function moneyAtStake(checks: Array<Pick<InvoiceCheck, 'result' | 'details'>>): {
  flaggedMinor: number;
  vatAtRiskMinor: number;
} {
  let flaggedMinor = 0;
  let vatAtRiskMinor = 0;
  for (const c of checks) {
    if (c.result !== 'fail') continue;
    if (typeof c.details.amountAtStakeMinor === 'number') flaggedMinor += c.details.amountAtStakeMinor;
    if (typeof c.details.vatAtRiskMinor === 'number') vatAtRiskMinor += c.details.vatAtRiskMinor;
  }
  return { flaggedMinor, vatAtRiskMinor };
}

/** The headline a flagged invoice is counted under (09 §1.5: "9 totals · 6 VAT · 5 duplicates · 3 above quote"). */
export const FLAG_CATEGORIES = ['totals', 'vat', 'duplicate', 'above_quote'] as const;
export type FlagCategory = (typeof FLAG_CATEGORIES)[number];

// The first failing check in this order names the problem: a wrong total hides everything below it.
const FLAG_ORDER: Array<[InvoiceCheckKind, FlagCategory]> = [
  ['invoice_arithmetic', 'totals'],
  ['invoice_vat', 'vat'],
  ['invoice_trn', 'vat'],
  ['invoice_duplicate', 'duplicate'],
  ['invoice_vs_expected_cost', 'above_quote'],
];

export function flagCategory(checks: Array<{ kind: string; result: string }>): FlagCategory | null {
  const failed = new Set<string>(checks.filter((c) => c.result === 'fail').map((c) => c.kind));
  return FLAG_ORDER.find(([kind]) => failed.has(kind))?.[1] ?? null;
}

/**
 * The check kinds that name a category, and the ones that would name an earlier one: an invoice is
 * listed under a category when one of its kinds failed and none of the earlier ones did.
 */
export function categoryKinds(category: FlagCategory): {
  kinds: InvoiceCheckKind[];
  earlier: InvoiceCheckKind[];
} {
  const first = FLAG_ORDER.findIndex(([, c]) => c === category);
  return {
    kinds: FLAG_ORDER.filter(([, c]) => c === category).map(([k]) => k),
    earlier: FLAG_ORDER.slice(0, first).map(([k]) => k),
  };
}
