import { z } from 'zod';
import { F, RefKind } from './common';

// Supplier invoices (06-ai-layer §10): extraction with evidence, charge-code mapping for the VAT check,
// and the email asking a supplier to correct an invoice. All arithmetic (sums, VAT, duplicates,
// expected cost) is code: the AI reads what is printed and never computes a total.

const FStr = F(z.string());
const FNum = F(z.number());
const FBool = F(z.boolean());

// ---------- invoice.extract ----------

export const InvoiceExtractInput = z.object({
  emailContext: z
    .object({ subject: z.string().nullable(), sender: z.string().nullable() })
    .nullable()
    .default(null),
  /** Suppliers the sender may be (top 20 by sender domain); the only ids matchedSupplierId may name. */
  knownSuppliers: z
    .array(z.object({ id: z.string(), name: z.string(), trn: z.string().nullable() }))
    .max(20)
    .default([]),
});
export type InvoiceExtractInput = z.infer<typeof InvoiceExtractInput>;

export const InvoiceExtraction = z.object({
  supplierName: FStr,
  supplierTrn: FStr,
  supplierAddress: FStr,
  /** One of knownSuppliers or null. */
  matchedSupplierId: z.string().nullable(),
  /** Titled "Tax Invoice" (or فاتورة ضريبية). */
  isTaxInvoice: FBool,
  /** An invoice, a credit note (negative amounts) or a proforma (not for payment). */
  documentKind: F(z.enum(['invoice', 'credit_note', 'proforma'])),
  invoiceNumber: FStr,
  invoiceDate: FStr,
  dueDate: FStr,
  currency: FStr,
  lines: z.array(
    z.object({
      description: FStr,
      quantity: FNum,
      unitPrice: FNum,
      amount: FNum,
      /** As printed: 5 means 5%. */
      vatRate: FNum,
      vatAmount: FNum,
      shipmentRefs: z.array(FStr),
    }),
  ),
  subtotal: FNum,
  vatTotal: FNum,
  total: FNum,
  shipmentReferences: z.array(z.object({ kind: RefKind, value: FStr })),
  bankDetailsPresent: FBool,
  notes: z.string().nullable(),
});
export type InvoiceExtraction = z.infer<typeof InvoiceExtraction>;

/** The fields whose minimum is the invoice's confidence (06 §8.2). */
export const INVOICE_CRITICAL_FIELDS = [
  'invoiceNumber',
  'total',
  'vatTotal',
  'currency',
  'lines.*.amount',
  'supplierTrn',
];

// ---------- invoice.map_charge_codes ----------

export const ChargeCodeInput = z.object({
  source: z.enum(['supplier_invoice', 'customer_invoice']),
  organizationId: z.string().nullable(),
  lines: z
    .array(z.object({ index: z.number().int(), description: z.string() }))
    .min(1)
    .max(60),
  chargeCodes: z
    .array(
      z.object({ code: z.string(), name: z.string(), vatCategory: z.string(), aliases: z.array(z.string()) }),
    )
    .min(1),
  cachedMappings: z
    .array(z.object({ normalizedDescription: z.string(), chargeCode: z.string() }))
    .max(50)
    .default([]),
});
export type ChargeCodeInput = z.infer<typeof ChargeCodeInput>;

export const ChargeCodeMapping = z.object({
  lines: z.array(
    z.object({
      index: z.number().int(),
      /** One of chargeCodes or null. */
      chargeCode: z.string().nullable(),
      confidence: z.number().min(0).max(1),
      reason: z.string(),
    }),
  ),
  notes: z.string().nullable(),
});
export type ChargeCodeMapping = z.infer<typeof ChargeCodeMapping>;

// ---------- invoice.draft_supplier_query ----------

export const SupplierQueryInput = z.object({
  supplier: z.object({
    name: z.string(),
    contactName: z.string().nullable(),
    language: z.enum(['en', 'ar']),
  }),
  invoice: z.object({
    number: z.string(),
    date: z.string().nullable(),
    total: z.string(),
    currency: z.string(),
  }),
  /** What code found: expected and actual already formatted ("AED 3,328.50"). */
  issues: z
    .array(
      z.object({
        kind: z.string(),
        message: z.string(),
        expected: z.string().nullable(),
        actual: z.string().nullable(),
      }),
    )
    .min(1),
  signature: z.string(),
});
export type SupplierQueryInput = z.infer<typeof SupplierQueryInput>;

export const SupplierQueryDraft = z.object({
  /** Includes the invoice number. */
  subject: z.string(),
  body: z.string(),
  notes: z.string().nullable(),
});
