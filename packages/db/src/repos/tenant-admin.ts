import { CREW_ROLE_KEYS, isRoleInPackage, type Package } from '@marsa/core/crew';
import type { ConnectionKind } from '@marsa/core/enums';
import { DEMO_TENANT } from '@marsa/fixtures';
import { and, count, eq, isNotNull, ne, sql } from 'drizzle-orm';
import type { Database } from '../client';
import { unwrap, type OperatorDb, type SystemDb } from '../scope';
import { auditLog, connections, files, messages, tenantCrew, tenants, users } from '../schema';
import { deleteTenantForGood } from '../seed';
import { writeOperatorAudit } from './ops';

// Setting up and running a client from the operator console (02 §2.17, 01 §6.6): a new tenant with its
// package's crew in draft-only (D9: modes go up only by the operator), the package, the AI budget and
// its hold, and the credentials of connections a client cannot set up alone (Zoho Books, WhatsApp Cloud).
// Operator handles only; every change is audited without secrets.

export interface NewTenant {
  name: string;
  slug: string;
  refPrefix: string;
  package: Package;
  timezone: string;
  currency: string;
}

export async function createTenant(
  op: OperatorDb,
  input: NewTenant,
): Promise<{ ok: true; tenantId: string } | { ok: false; error: 'slug_taken' }> {
  // cross-tenant: the operator creates a tenant (there is none to scope to yet).
  const taken = await unwrap(op)
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, input.slug))
    .limit(1);
  if (taken[0]) return { ok: false, error: 'slug_taken' };
  const tenantId = await unwrap(op).transaction(async (tx) => {
    const [row] = await tx
      .insert(tenants)
      .values({
        name: input.name,
        slug: input.slug,
        refPrefix: input.refPrefix,
        package: input.package,
        timezone: input.timezone,
        currency: input.currency,
      })
      .returning({ id: tenants.id });
    const id = row!.id;
    await tx.insert(tenantCrew).values(
      CREW_ROLE_KEYS.map((roleKey) => {
        const hired = isRoleInPackage(roleKey, input.package);
        return {
          tenantId: id,
          roleKey,
          enabled: hired,
          mode: hired ? ('draft_only' as const) : ('off' as const),
        };
      }),
    );
    return id;
  });
  await writeOperatorAudit(op, {
    tenantId,
    action: 'operator.tenant_created',
    summary: `Tenant ${input.name} created (${input.package} package; crew in draft-only)`,
    details: { slug: input.slug, package: input.package },
  });
  return { ok: true, tenantId };
}

/** Days between "Delete company" and the deletion itself (B225); migration 0033 holds the same number. */
export const TENANT_DELETION_GRACE_DAYS = 7;

export type ScheduleDeletionResult =
  | { ok: true; name: string; scheduledAt: Date }
  | { ok: false; reason: 'not_found' | 'name_mismatch' | 'canonical_demo' | 'already_scheduled' };

/**
 * "Delete company" (B225): schedules the deletion; nothing is removed yet. The operator types the
 * company's name to confirm. From now on its users cannot sign in and its crew is held; the nightly purge
 * deletes it 7 days on unless the operator cancels. The database stamps the moment (the app cannot
 * backdate it) and refuses an earlier deletion. The canonical demo company is refused (it is reset).
 */
