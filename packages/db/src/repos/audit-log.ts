import type { AuditActorType } from '@marsa/core/enums';
import type { CrewRoleKey } from '@marsa/core/crew';
import { desc, eq, gte, lte, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { auditLog } from '../schema';

export interface AuditFilter {
  actorType?: AuditActorType;
  actorRoleKey?: CrewRoleKey;
  actorUserId?: string;
  action?: string;
  subjectType?: string;
  subjectId?: string;
  from?: Date;
  to?: Date;
  /** The last entry of the previous page: entries strictly older, ties broken by id. */
  before?: { createdAt: Date; id: string };
  limit?: number;
}

/** The tenant's own audit log (Settings › Data and security › View audit log, 02 §2.13). */
export async function listAudit(scope: TenantDb, filter: AuditFilter = {}) {
  return unwrap(scope)
    .select()
    .from(auditLog)
    .where(
      tenantWhere(
        scope,
        auditLog.tenantId,
        filter.actorType ? eq(auditLog.actorType, filter.actorType) : undefined,
        filter.actorRoleKey ? eq(auditLog.actorRoleKey, filter.actorRoleKey) : undefined,
        filter.actorUserId ? eq(auditLog.actorUserId, filter.actorUserId) : undefined,
        filter.action ? eq(auditLog.action, filter.action) : undefined,
        filter.subjectType ? eq(auditLog.subjectType, filter.subjectType) : undefined,
        filter.subjectId ? eq(auditLog.subjectId, filter.subjectId) : undefined,
        filter.from ? gte(auditLog.createdAt, filter.from) : undefined,
        filter.to ? lte(auditLog.createdAt, filter.to) : undefined,
        filter.before
          ? // Dates in JavaScript stop at milliseconds; the column has microseconds.
            sql`(date_trunc('milliseconds', ${auditLog.createdAt}), ${auditLog.id}) < (${filter.before.createdAt}, ${filter.before.id})`
          : undefined,
      ),
    )
    .orderBy(sql`date_trunc('milliseconds', ${auditLog.createdAt}) desc`, desc(auditLog.id))
    .limit(filter.limit ?? 200);
}

/** The kinds of entry in the log (the audit view's action filter), most frequent first. */
export async function auditActions(scope: TenantDb) {
  const rows = await unwrap(scope)
    .select({ action: auditLog.action, n: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(tenantWhere(scope, auditLog.tenantId))
    .groupBy(auditLog.action)
    .orderBy(sql`count(*) desc`)
    .limit(60);
  return rows.map((r) => r.action);
}
