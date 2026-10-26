import { and, asc, eq, inArray, isNotNull, isNull, lte, notInArray, notLike, or } from 'drizzle-orm';
import { unwrap, type SystemDb } from '../scope';
import { approvals, auditLog, quotes, supplierInvoices, tenants } from '../schema';

// Cross-tenant approval housekeeping: the hourly expiry (02 §2.5.3) and the recovery of approvals whose
// execution never happened or never finished (a worker killed mid-send, a queue send that failed after
// the decision committed).

/** Demo tenants run on their own business clock (09 §1.3); the caller passes each one's "now". */
export async function demoTenantIds(system: SystemDb): Promise<string[]> {
  // cross-tenant: the housekeeping jobs cover every tenant.
  const rows = await unwrap(system).select({ id: tenants.id }).from(tenants).where(eq(tenants.isDemo, true));
  return rows.map((r) => r.id);
}

async function audit(
  system: SystemDb,
  rows: Array<{ id: string; tenantId: string; title: string }>,
  action: string,
  summary: (title: string) => string,
) {
  if (rows.length === 0) return;
  // cross-tenant: one audit row per approval, in its own tenant.
  await unwrap(system)
    .insert(auditLog)
    .values(
      rows.map((r) => ({
        tenantId: r.tenantId,
        actorType: 'system' as const,
        action,
        subjectType: 'approval',
        subjectId: r.id,
        summary: summary(r.title),
        traceId: system.traceId,
      })),
    );
}

/**
 * Pending approvals past expires_at become expired (only time-outs; withdrawn approvals are "cancelled",
 * D10). `scope` limits it to one tenant (a demo tenant on its own clock) or excludes some tenants.
 */
export async function expireDueApprovals(
  system: SystemDb,
  now: Date,
  scope: {
    tenantId?: string;
    excludeTenantIds?: string[];
    /** Filled with the quotes whose approval expired, for the re-price suggestion (02 §2.5.3). */
    expiredQuotes?: Array<{ tenantId: string; quoteId: string; title: string }>;
  } = {},
): Promise<number> {
  // cross-tenant: the hourly job covers every tenant.
  const rows = await unwrap(system)
    .update(approvals)
    .set({ status: 'expired', updatedAt: now })
    .where(
      and(
        eq(approvals.status, 'pending'),
        isNotNull(approvals.expiresAt),
        lte(approvals.expiresAt, now),
        scope.tenantId ? eq(approvals.tenantId, scope.tenantId) : undefined,
        scope.excludeTenantIds?.length ? notInArray(approvals.tenantId, scope.excludeTenantIds) : undefined,
      ),
    )
    .returning({
      id: approvals.id,
      tenantId: approvals.tenantId,
      title: approvals.title,
      kind: approvals.kind,
      payload: approvals.payload,
    });
  await audit(system, rows, 'approval.expired', (t) => `“${t}” expired before anyone decided`);
  // What an expired approval held is let go (final review, B90): a batch's invoices go back to "ready to
  // post" for the next batch, and the quote becomes expired (02 §2.5.3) instead of waiting for ever.
  for (const r of rows) {
    if (r.kind === 'post_supplier_invoice' && Array.isArray(r.payload.invoiceIds)) {
      const ids = r.payload.invoiceIds.filter((i): i is string => typeof i === 'string');
      if (ids.length)
        // cross-tenant: the expired approval's own tenant.
        await unwrap(system)
          .update(supplierInvoices)
          .set({ status: 'ready_to_post', updatedAt: now })
          .where(
            and(
              eq(supplierInvoices.tenantId, r.tenantId),
              inArray(supplierInvoices.id, ids),
              eq(supplierInvoices.status, 'pending_approval'),
            ),
          );
    }
    if (r.kind === 'send_quote' && typeof r.payload.quoteId === 'string') {
      // cross-tenant: the expired approval's own tenant.
      const changed = await unwrap(system)
        .update(quotes)
        .set({ status: 'expired', updatedAt: now })
        .where(
          and(
            eq(quotes.tenantId, r.tenantId),
            eq(quotes.id, r.payload.quoteId),
            eq(quotes.status, 'pending_approval'),
          ),
        )
        .returning({ id: quotes.id });
      // Only a quote that really expired here is suggested for re-pricing (a lost one is not).
      if (changed.length > 0)
        scope.expiredQuotes?.push({ tenantId: r.tenantId, quoteId: r.payload.quoteId, title: r.title });
    }
  }
  return rows.length;
}

/** How long an approved approval may wait for its job (longer than every retry backoff). */
export const APPROVED_STUCK_MS = 15 * 60_000;
/** Longer than the longest outbound hold (a WhatsApp chase waiting for 08:00). */
export const HELD_STUCK_MS = 13 * 3_600_000;
/** How long an execution may run (twice the job's expiry): beyond it, the worker died mid-send. */
export const EXECUTING_STUCK_MS = 10 * 60_000;

/**
 * Approved approvals with no execution for too long, oldest first, claimed for a new queue send: their
 * `updated_at` moves to now, so each one is re-queued at most every 15 minutes.
 */
export async function claimStuckApproved(system: SystemDb, realNow: Date, scope: { tenantId?: string } = {}) {
  const stuck = unwrap(system)
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      and(
        eq(approvals.status, 'approved'),
        lte(approvals.updatedAt, new Date(realNow.getTime() - APPROVED_STUCK_MS)),
        // A send held by the outbound limits has its delayed job already (until 08:00 at most): only one
        // held far longer than any hold is lost.
        or(
          isNull(approvals.executionError),
          notLike(approvals.executionError, 'Waiting%'),
          lte(approvals.updatedAt, new Date(realNow.getTime() - HELD_STUCK_MS)),
        ),
        scope.tenantId ? eq(approvals.tenantId, scope.tenantId) : undefined,
      ),
    )
    .orderBy(asc(approvals.updatedAt))
    .limit(100)
    .for('update', { skipLocked: true });
  // cross-tenant: recovery covers every tenant.
  return unwrap(system)
    .update(approvals)
    .set({ updatedAt: realNow })
    .where(and(eq(approvals.status, 'approved'), inArray(approvals.id, stuck)))
    .returning({ id: approvals.id, tenantId: approvals.tenantId, traceId: approvals.traceId });
}

/**
 * Executions interrupted mid-send become failed, not retried: a message may already have gone out, so a
 * person checks the outbox and decides on Retry (02 §4.5: never risk sending twice).
 */
export async function failInterrupted(system: SystemDb, realNow: Date, scope: { tenantId?: string } = {}) {
  const message = 'Sending was interrupted. Check the outbox before retrying: it may already have gone out.';
  // cross-tenant: recovery covers every tenant.
  const rows = await unwrap(system)
    .update(approvals)
    .set({ status: 'failed', executionError: message, updatedAt: realNow })
    .where(
      and(
        eq(approvals.status, 'executing'),
        lte(approvals.updatedAt, new Date(realNow.getTime() - EXECUTING_STUCK_MS)),
        scope.tenantId ? eq(approvals.tenantId, scope.tenantId) : undefined,
      ),
    )
    .returning({
      id: approvals.id,
      tenantId: approvals.tenantId,
      title: approvals.title,
      decidedBy: approvals.decidedBy,
      traceId: approvals.traceId,
    });
  await audit(system, rows, 'approval.failed', (t) => `“${t}” could not be confirmed as sent: ${message}`);
  return rows.map((r) => ({ ...r, error: message }));
}
