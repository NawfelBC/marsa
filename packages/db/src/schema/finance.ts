import {
  CUSTOMER_INVOICE_STATUSES,
  SUPPLIER_INVOICE_STATUSES,
  VAT_CATEGORIES,
  type CustomerInvoiceStatus,
  type SupplierInvoiceStatus,
  type VatCategory,
} from '@marsa/core/enums';
import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, money, ts, updatedAt } from './columns';
import { files } from './communication';
import { documents } from './documents';
import { organizations } from './parties';
import { shipments } from './shipments';
import { tenants } from './tenancy';

export interface SupplierInvoiceLine {
  description: string;
  /** Null when the line prints no quantity or rate (a lump sum). */
  qty: number | null;
  /** The unit printed beside the quantity ("h", "kg"), when there is one. */
  unit?: string | null;
  unitPriceMinor: number | null;
  amountMinor: number;
  vatRate: number | null;
  vatMinor: number | null;
  chargeCode?: string | null;
  shipmentRef?: string | null;
}

export const supplierInvoices = pgTable(
  'supplier_invoices',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    documentId: uuid().references(() => documents.id),
    /** The file it was read from: one invoice per file, however often it is processed. */
    fileId: uuid().references(() => files.id),
    /** The extraction with its evidence (06 §10), for "Read from PDF" and re-checks. */
    extracted: jsonb().$type<Record<string, unknown>>(),
    documentKind: text().$type<'invoice' | 'credit_note' | 'proforma'>().notNull().default('invoice'),
    rejectedReason: text(),
    aiCallId: uuid(),
    supplierId: uuid().references(() => organizations.id),
    invoiceNumber: text(),
    invoiceNumberNormalized: text(),
    invoiceDate: date({ mode: 'string' }),
    dueDate: date({ mode: 'string' }),
    currency: text().notNull(),
    subtotalMinor: money(),
    vatMinor: money(),
    totalMinor: money(),
    lines: jsonb().$type<SupplierInvoiceLine[]>().notNull().default([]),
    supplierTrn: text(),
    shipmentId: uuid().references(() => shipments.id),
    quoteId: uuid(),
    status: text().$type<SupplierInvoiceStatus>().notNull().default('received'),
    isCreditNote: boolean().notNull().default(false),
    receivedAt: ts(),
    /** When the line-by-line checks finished ("invoices checked today", 02 §2.4). */
    checkedAt: ts(),
    postingRef: text(),
    postedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('supplier_invoices_status_idx').on(t.tenantId, t.status, t.receivedAt),
    index('supplier_invoices_supplier_idx').on(t.tenantId, t.supplierId, t.invoiceNumberNormalized),
    index('supplier_invoices_number_trgm').using('gin', sql`${t.invoiceNumber} gin_trgm_ops`),
    uniqueIndex('supplier_invoices_file_uq')
      .on(t.tenantId, t.fileId)
      .where(sql`${t.fileId} is not null`),
    enumCheck('supplier_invoices_status_check', t.status, SUPPLIER_INVOICE_STATUSES),
  ],
);

export const customerInvoices = pgTable(
  'customer_invoices',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    number: text().notNull(),
    customerId: uuid()
      .notNull()
      .references(() => organizations.id),
    shipmentId: uuid().references(() => shipments.id),
    issueDate: date({ mode: 'string' }).notNull(),
    dueDate: date({ mode: 'string' }).notNull(),
    currency: text().notNull(),
    totalMinor: money().notNull(),
    balanceMinor: money().notNull(),
    lines: jsonb().$type<Array<Record<string, unknown>>>().notNull().default([]),
    status: text().$type<CustomerInvoiceStatus>().notNull().default('open'),
    lastReminderAt: ts(),
    reminderCount: integer().notNull().default(0),
    externalRef: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('customer_invoices_number_uq').on(t.tenantId, t.number),
    index('customer_invoices_customer_idx').on(t.tenantId, t.customerId, t.status),
    enumCheck('customer_invoices_status_check', t.status, CUSTOMER_INVOICE_STATUSES),
  ],
);

/** Refreshed by the Cost Controller; stores both percentages (D2). */
export const shipmentFinancials = pgTable(
  'shipment_financials',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    shipmentId: uuid()
      .notNull()
      .references(() => shipments.id),
    currency: text().notNull().default('AED'),
    costTotalMinor: money().notNull(),
    billedTotalMinor: money().notNull(),
    marginMinor: money().notNull(),
    markupPercent: numeric({ precision: 8, scale: 2, mode: 'number' }),
    grossMarginPercent: numeric({ precision: 8, scale: 2, mode: 'number' }),
    unbilledItems: jsonb().$type<Array<Record<string, unknown>>>().notNull().default([]),
    computedAt: ts().notNull().defaultNow(),
  },
  (t) => [uniqueIndex('shipment_financials_shipment_uq').on(t.tenantId, t.shipmentId)],
);

/** Cache of free-text line → charge code mappings (AP VAT categories, Cost Controller). */
export const chargeCodes = pgTable(
  'charge_codes',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sourceKind: text().$type<'supplier_invoice' | 'customer_invoice'>().notNull(),
    organizationId: uuid().references(() => organizations.id),
    normalizedDescription: text().notNull(),
    chargeCode: text().notNull(),
    vatCategory: text().$type<VatCategory>().notNull(),
    confidence: real().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('charge_codes_uq')
      .on(t.tenantId, t.sourceKind, t.organizationId, t.normalizedDescription)
      .nullsNotDistinct(),
    enumCheck('charge_codes_vat_check', t.vatCategory, VAT_CATEGORIES),
  ],
);

/** Charge code → GL account and tax code, required before posting supplier bills (02 §3.4). */
export const accountingMappings = pgTable(
  'accounting_mappings',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    chargeCode: text().notNull(),
    accountCode: text().notNull(),
    taxCode: text(),
  },
  (t) => [uniqueIndex('accounting_mappings_uq').on(t.tenantId, t.chargeCode)],
);
