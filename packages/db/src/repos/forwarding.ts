import type { DemoInboxState } from '@marsa/core/demo-inbox';
import { and, count, desc, eq, gt, gte, inArray, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { tenantWhere, unwrap, type OperatorDb, type SystemDb, type TenantDb } from '../scope';
import {
  connections,
  demoInboxes,
  forwardingMailboxState,
  forwardingRejections,
  messages,
  tenants,
} from '../schema';
import { writeOperatorAudit } from './ops';

// Email forwarding intake for pilots (B102): one shared IMAP mailbox, one alias per client. The
// `forwarding` connection holds the alias and who may forward; the cursor and the rejections are the
// operator's (not tenant-owned), so nothing about a rejected email is stored in a tenant.

export interface ForwardingConfig {
  address: string;
  allowedSenderDomains: string[];
  allowedSenderAddresses: string[];
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

export function forwardingConfig(config: Record<string, unknown>): ForwardingConfig {
  return {
    address: typeof config.address === 'string' ? config.address.toLowerCase() : '',
    allowedSenderDomains: strings(config.allowedSenderDomains),
    allowedSenderAddresses: strings(config.allowedSenderAddresses),
  };
}

/** Every connected forwarding alias, across tenants: the shared reader routes each message by them. */
export async function activeForwardingConnections(system: SystemDb) {
  // cross-tenant: one reader serves every tenant's alias; each row carries its own tenant.
  const rows = await unwrap(system)
    .select({
      connectionId: connections.id,
      tenantId: connections.tenantId,
      config: connections.config,
      isDemo: tenants.isDemo,
    })
    .from(connections)
    .innerJoin(tenants, eq(tenants.id, connections.tenantId))
    .where(and(eq(connections.kind, 'forwarding'), eq(connections.status, 'connected')));
  return rows.map((r) => ({ ...r, ...forwardingConfig(r.config) })).filter((r) => r.address.includes('@'));
}

export async function getMailboxState(system: SystemDb, account: string) {
  // cross-tenant: not tenant-owned; the shared mailbox's own cursor.
  const [row] = await unwrap(system)
    .select()
    .from(forwardingMailboxState)
    .where(eq(forwardingMailboxState.account, account))
    .limit(1);
  return row ?? null;
}

export async function saveMailboxState(
  system: SystemDb,
  account: string,
  input: { uidValidity: string | null; lastUid: number; at: Date; error: string | null },
) {
  // cross-tenant: not tenant-owned; the shared mailbox's own cursor.
  const values = {
    uidValidity: input.uidValidity,
    lastUid: input.lastUid,
    lastRunAt: input.at,
    lastError: input.error?.slice(0, 500) ?? null,
    updatedAt: input.at,
    // The cursor moved past it: a message that failed before is no longer pending.
  };
  // cross-tenant: the shared mailbox's own row / the operator's write for one named tenant.
  await unwrap(system)
    .insert(forwardingMailboxState)
    .values({ account, ...values })
    .onConflictDoUpdate({ target: forwardingMailboxState.account, set: values });
}

/** A failed run: the cursor stays where it was, the error is shown on /ops. */
export async function saveMailboxError(system: SystemDb, account: string, error: string, at: Date) {
  // cross-tenant: not tenant-owned; the shared mailbox's own state.
  await unwrap(system)
    .insert(forwardingMailboxState)
    .values({ account, lastRunAt: at, lastError: error.slice(0, 500), updatedAt: at })
    .onConflictDoUpdate({
      target: forwardingMailboxState.account,
      set: { lastRunAt: at, lastError: error.slice(0, 500), updatedAt: at },
    });
}

/** One rejected message, recorded once per UID: true the first time (the operator is alerted once). */
export async function recordRejection(
  system: SystemDb,
  input: {
    account: string;
    uid: number;
    uidValidity: string;
    reason: string;
    detail: string | null;
    fromAddress: string | null;
    subject: string | null;
    alias: string | null;
  },
): Promise<boolean> {
  // cross-tenant: not tenant-owned; a rejected email belongs to no tenant.
  const rows = await unwrap(system)
    .insert(forwardingRejections)
    .values({
      ...input,
      detail: input.detail?.slice(0, 500) ?? null,
      fromAddress: input.fromAddress?.slice(0, 320) ?? null,
      subject: input.subject?.slice(0, 300) ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: forwardingRejections.id });
  return rows.length > 0;
}

/** The operator console: the shared mailbox's state and the latest rejections. */
export async function opsOverview(op: OperatorDb, account: string, limit = 20) {
  // cross-tenant: the operator's view of the shared mailbox.
  const db = unwrap(op);
  const [state] = await db
    .select()
    .from(forwardingMailboxState)
    .where(eq(forwardingMailboxState.account, account))
    .limit(1);
  const rejections = await db
    .select()
    .from(forwardingRejections)
    .orderBy(desc(forwardingRejections.createdAt))
    .limit(limit);
  const aliases = await db
    .select({ tenantId: connections.tenantId, tenantName: tenants.name, config: connections.config })
    .from(connections)
    .innerJoin(tenants, eq(tenants.id, connections.tenantId))
    .where(and(eq(connections.kind, 'forwarding'), eq(connections.status, 'connected')));
  return {
    state: state ?? null,
    rejections,
    aliases: aliases.map((a) => ({
      tenantId: a.tenantId,
      tenantName: a.tenantName,
      ...forwardingConfig(a.config),
    })),
  };
}

/** Forwarded emails stored for this connection since `since` (the per-tenant daily limit). */
export async function forwardedSince(scope: TenantDb, connectionId: string, since: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: count() })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.connectionId, connectionId),
        eq(messages.direction, 'inbound'),
        gte(messages.createdAt, since),
      ),
    );
  return row?.n ?? 0;
}

