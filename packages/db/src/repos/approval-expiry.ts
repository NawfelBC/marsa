import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { unwrap, type SystemDb } from '../scope';
import { approvals, auditLog } from '../schema';

// approvals.expire (02 §2.5.3), hourly across tenants: pending approvals past expires_at become expired
// (only time-outs; withdrawn approvals are "cancelled", D10). Each gets a system audit row.
export async function expireDueApprovals(system: SystemDb, now: Date): Promise<number> {
  // cross-tenant: the hourly job covers every tenant.
  const rows = await unwrap(system)
    .update(approvals)
    .set({ status: 'expired', updatedAt: now })
    .where(
      and(eq(approvals.status, 'pending'), isNotNull(approvals.expiresAt), lte(approvals.expiresAt, now)),
    )
    .returning({ id: approvals.id, tenantId: approvals.tenantId, title: approvals.title });
  if (rows.length > 0) {
    // cross-tenant: one audit row per expired approval, in its own tenant.
    await unwrap(system)
      .insert(auditLog)
      .values(
        rows.map((r) => ({
          tenantId: r.tenantId,
          actorType: 'system' as const,
          action: 'approval.expired',
          subjectType: 'approval',
          subjectId: r.id,
          summary: `“${r.title}” expired before anyone decided`,
          traceId: system.traceId,
        })),
      );
  }
  return rows.length;
}
