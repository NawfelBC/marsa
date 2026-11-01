import type { MailboxPurpose } from '@marsa/core/enums';
import { and, asc, eq, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { withAudit, writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type SystemDb, type TenantDb } from '../scope';
import { connections, mailboxes, messages, tenantCrew } from '../schema';

// Mailboxes and their sync state (02 §3.1 step 1, 04 §5 mail.sync): which mailboxes to sync, the
// delta cursor (advanced only after a batch is stored), Graph subscriptions, connection health, and the
// Settings › Connections changes (connect Microsoft 365, add or pause a mailbox).

const MAIL_KINDS = ['outlook', 'gmail'] as const;
type MailKind = (typeof MAIL_KINDS)[number];

/** Every active mailbox of a connected mail connection, across tenants (the 2-minute fallback poll). */
export async function activeMailboxes(system: SystemDb) {
  // cross-tenant: the mail.sync cron fans out to every tenant's mailboxes.
  return unwrap(system)
    .select({ mailboxId: mailboxes.id, tenantId: mailboxes.tenantId, kind: connections.kind })
    .from(mailboxes)
    .innerJoin(connections, eq(connections.id, mailboxes.connectionId))
    .where(
      and(
        eq(mailboxes.isActive, true),
        eq(connections.status, 'connected'),
        inArray(connections.kind, [...MAIL_KINDS]),
      ),
    );
}

/** Shown on emails stored while the Operations Coordinator is off; they are processed once it is on. */
export const CREW_OFF_NOTE =
  'The Operations Coordinator is switched off: this email waits until it is switched on';

/**
 * Inbound messages still `new` after `before` that no job will pick up (a sync interrupted between
 * storing and queueing, a coordinator switched back on, B52), oldest first. Messages waiting for the AI
 * after their last retry are left to a person's "Try again".
 */
export async function newMessagesToRetry(system: SystemDb, before: Date, limit = 200) {
  // cross-tenant: recovery covers every tenant.
  const history = sql<boolean>`${messages.source} in ('history', 'upload')`;
  return (
    unwrap(system)
      .select({ id: messages.id, tenantId: messages.tenantId, history })
      .from(messages)
      .leftJoin(
        tenantCrew,
        and(eq(tenantCrew.tenantId, messages.tenantId), eq(tenantCrew.roleKey, 'operations_coordinator')),
      )
      .where(
        and(
          eq(messages.direction, 'inbound'),
          eq(messages.status, 'new'),
          lte(messages.createdAt, before),
          or(isNull(messages.processingError), eq(messages.processingError, CREW_OFF_NOTE)),
          or(isNull(tenantCrew.mode), ne(tenantCrew.mode, 'off')),
        ),
      )
      // Live mail first: during a big import thousands of past emails wait their turn (B215).
      .orderBy(asc(history), asc(messages.createdAt))
      .limit(limit)
  );
}

/** The mailbox a Graph notification is for (the webhook knows only the subscription id). */
export async function mailboxBySubscription(system: SystemDb, subscriptionId: string) {
  // cross-tenant: a webhook arrives before any tenant is known.
  const [row] = await unwrap(system)
    .select({ mailboxId: mailboxes.id, tenantId: mailboxes.tenantId, isActive: mailboxes.isActive })
    .from(mailboxes)
    .where(eq(mailboxes.subscriptionId, subscriptionId))
    .limit(1);
  return row ?? null;
}

/** Outlook mailboxes whose subscription is missing or expires before `before` (graph.subscriptions_renew). */
export async function mailboxesToRenew(system: SystemDb, before: Date) {
  // cross-tenant: the renewal job covers every tenant.
  return unwrap(system)
    .select({
      mailboxId: mailboxes.id,
      tenantId: mailboxes.tenantId,
      subscriptionId: mailboxes.subscriptionId,
    })
    .from(mailboxes)
    .innerJoin(connections, eq(connections.id, mailboxes.connectionId))
    .where(
      and(
        eq(mailboxes.isActive, true),
        eq(connections.status, 'connected'),
        eq(connections.kind, 'outlook'),
        or(isNull(mailboxes.subscriptionExpiresAt), lt(mailboxes.subscriptionExpiresAt, before)),
      ),
    );
}

/** A mailbox with its connection, for a sync run. */
export async function mailboxForSync(scope: TenantDb, mailboxId: string) {
  const [row] = await unwrap(scope)
    .select({ mailbox: mailboxes, connection: connections })
    .from(mailboxes)
    .innerJoin(connections, eq(connections.id, mailboxes.connectionId))
    .where(tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.id, mailboxId)))
    .limit(1);
  return row ?? null;
}

