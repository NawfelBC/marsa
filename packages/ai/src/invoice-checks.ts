import type { z } from 'zod';
import { fieldsAt } from './document-checks';
import type {
  ChargeCodeInput,
  ChargeCodeMapping,
  InvoiceExtraction,
  InvoiceExtractInput,
  SupplierQueryDraft,
  SupplierQueryInput,
} from './schemas/invoices';
import { INVOICE_CRITICAL_FIELDS } from './schemas/invoices';

// Post-checks for the invoice prompts (06 §8.2, §10): a supplier id or charge code outside the given
// candidates becomes null; a malformed TRN or an implausible date lowers its confidence; drafts may only
// contain numbers code supplied.

type Extraction = z.infer<typeof InvoiceExtraction>;
const PLAUSIBLE_MS = 730 * 86_400_000;

export function checkInvoiceExtraction(
  data: Extraction,
  input: z.input<typeof InvoiceExtractInput>,
  now: Date,
): { data: Extraction; confidence: number } {
  const copy = structuredClone(data);
  if (
    copy.matchedSupplierId !== null &&
    !(input.knownSuppliers ?? []).some((s) => s.id === copy.matchedSupplierId)
  ) {
    copy.matchedSupplierId = null;
  }
  const lower = (f: { confidence: number }, factor: number) => {
    f.confidence = Math.round(f.confidence * factor * 1000) / 1000;
  };
  for (const f of fieldsAt(copy, 'supplierTrn')) {
    if (typeof f.value === 'string' && !/^\d{15}$/.test(f.value.replace(/[\s-]/g, ''))) lower(f, 0.6);
  }
  for (const path of ['invoiceDate', 'dueDate']) {
    for (const f of fieldsAt(copy, path)) {
      if (typeof f.value !== 'string') continue;
      const t = Date.parse(f.value);
      if (Number.isNaN(t) || Math.abs(t - now.getTime()) > PLAUSIBLE_MS) lower(f, 0.6);
    }
  }
  return { data: copy, confidence: invoiceConfidence(copy) };
}

/** The minimum over the critical fields that have a value; 0.5 when none has one. */
export function invoiceConfidence(data: unknown): number {
  const critical = INVOICE_CRITICAL_FIELDS.flatMap((p) => fieldsAt(data, p)).filter((f) => f.value !== null);
  return critical.length ? Math.min(...critical.map((f) => f.confidence)) : 0.5;
}

export function checkChargeCodes(
  data: z.infer<typeof ChargeCodeMapping>,
  input: z.input<typeof ChargeCodeInput>,
): { data: z.infer<typeof ChargeCodeMapping>; confidence: number } {
  const codes = new Set(input.chargeCodes.map((c) => c.code));
  const indexes = new Set(input.lines.map((l) => l.index));
  const lines = data.lines
    .filter((l) => indexes.has(l.index))
    .map((l) =>
      l.chargeCode !== null && !codes.has(l.chargeCode) ? { ...l, chargeCode: null, confidence: 0 } : l,
    );
  const mapped = lines.filter((l) => l.chargeCode !== null);
  return {
    data: { ...data, lines },
    confidence: mapped.length ? Math.min(...mapped.map((l) => l.confidence)) : 0,
  };
}

const numbersIn = (text: string) =>
  [...text.matchAll(/\d[\d,.]*\d|\d/g)].map((m) => m[0].replace(/,/g, '').replace(/\.0+$/, ''));

/** The number guard (06 §10): every number in the email must come from the input. */
export function checkSupplierQuery(
  data: z.infer<typeof SupplierQueryDraft>,
  input: z.input<typeof SupplierQueryInput>,
): { ok: true } | { ok: false; reason: string } {
  const allowed = new Set(
    numbersIn(
      [
        input.invoice.number,
        input.invoice.date ?? '',
        input.invoice.total,
        input.signature,
        input.supplier.name,
        ...input.issues.flatMap((i) => [i.message, i.expected ?? '', i.actual ?? '']),
      ].join(' '),
    ),
  );
  const unknown = numbersIn(`${data.subject}\n${data.body}`).filter((n) => !allowed.has(n));
  return unknown.length
    ? { ok: false, reason: `Numbers not in the input: ${[...new Set(unknown)].join(', ')}` }
    : { ok: true };
}
