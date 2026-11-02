import { asc, count, eq, sql } from 'drizzle-orm';
import type { AuditEntry } from '../audit';
import { unwrap, type OperatorDb, type SystemDb } from '../scope';
import { auditLog, tenants, users } from '../schema';

// Explicitly cross-tenant queries for the operator console (04-architecture §6). OperatorDb can only be
// created for a user with the operator role.

export async function listTenantsForOps(op: OperatorDb) {
  return unwrap(op)
    .select({
      id: tenants.id,
      name: tenants.name,
      slug: tenants.slug,
      package: tenants.package,
      isDemo: tenants.isDemo,
      deletionScheduledAt: tenants.deletionScheduledAt,
      // Written out: drizzle leaves select-list columns unqualified, so both sides would bind to users.
      userCount: sql<number>`(select count(*)::int from users u where u.tenant_id = tenants.id)`,
      createdAt: tenants.createdAt,
    })
    .from(tenants)
    .orderBy(asc(tenants.name));
}

/** Scripts and system jobs address a tenant by its slug (the AI smoke check, fixture recording). */
export async function tenantIdBySlug(handle: SystemDb | OperatorDb, slug: string): Promise<string | null> {
  const [row] = await unwrap(handle)
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, slug))
    .limit(1);
  return row?.id ?? null;
}

export async function getTenantForOps(op: OperatorDb, tenantId: string) {
  const rows = await unwrap(op).select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  return rows[0] ?? null;
}

export async function listTenantUsersForOps(op: OperatorDb, tenantId: string) {
  return unwrap(op)
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      department: users.department,
      isActive: users.isActive,
      lastLoginAt: users.lastLoginAt,
      hasPassword: sql<boolean>`${users.passwordHash} is not null`,
    })
    .from(users)
    .where(eq(users.tenantId, tenantId))
    .orderBy(asc(users.name));
}

export async function countTenantsForOps(op: OperatorDb): Promise<number> {
  const rows = await unwrap(op).select({ n: count() }).from(tenants);
  return rows[0]?.n ?? 0;
}

/** Operator actions (impersonation start/end, demo controls) are audited with actor type `operator`. */
export async function writeOperatorAudit(
  op: OperatorDb,
  entry: AuditEntry & { tenantId: string | null; ip?: string | null },
) {
  const [row] = await unwrap(op)
    .insert(auditLog)
    .values({
      tenantId: entry.tenantId,
      actorType: 'operator',
      actorUserId: op.operatorId,
      action: entry.action,
      subjectType: entry.subjectType ?? null,
      subjectId: entry.subjectId ?? null,
      summary: entry.summary,
      details: entry.details ?? {},
      traceId: op.traceId,
      ip: entry.ip ?? null,
    })
    .returning({ id: auditLog.id });
  return row!.id;
}