/** A stored batch: the cursor moves on and both the mailbox and its connection are healthy. */
export async function saveSyncResult(
  scope: TenantDb,
  mailboxId: string,
  input: { cursor: string; at: Date },
) {
  const [box] = await unwrap(scope)
    .update(mailboxes)
    .set({ syncCursor: input.cursor, lastSyncAt: input.at, lastError: null })
    .where(tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.id, mailboxId)))
    .returning({ connectionId: mailboxes.connectionId });
  if (!box) return;
  await unwrap(scope)
    .update(connections)
    .set({ lastSyncAt: input.at, lastError: null, updatedAt: input.at })
    .where(tenantWhere(scope, connections.tenantId, eq(connections.id, box.connectionId)));
}

/**
 * A failed sync. A broken connection (revoked consent, expired secret, edge case 14) turns the connection
 * to `error`; the result says whether it was healthy before, so people are told once, not every 2 minutes.
 */
export async function markSyncError(
  scope: TenantDb,
  mailboxId: string,
  input: { message: string; connectionBroken: boolean; at: Date },
): Promise<{ newlyBroken: boolean; connectionName: string | null }> {
  const message = input.message.slice(0, 500);
  const [box] = await unwrap(scope)
    .update(mailboxes)
    .set({ lastError: message })
    .where(tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.id, mailboxId)))
    .returning({ connectionId: mailboxes.connectionId });
  if (!box || !input.connectionBroken) return { newlyBroken: false, connectionName: null };
  const [before] = await unwrap(scope)
    .select({ status: connections.status, name: connections.displayName })
    .from(connections)
    .where(tenantWhere(scope, connections.tenantId, eq(connections.id, box.connectionId)))
    .limit(1);
  await unwrap(scope)
    .update(connections)
    .set({ status: 'error', lastError: message, updatedAt: input.at })
    .where(tenantWhere(scope, connections.tenantId, eq(connections.id, box.connectionId)));
  return { newlyBroken: before?.status === 'connected', connectionName: before?.name ?? null };
}

/** A full resync starts over (an expired delta token); stored messages are not duplicated. */
export async function resetCursor(scope: TenantDb, mailboxId: string) {
  await unwrap(scope)
    .update(mailboxes)
    .set({ syncCursor: null })
    .where(tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.id, mailboxId)));
}

export async function saveSubscription(
  scope: TenantDb,
  mailboxId: string,
  input: { subscriptionId: string | null; expiresAt: Date | null },
) {
  await unwrap(scope)
    .update(mailboxes)
    .set({ subscriptionId: input.subscriptionId, subscriptionExpiresAt: input.expiresAt })
    .where(tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.id, mailboxId)));
}

// ---------- Settings › Connections ----------

/** Mail connections with their mailboxes, for Settings › Connections (the demo mailbox too, 09 §1.1, never synced). */
export async function listMailConnections(scope: TenantDb) {
  const conns = await unwrap(scope)
    .select({
      id: connections.id,
      kind: connections.kind,
      status: connections.status,
      displayName: connections.displayName,
      lastSyncAt: connections.lastSyncAt,
      lastError: connections.lastError,
    })
    .from(connections)
    .where(
      tenantWhere(scope, connections.tenantId, inArray(connections.kind, [...MAIL_KINDS, 'demo_email'])),
    );
  const boxes = conns.length
    ? await unwrap(scope)
        .select({
          id: mailboxes.id,
          connectionId: mailboxes.connectionId,
          address: mailboxes.address,
          purpose: mailboxes.purpose,
          isActive: mailboxes.isActive,
          lastSyncAt: mailboxes.lastSyncAt,
          lastError: mailboxes.lastError,
          subscribed: sql<boolean>`${mailboxes.subscriptionId} is not null`,
        })
        .from(mailboxes)
        .where(
          tenantWhere(
            scope,
            mailboxes.tenantId,
            inArray(
              mailboxes.connectionId,
              conns.map((c) => c.id),
            ),
          ),
        )
        .orderBy(mailboxes.address)
    : [];
  return conns.map((c) => ({ ...c, mailboxes: boxes.filter((b) => b.connectionId === c.id) }));
}

export type ConnectResult = { ok: true; id: string } | { ok: false; reason: 'taken' };

const isUniqueViolation = (e: unknown): boolean => {
  const err = e as { code?: unknown; cause?: { code?: unknown } } | null;
  return err?.code === '23505' || err?.cause?.code === '23505';
};