export async function scheduleTenantDeletion(
  op: OperatorDb,
  tenantId: string,
  input: { confirmName: string },
): Promise<ScheduleDeletionResult> {
  // cross-tenant: the operator schedules one tenant's deletion.
  return unwrap(op).transaction(async (tx) => {
    const [tenant] = await tx
      .select({
        name: tenants.name,
        slug: tenants.slug,
        isDemo: tenants.isDemo,
        scheduled: tenants.deletionScheduledAt,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('update');
    if (!tenant) return { ok: false, reason: 'not_found' };
    if (tenant.isDemo && tenant.slug === DEMO_TENANT.slug) return { ok: false, reason: 'canonical_demo' };
    if (tenant.scheduled) return { ok: false, reason: 'already_scheduled' };
    if (input.confirmName.trim() !== tenant.name) return { ok: false, reason: 'name_mismatch' };
    const [row] = await tx
      .update(tenants)
      .set({ deletionScheduledAt: sql`now()` })
      .where(eq(tenants.id, tenantId))
      .returning({ at: tenants.deletionScheduledAt });
    await tx.insert(auditLog).values({
      tenantId,
      actorType: 'operator',
      actorUserId: op.operatorId,
      action: 'operator.tenant_deletion_scheduled',
      subjectType: 'tenant',
      subjectId: tenantId,
      summary: `Deletion of ${tenant.name} scheduled in ${TENANT_DELETION_GRACE_DAYS} days`,
      details: { slug: tenant.slug },
      traceId: op.traceId,
    });
    return { ok: true, name: tenant.name, scheduledAt: row!.at! };
  });
}

/** "Cancel deletion": the company is back exactly as it was (nothing was removed while it waited). */
export async function cancelTenantDeletion(op: OperatorDb, tenantId: string): Promise<boolean> {
  // cross-tenant: the operator cancels one tenant's scheduled deletion.
  const [row] = await unwrap(op)
    .update(tenants)
    .set({ deletionScheduledAt: null })
    .where(and(eq(tenants.id, tenantId), isNotNull(tenants.deletionScheduledAt)))
    .returning({ name: tenants.name });
  if (!row) return false;
  await writeOperatorAudit(op, {
    tenantId,
    action: 'operator.tenant_deletion_cancelled',
    subjectType: 'tenant',
    subjectId: tenantId,
    summary: `Deletion of ${row.name} cancelled`,
  });
  return true;
}

/** Companies whose 7 days have passed (the database's clock, as its guard uses). */
export async function tenantsDueForDeletion(system: SystemDb): Promise<string[]> {
  // cross-tenant: the nightly purge looks for every company due.
  const rows = await unwrap(system)
    .select({ id: tenants.id })
    .from(tenants)
    .where(
      sql`${tenants.deletionScheduledAt} <= now() - make_interval(days => ${TENANT_DELETION_GRACE_DAYS})`,
    );
  return rows.map((r) => r.id);
}

export type PurgeTenantResult = { ok: true; name: string; storageKeys: string[] } | { ok: false };

/**
 * The deletion itself, run by the nightly purge only: every row the company owns, its audit trail
 * included, in one transaction. Refused (and by the database too) unless its deletion is due. Recorded
 * without a tenant, so the record outlives the company. Returns the storage keys of its files and raw
 * emails for the caller to delete (storage is not transactional).
 */
export async function purgeTenant(system: SystemDb, tenantId: string): Promise<PurgeTenantResult> {
  // cross-tenant: the purge deletes one due tenant, every row of it.
  return unwrap(system).transaction(async (tx) => {
    const [tenant] = await tx
      .select({ name: tenants.name, slug: tenants.slug, scheduled: tenants.deletionScheduledAt })
      .from(tenants)
      .where(
        and(
          eq(tenants.id, tenantId),
          sql`${tenants.deletionScheduledAt} <= now() - make_interval(days => ${TENANT_DELETION_GRACE_DAYS})`,
        ),
      )
      .for('update');
    if (!tenant) return { ok: false };
    const [people] = await tx.select({ n: count() }).from(users).where(eq(users.tenantId, tenantId));
    const fileKeys = await tx
      .select({ key: files.storageKey })
      .from(files)
      .where(eq(files.tenantId, tenantId));
    const rawKeys = await tx
      .select({ key: messages.rawStorageKey })
      .from(messages)
      .where(and(eq(messages.tenantId, tenantId), isNotNull(messages.rawStorageKey)));
    const storageKeys = [...fileKeys.map((f) => f.key), ...rawKeys.map((m) => m.key!)];
    const queue = await tx.execute<{ exists: boolean }>(
      sql`select to_regclass('pgboss.job') is not null as exists`,
    );
    // Its waiting jobs (held since the deletion was scheduled) would only fail once the company is gone.
    if (queue.rows[0]?.exists)
      await tx.execute(
        sql`delete from pgboss.job where data->>'tenantId' = ${tenantId} and state in ('created', 'retry')`,
      );
    // Rows outside the tenant that still name its people: sign-in attempts by its users' emails, and mail
    // refused at its forwarding alias.
    await tx.execute(sql`
      delete from login_attempts
      where lower(email) in (select lower(email) from users where tenant_id = ${tenantId})`);
    await tx.execute(sql`
      delete from forwarding_rejections
      where lower(alias) in (
        select lower(config ->> 'address') from connections
        where tenant_id = ${tenantId} and kind = 'forwarding')`);
    await deleteTenantForGood(tx as unknown as Database, tenantId);
    await tx.insert(auditLog).values({
      tenantId: null,
      actorType: 'system',
      action: 'system.tenant_deleted',
      subjectType: 'tenant',
      subjectId: tenantId,
      summary: `Company ${tenant.name} deleted with all its data (scheduled ${tenant.scheduled!.toISOString().slice(0, 10)})`,
      details: { slug: tenant.slug, users: people?.n ?? 0, files: storageKeys.length },
      traceId: system.traceId,
    });
    return { ok: true, name: tenant.name, storageKeys };
  });
}

/** The package: roles it adds are hired in draft-only, roles it drops are let go (switched off). */
export async function setPackage(op: OperatorDb, tenantId: string, pkg: Package): Promise<boolean> {
  // cross-tenant: the operator changes one tenant's package.
  const updated = await unwrap(op)
    .update(tenants)
    .set({ package: pkg })
    .where(eq(tenants.id, tenantId))
    .returning({ id: tenants.id });
  if (!updated[0]) return false;
  for (const roleKey of CREW_ROLE_KEYS) {
    const hired = isRoleInPackage(roleKey, pkg);
    // cross-tenant: the same tenant's crew rows.
    await unwrap(op)
      .insert(tenantCrew)
      .values({ tenantId, roleKey, enabled: hired, mode: hired ? 'draft_only' : 'off' })
      .onConflictDoUpdate({
        target: [tenantCrew.tenantId, tenantCrew.roleKey],
        set: hired
          ? {
              enabled: true,
              mode: sql`case when ${tenantCrew.enabled} then ${tenantCrew.mode} else 'draft_only' end`,
            }
          : { enabled: false, mode: 'off' },
      });
  }
  await writeOperatorAudit(op, {
    tenantId,
    action: 'operator.package_changed',
    summary: `Package set to ${pkg}`,
    details: { package: pkg },
  });
  return true;
}

/** The AI budget (USD a month, 06 §12) and the lift of a budget hold until a moment. */
export async function setAiBudget(
  op: OperatorDb,
  tenantId: string,
  input: { monthlyBudgetUsd?: number | null; holdLiftedUntil?: string | null },
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.monthlyBudgetUsd !== undefined) patch.monthlyBudgetUsd = input.monthlyBudgetUsd;
  if (input.holdLiftedUntil !== undefined) patch.holdLiftedUntil = input.holdLiftedUntil;
  // cross-tenant: the operator sets one tenant's AI budget.
  await unwrap(op)
    .update(tenants)
    .set({ aiConfig: sql`coalesce(${tenants.aiConfig}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb` })
    .where(eq(tenants.id, tenantId));
  await writeOperatorAudit(op, {
    tenantId,
    action: 'operator.ai_budget',
    summary:
      input.holdLiftedUntil !== undefined
        ? `AI budget hold lifted until ${input.holdLiftedUntil ?? 'now (ended)'}`
        : `AI budget set to ${input.monthlyBudgetUsd === null ? 'the default' : `USD ${input.monthlyBudgetUsd} a month`}`,
    details: patch,
  });
}

/**
 * Stores a connection's settings and its encrypted credentials (the caller encrypts; nothing secret is
 * read back or audited). One connection of the kind per tenant: it is replaced.
 */
export async function saveConnection(
  op: OperatorDb,
  tenantId: string,
  input: {
    kind: ConnectionKind;
    displayName: string;
    config: Record<string, unknown>;
    credentialsEncrypted: Buffer;
  },
): Promise<{ ok: true } | { ok: false; reason: 'number_in_use' }> {
  // One WhatsApp business number belongs to one company: the webhook finds the company by it.
  const phoneNumberId = input.kind === 'whatsapp' ? input.config.phoneNumberId : undefined;
  if (typeof phoneNumberId === 'string') {
    // cross-tenant: a number connected to another company is refused.
    const [taken] = await unwrap(op)
      .select({ id: connections.id })
      .from(connections)
      .where(
        and(
          eq(connections.kind, 'whatsapp'),
          ne(connections.tenantId, tenantId),
          sql`${connections.config} ->> 'phoneNumberId' = ${phoneNumberId}`,
        ),
      )
      .limit(1);
    if (taken) return { ok: false, reason: 'number_in_use' };
  }
  // cross-tenant: the operator sets up one tenant's connection.
  const [existing] = await unwrap(op)
    .select({ id: connections.id })
    .from(connections)
    .where(and(eq(connections.tenantId, tenantId), eq(connections.kind, input.kind)))
    .limit(1);
  const values = {
    status: 'connected' as const,
    displayName: input.displayName,
    config: input.config,
    credentialsEncrypted: input.credentialsEncrypted,
    lastError: null,
  };
  if (existing)
    // cross-tenant: the same tenant's connection row.
    await unwrap(op).update(connections).set(values).where(eq(connections.id, existing.id));
  else
    await unwrap(op)
      .insert(connections)
      .values({ tenantId, kind: input.kind, ...values });
  await writeOperatorAudit(op, {
    tenantId,
    action: 'operator.connection_saved',
    summary: `${input.displayName} connected by the operator`,
    details: { kind: input.kind, config: input.config },
  });
  return { ok: true };
}

/** Disconnects one connection of the tenant and forgets its credentials. */
export async function disconnect(op: OperatorDb, tenantId: string, connectionId: string): Promise<boolean> {
  // cross-tenant: the operator disconnects one tenant's connection.
  const rows = await unwrap(op)
    .update(connections)
    .set({ status: 'disconnected', credentialsEncrypted: null })
    .where(and(eq(connections.tenantId, tenantId), eq(connections.id, connectionId)))
    .returning({ kind: connections.kind, name: connections.displayName });
  if (!rows[0]) return false;
  await writeOperatorAudit(op, {
    tenantId,
    action: 'operator.connection_removed',
    summary: `${rows[0].name} disconnected by the operator`,
    details: { kind: rows[0].kind },
  });
  return true;
}
