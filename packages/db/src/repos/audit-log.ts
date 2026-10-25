import type { AuditActorType } from '@marsa/core/enums';
import { desc, eq, gte, lte } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { auditLog } from '../schema';

export interface AuditFilter {
  actorType?: AuditActorType;
  action?: string;
  subjectType?: string;
  subjectId?: string;
  from?: Date;
  to?: Date;
  limit?: number;
}

/** The tenant's own audit log (Settings › Data and security › View audit log). */
export async function listAudit(scope: TenantDb, filter: AuditFilter = {}) {
  return unwrap(scope)
    .select()
    .from(auditLog)
    .where(
      tenantWhere(
        scope,
        auditLog.tenantId,
        filter.actorType ? eq(auditLog.actorType, filter.actorType) : undefined,
        filter.action ? eq(auditLog.action, filter.action) : undefined,
        filter.subjectType ? eq(auditLog.subjectType, filter.subjectType) : undefined,
        filter.subjectId ? eq(auditLog.subjectId, filter.subjectId) : undefined,
        filter.from ? gte(auditLog.createdAt, filter.from) : undefined,
        filter.to ? lte(auditLog.createdAt, filter.to) : undefined,
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(filter.limit ?? 200);
}