/**
 * Microsoft 365 connected for the directory a verified sign-in proved (B52): one Outlook connection per
 * tenant, keyed by the client's directory id, and one tenant per directory (a unique index refuses a
 * second tenant, `taken`). The directory's verified domains bound the mailboxes that may be added.
 * Reconnecting the same directory heals an `error` connection.
 */
export async function connectMicrosoft(
  scope: TenantDb,
  input: { directoryId: string; displayName: string; verifiedDomains: string[]; at: Date },
): Promise<ConnectResult> {
  const config = {
    directoryId: input.directoryId,
    verifiedDomains: [...new Set(input.verifiedDomains.map((d) => d.toLowerCase()))],
  };
  try {
    const id = await withAudit(
      scope,
      (connectionId: string) => ({
        action: 'connection.connected',
        summary: `Connected ${input.displayName}`,
        subjectType: 'connection',
        subjectId: connectionId,
        details: { kind: 'outlook', ...config },
      }),
      async (tx) => {
        const [existing] = await unwrap(tx)
          .select({ id: connections.id })
          .from(connections)
          .where(tenantWhere(tx, connections.tenantId, eq(connections.kind, 'outlook')))
          .limit(1);
        if (existing) {
          await unwrap(tx)
            .update(connections)
            .set({
              status: 'connected',
              lastError: null,
              config,
              displayName: input.displayName,
              updatedAt: input.at,
            })
            .where(tenantWhere(tx, connections.tenantId, eq(connections.id, existing.id)));
          return existing.id;
        }
        const [row] = await unwrap(tx)
          .insert(connections)
          .values({
            tenantId: tx.tenantId,
            kind: 'outlook',
            status: 'connected',
            displayName: input.displayName,
            config,
          })
          .returning({ id: connections.id });
        return row!.id;
      },
    );
    return { ok: true, id };
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, reason: 'taken' };
    throw e;
  }
}

export type AddMailboxResult =
  { ok: true; id: string } | { ok: false; reason: 'no_connection' | 'duplicate' | 'domain' };

/**
 * Adds a mailbox to read. On Microsoft 365 the address must be on one of the directory's verified
 * domains (B52): an owner cannot point Marsa at a mailbox of another company.
 */
export async function addMailbox(
  scope: TenantDb,
  input: { kind: MailKind; address: string; purpose: MailboxPurpose },
): Promise<AddMailboxResult> {
  const address = input.address.trim().toLowerCase();
  return inTransaction(scope, async (tx): Promise<AddMailboxResult> => {
    const [conn] = await unwrap(tx)
      .select({ id: connections.id, config: connections.config })
      .from(connections)
      .where(tenantWhere(tx, connections.tenantId, eq(connections.kind, input.kind)))
      .limit(1);
    if (!conn) return { ok: false, reason: 'no_connection' };
    if (input.kind === 'outlook') {
      const domains = Array.isArray(conn.config.verifiedDomains)
        ? (conn.config.verifiedDomains as unknown[])
        : [];
      if (!domains.includes(address.split('@')[1] ?? '')) return { ok: false, reason: 'domain' };
    }
    const [row] = await unwrap(tx)
      .insert(mailboxes)
      .values({ tenantId: tx.tenantId, connectionId: conn.id, address, purpose: input.purpose })
      .onConflictDoNothing()
      .returning({ id: mailboxes.id });
    if (!row) return { ok: false, reason: 'duplicate' };
    await writeAudit(tx, {
      action: 'mailbox.added',
      summary: `Added the mailbox ${address} (${input.purpose})`,
      subjectType: 'mailbox',
      subjectId: row.id,
    });
    return { ok: true, id: row.id };
  });
}

/** Pause or resume syncing a mailbox (stored messages stay). */
export async function setMailboxActive(
  scope: TenantDb,
  mailboxId: string,
  active: boolean,
): Promise<boolean> {
  return withAudit(
    scope,
    {
      action: active ? 'mailbox.resumed' : 'mailbox.paused',
      summary: active ? 'Resumed a mailbox' : 'Paused a mailbox',
      subjectType: 'mailbox',
      subjectId: mailboxId,
    },
    async (tx) => {
      const rows = await unwrap(tx)
        .update(mailboxes)
        .set({ isActive: active })
        .where(tenantWhere(tx, mailboxes.tenantId, eq(mailboxes.id, mailboxId)))
        .returning({ id: mailboxes.id });
      return rows.length > 0;
    },
  );
}