/**
 * Emails one person sent or forwarded through this connection in the last hour (the per-guest limit),
 * by the database's clock: the rows are stamped by it.
 */
export async function fromSenderLastHour(
  scope: TenantDb,
  input: { connectionId: string; address: string },
): Promise<number> {
  const a = input.address.toLowerCase();
  const [row] = await unwrap(scope)
    .select({ n: count() })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.connectionId, input.connectionId),
        sql`${messages.createdAt} >= now() - interval '1 hour'`,
        sql`(lower(${messages.fromAddress}) = ${a} or lower(${messages.forwardedByAddress}) = ${a})`,
      ),
    );
  return row?.n ?? 0;
}

/** A message stored through the alias: "last message received" on Settings › Email. */
export async function markReceived(scope: TenantDb, connectionId: string, at: Date) {
  await unwrap(scope)
    .update(connections)
    .set({ lastSyncAt: at, lastError: null, updatedAt: at })
    .where(tenantWhere(scope, connections.tenantId, eq(connections.id, connectionId)));
}

/** Settings › Email: the alias, who may forward, and the last forwarded email stored. */
export async function settingsView(scope: TenantDb) {
  const [conn] = await unwrap(scope)
    .select()
    .from(connections)
    .where(
      tenantWhere(
        scope,
        connections.tenantId,
        eq(connections.kind, 'forwarding'),
        eq(connections.status, 'connected'),
      ),
    )
    .limit(1);
  if (!conn) return null;
  const [last] = await unwrap(scope)
    .select({
      id: messages.id,
      subject: messages.subject,
      fromAddress: messages.fromAddress,
      fromName: messages.fromName,
      forwardedByName: messages.forwardedByName,
      forwardedByAddress: messages.forwardedByAddress,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(tenantWhere(scope, messages.tenantId, eq(messages.connectionId, conn.id)))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return { connectionId: conn.id, ...forwardingConfig(conn.config), lastMessage: last ?? null };
}

const OWN_MAIL_KINDS = ['outlook', 'gmail', 'demo_email'] as const;

/**
 * The tenant can only receive mail by forwarding (B102): a forwarding connection and no connected
 * mailbox Marsa could send from. Approved emails are then sent by a person from their own mailbox.
 */
export async function isForwardingOnly(scope: TenantDb): Promise<boolean> {
  const rows = await unwrap(scope)
    .select({ kind: connections.kind })
    .from(connections)
    .where(
      tenantWhere(
        scope,
        connections.tenantId,
        eq(connections.status, 'connected'),
        inArray(connections.kind, ['forwarding', ...OWN_MAIL_KINDS]),
      ),
    );
  return rows.some((r) => r.kind === 'forwarding') && !rows.some((r) => r.kind !== 'forwarding');
}

/**
 * The operator creates or changes a tenant's forwarding connection. The alias is unique across tenants
 * (a partial unique index); one taken by another tenant is refused, never moved.
 */
export async function saveForwarding(
  op: OperatorDb,
  tenantId: string,
  input: ForwardingConfig,
): Promise<{ ok: true; connectionId: string } | { ok: false; reason: 'address_taken' }> {
  const config = {
    address: input.address.trim().toLowerCase(),
    allowedSenderDomains: [
      ...new Set(input.allowedSenderDomains.map((d) => d.trim().toLowerCase().replace(/^@/, ''))),
    ].filter(Boolean),
    allowedSenderAddresses: [
      ...new Set(input.allowedSenderAddresses.map((a) => a.trim().toLowerCase())),
    ].filter(Boolean),
  };
  // cross-tenant: the alias must not belong to another tenant.
  const [taken] = await unwrap(op)
    .select({ tenantId: connections.tenantId })
    .from(connections)
    .where(
      and(
        eq(connections.kind, 'forwarding'),
        sql`lower(${connections.config} ->> 'address') = ${config.address}`,
      ),
    )
    .limit(1);
  if (taken && taken.tenantId !== tenantId) return { ok: false, reason: 'address_taken' };
  // cross-tenant: the operator sets up one tenant's connection.
  const [existing] = await unwrap(op)
    .select({ id: connections.id })
    .from(connections)
    .where(and(eq(connections.tenantId, tenantId), eq(connections.kind, 'forwarding')))
    .limit(1);
  const values = { status: 'connected' as const, displayName: 'Email forwarding', config, lastError: null };
  let connectionId: string;
  try {
    if (existing) {
      // cross-tenant: the shared mailbox's own row / the operator's write for one named tenant.
      await unwrap(op)
        .update(connections)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(connections.tenantId, tenantId), eq(connections.id, existing.id)));
      connectionId = existing.id;
    } else {
      // cross-tenant: the shared mailbox's own row / the operator's write for one named tenant.
      const [row] = await unwrap(op)
        .insert(connections)
        .values({ tenantId, kind: 'forwarding', ...values })
        .returning({ id: connections.id });
      connectionId = row!.id;
    }
  } catch (error) {
    // Two operators saving the same alias at once: the unique index decides.
    if (
      String((error as { cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code) ===
      '23505'
    )
      return { ok: false, reason: 'address_taken' };
    throw error;
  }
  await writeOperatorAudit(op, {
    tenantId,
    action: 'operator.forwarding_saved',
    summary: `Email forwarding set to ${config.address} by the operator`,
    details: config,
  });
  return { ok: true, connectionId };
}

/** Audit of a forwarded email the reader stored (who forwarded it), in the tenant's own trail. */
export async function auditForwarded(
  scope: TenantDb,
  input: { messageId: string; forwardedBy: string; alias: string },
) {
  await writeAudit(scope, {
    action: 'message.forwarded_in',
    summary: `Email forwarded to ${input.alias} by ${input.forwardedBy}`,
    subjectType: 'message',
    subjectId: input.messageId,
  });
}

/** Rejections of one alias for one reason since `since` (a daily-limit alert is sent about once a day). */
export async function rejectionsSince(
  system: SystemDb,
  input: { alias: string; reason: string; since: Date },
): Promise<number> {
  // cross-tenant: not tenant-owned; rejections belong to no tenant.
  const [row] = await unwrap(system)
    .select({ n: count() })
    .from(forwardingRejections)
    .where(
      and(
        eq(forwardingRejections.alias, input.alias),
        eq(forwardingRejections.reason, input.reason),
        gte(forwardingRejections.createdAt, input.since),
      ),
    );
  return row?.n ?? 0;
}

/**
 * A message that failed to process: how many runs in a row it has failed. A different message failing
 * starts the count again; the cursor moving past it (saveMailboxState with a higher UID) leaves it behind.
 */
export async function noteMessageFailure(system: SystemDb, account: string, uid: number, at: Date) {
  // cross-tenant: not tenant-owned; the shared mailbox's own state.
  const [row] = await unwrap(system)
    .insert(forwardingMailboxState)
    .values({ account, failedUid: uid, failedAttempts: 1, updatedAt: at })
    .onConflictDoUpdate({
      target: forwardingMailboxState.account,
      set: {
        failedUid: uid,
        failedAttempts: sql`case when ${forwardingMailboxState.failedUid} = ${uid} then ${forwardingMailboxState.failedAttempts} + 1 else 1 end`,
        updatedAt: at,
      },
    })
    .returning({ attempts: forwardingMailboxState.failedAttempts });
  return row?.attempts ?? 1;
}

// ---------- the live demo inbox (B280) ----------

function toDemoInbox(row: typeof demoInboxes.$inferSelect): DemoInboxState & { openedAt: Date | null } {
  return {
    openUntil: row.openUntil,
    openedAt: row.openedAt,
    extraAddresses: row.extraAddresses,
    extraDomains: row.extraDomains,
    hourlyCap: row.hourlyCap,
    guestArrivals: row.guestArrivals,
  };
}

/** The demo inbox settings of an alias, or null when it was never opened nor given extra senders. */
export async function demoInbox(system: SystemDb | OperatorDb, alias: string) {
  // cross-tenant: not tenant-owned; keyed by the alias so it survives a demo reset.
  const [row] = await unwrap(system)
    .select()
    .from(demoInboxes)
    .where(eq(demoInboxes.alias, alias.toLowerCase()))
    .limit(1);
  return row ? toDemoInbox(row) : null;
}

/** Every alias's demo inbox settings (the reader looks each message's alias up in it). */
export async function allDemoInboxes(system: SystemDb) {
  // cross-tenant: not tenant-owned; one row per demo alias.
  const rows = await unwrap(system).select().from(demoInboxes);
  return new Map(rows.map((r) => [r.alias, toDemoInbox(r)]));
}

/** Is any demo inbox open now: the reader then reads the mailbox again in a few seconds. */
export async function anyDemoInboxOpen(system: SystemDb, now: Date): Promise<boolean> {
  // cross-tenant: not tenant-owned; a yes/no over the demo aliases.
  const [row] = await unwrap(system)
    .select({ n: count() })
    .from(demoInboxes)
    .where(gt(demoInboxes.openUntil, now));
  return (row?.n ?? 0) > 0;
}

/**
 * A guest email was accepted: its time joins the rolling hour (older ones are dropped in the same
 * statement, so two readers could never lose one; there is only one reader anyway).
 */
export async function noteGuestArrival(system: SystemDb, alias: string, at: Date): Promise<void> {
  const hourAgo = new Date(at.getTime() - 3_600_000);
  // cross-tenant: not tenant-owned; the alias's own guest count.
  await unwrap(system)
    .update(demoInboxes)
    .set({
      guestArrivals: sql`array(select x from unnest(${demoInboxes.guestArrivals}) as x where x > ${hourAgo.toISOString()}::timestamptz) || ${at.toISOString()}::timestamptz`,
      updatedAt: at,
    })
    .where(eq(demoInboxes.alias, alias.toLowerCase()));
}

/** The operator opens a demo alias to guests until `until`, or closes it (`until` null). Audited. */
export async function setDemoInboxOpen(
  op: OperatorDb,
  input: { tenantId: string; alias: string; until: Date | null; at: Date },
): Promise<void> {
  const alias = input.alias.toLowerCase();
  // cross-tenant: not tenant-owned; keyed by the demo alias.
  await unwrap(op)
    .insert(demoInboxes)
    .values({ alias, openUntil: input.until, openedAt: input.until ? input.at : null, updatedAt: input.at })
    .onConflictDoUpdate({
      target: demoInboxes.alias,
      set: { openUntil: input.until, openedAt: input.until ? input.at : null, updatedAt: input.at },
    });
  await writeOperatorAudit(op, {
    tenantId: input.tenantId,
    action: input.until ? 'demo.inbox_opened' : 'demo.inbox_closed',
    summary: input.until
      ? `Demo inbox ${alias} opened to guests until ${input.until.toISOString().slice(11, 16)} UTC`
      : `Demo inbox ${alias} closed to guests`,
    details: { alias, until: input.until?.toISOString() ?? null },
  });
}

/** The operator's extra senders on a demo alias (always allowed; kept through a reset). Audited. */
export async function setDemoExtraSenders(
  op: OperatorDb,
  input: { tenantId: string; alias: string; addresses: string[]; domains: string[]; at: Date },
): Promise<void> {
  const alias = input.alias.toLowerCase();
  const values = { extraAddresses: input.addresses, extraDomains: input.domains, updatedAt: input.at };
  // cross-tenant: not tenant-owned; keyed by the demo alias.
  await unwrap(op)
    .insert(demoInboxes)
    .values({ alias, ...values })
    .onConflictDoUpdate({ target: demoInboxes.alias, set: values });
  await writeOperatorAudit(op, {
    tenantId: input.tenantId,
    action: 'demo.inbox_senders',
    summary: `Demo inbox ${alias}: ${input.addresses.length} extra addresses, ${input.domains.length} domains`,
    details: { alias, addresses: input.addresses, domains: input.domains },
  });
}

/** The latest refused emails to one alias, for the demo inbox card (B282 review: none ends unseen). */
export async function recentRejectionsFor(op: OperatorDb, alias: string, limit = 5) {
  // cross-tenant: not tenant-owned; the operator's view of one demo alias.
  return unwrap(op)
    .select({
      reason: forwardingRejections.reason,
      fromAddress: forwardingRejections.fromAddress,
      subject: forwardingRejections.subject,
      detail: forwardingRejections.detail,
      createdAt: forwardingRejections.createdAt,
    })
    .from(forwardingRejections)
    .where(eq(forwardingRejections.alias, alias.toLowerCase()))
    .orderBy(desc(forwardingRejections.createdAt))
    .limit(limit);
}

/** "Reset demo" forgets who was refused at the demo alias (guests' addresses and subjects; B282 review). */
export async function forgetRejectionsFor(op: OperatorDb | SystemDb, alias: string): Promise<void> {
  // cross-tenant: not tenant-owned; one demo alias's rejected guests.
  await unwrap(op).delete(forwardingRejections).where(eq(forwardingRejections.alias, alias.toLowerCase()));
}
