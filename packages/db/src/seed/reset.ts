import { eq, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Database } from '../client';
import * as s from '../schema';

// Deletes every row a tenant owns, children before parents. Used by the demo seed and demo reset, and by
// the operator's "Delete company" (B224); it is the one place allowed to delete audit rows (B18), via a
// transaction-local setting.

type TenantTable = PgTable & { tenantId: PgColumn };

const ORDER: TenantTable[] = [
  // M14: observations point at messages, files and rates; imports are unlinked from messages first.
  s.rateObservations,
  s.imports,
  // FEATURES-WOW: the crew's live traces and the tracking rows (they point at approvals, messages, documents).
  s.crewEvents,
  s.taskSteps,
  s.crewTasks,
  s.freeTimeAlerts,
  s.transportEvents,
  s.notifications,
  s.userTokens,
  s.knowledgeQuestions,
  s.knowledgeChunks,
  s.knowledgeSources,
  s.whatsappConfirmations,
  s.briefs,
  s.reports,
  s.metricSnapshots,
  s.evalCases,
  s.checkinSuggestions,
  s.tenderLanes,
  s.tenders,
  s.advisories,
  s.rateResponses,
  s.rateRequestRecipients,
  s.rateRequests,
  s.shipmentFinancials,
  s.customerInvoices,
  s.supplierInvoices,
  s.chargeCodes,
  s.accountingMappings,
  s.memoryItems,
  s.outboundMessages,
  s.checks,
  s.documentRequirements,
  s.shipmentEvents,
  s.approvals,
  s.documents,
  s.quotes,
  s.rates,
  s.rateSheets,
  s.rateMappingTemplates,
  s.localCharges,
  s.marginRules,
  s.files,
  s.messages,
  s.shipments,
  s.contacts,
  s.organizations,
  s.mailboxes,
  s.connections,
  s.schedules,
  s.sequences,
  s.tenantCrew,
  s.jobEvents,
  s.requestLog,
  s.errorEvents,
  s.opsAlerts,
] as unknown as TenantTable[];

/**
 * Must run inside a transaction. Leaves the tenant row itself in place. Refuses any tenant that is not a
 * demo tenant (the audit trigger refuses those rows too).
 */
export async function deleteTenantData(tx: Database, tenantId: string): Promise<void> {
  const [tenant] = await tx
    .select({ isDemo: s.tenants.isDemo })
    .from(s.tenants)
    .where(eq(s.tenants.id, tenantId));
  if (!tenant?.isDemo) throw new Error('deleteTenantData only clears demo tenants');
  await tx.execute(sql`set local marsa.allow_audit_delete = 'on'`);
  await clearTenantRows(tx, tenantId);
  await tx.execute(sql`set local marsa.allow_audit_delete = 'off'`);
}

/**
 * The operator's "Delete company" (B224): every row the tenant owns, then the tenant itself, whether or not
 * it is a demo tenant. Must run inside a transaction. The audit trigger lets this transaction delete the
 * audit rows of the one tenant it names, and only those.
 */
export async function deleteTenantForGood(tx: Database, tenantId: string): Promise<void> {
  await tx.execute(sql`select set_config('marsa.delete_tenant', ${tenantId}, true)`);
  await clearTenantRows(tx, tenantId);
  await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId));
  await tx.execute(sql`select set_config('marsa.delete_tenant', '', true)`);
}

async function clearTenantRows(tx: Database, tenantId: string): Promise<void> {
  await tx.execute(
    sql`delete from eval_results where run_id in (select id from eval_runs where tenant_id = ${tenantId})`,
  );
  await tx.delete(s.evalRuns).where(eq(s.evalRuns.tenantId, tenantId));
  // messages → imports → files → messages: the one cycle, broken before deleting in order.
  await tx.update(s.messages).set({ importId: null }).where(eq(s.messages.tenantId, tenantId));
  for (const table of ORDER) await tx.delete(table).where(eq(table.tenantId, tenantId));
  await tx.delete(s.auditLog).where(eq(s.auditLog.tenantId, tenantId));
  await tx.delete(s.aiCalls).where(eq(s.aiCalls.tenantId, tenantId));
  // A request logged before its tenant was known (sign-in) still names the user.
  await tx.execute(
    sql`delete from request_log where user_id in (select id from users where tenant_id = ${tenantId})`,
  );
  await tx.delete(s.users).where(eq(s.users.tenantId, tenantId));
}
