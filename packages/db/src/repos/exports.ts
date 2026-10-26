import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { getTableColumns } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  auditLog,
  checks,
  connections,
  contacts,
  customerInvoices,
  documentRequirements,
  documents,
  files,
  knowledgeSources,
  localCharges,
  mailboxes,
  marginRules,
  memoryItems,
  messages,
  organizations,
  quotes,
  rateRequests,
  rateSheets,
  rates,
  shipmentEvents,
  shipments,
  supplierInvoices,
  tenderLanes,
  tenders,
  users,
} from '../schema';

// "Export all data" (02 §2.11 Data and security): every row the company owns, table by table, for the
// owner's download. Secrets never leave: no password hashes, no connection credentials, no embeddings.

type TenantTable = PgTable & { tenantId: AnyPgColumn };

/** The exported tables, by the file name each becomes. */
const TABLES: Record<string, TenantTable> = {
  organizations,
  contacts,
  shipments,
  shipment_events: shipmentEvents,
  document_requirements: documentRequirements,
  documents,
  checks,
  quotes,
  rate_requests: rateRequests,
  rate_sheets: rateSheets,
  rates,
  local_charges: localCharges,
  margin_rules: marginRules,
  supplier_invoices: supplierInvoices,
  customer_invoices: customerInvoices,
  approvals,
  messages,
  memory_items: memoryItems,
  tenders,
  tender_lanes: tenderLanes,
  knowledge_sources: knowledgeSources,
  mailboxes,
  files,
  audit_log: auditLog,
};

/** Columns left out of the export: secrets and machine data. */
const LEFT_OUT: Record<string, readonly string[]> = {
  users: ['passwordHash'],
  connections: ['credentialsEncrypted'],
};

async function rowsOf(scope: TenantDb, table: TenantTable, leftOut: readonly string[] = []) {
  const columns = Object.fromEntries(
    Object.entries(getTableColumns(table)).filter(([key]) => !leftOut.includes(key)),
  ) as Record<string, AnyPgColumn>;
  return unwrap(scope).select(columns).from(table).where(tenantWhere(scope, table.tenantId)) as Promise<
    Array<Record<string, unknown>>
  >;
}

/** Every exported table of the company: { "shipments": [rows…], … }. */
export async function tenantExport(scope: TenantDb): Promise<Record<string, Array<Record<string, unknown>>>> {
  const out: Record<string, Array<Record<string, unknown>>> = {};
  for (const [name, table] of Object.entries(TABLES)) out[name] = await rowsOf(scope, table);
  out.users = await rowsOf(scope, users as TenantTable, LEFT_OUT.users);
  out.connections = await rowsOf(scope, connections as TenantTable, LEFT_OUT.connections);
  return out;
}
