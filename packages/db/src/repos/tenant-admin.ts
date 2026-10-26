import { CREW_ROLE_KEYS, isRoleInPackage, type Package } from '@marsa/core/crew';
import type { ConnectionKind } from '@marsa/core/enums';
import { and, eq, ne, sql } from 'drizzle-orm';
import { unwrap, type OperatorDb } from '../scope';
import { connections, tenantCrew, tenants } from '../schema';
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
