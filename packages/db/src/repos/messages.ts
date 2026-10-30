import type { Channel, ConnectionKind } from '@marsa/core/enums';
import { and, desc, eq, gt, inArray, or, sql, type SQL } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { approvals, connections, mailboxes, messages, outboundMessages } from '../schema';
import { MANUAL_REQUEST_PREFIX } from './manual-request';

// Messages written by the demo adapters (email/demo, whatsapp/simulator: 04 §8) and the demo outbox
// (09 §4: what the customer "received"). Real adapters' sent mail returns through mail sync (M5).

/** A tenant's connections of some kinds, oldest first (the adapters' source). */
export async function connectionsOf(scope: TenantDb, kinds: ConnectionKind[]) {
  return unwrap(scope)
    .select()
    .from(connections)
    .where(tenantWhere(scope, connections.tenantId, inArray(connections.kind, kinds)))
    .orderBy(connections.createdAt);
}

export async function mailboxAddress(scope: TenantDb, mailboxId: string | null): Promise<string | null> {
  if (!mailboxId) return null;
  const [row] = await unwrap(scope)
    .select({ address: mailboxes.address })
    .from(mailboxes)
    .where(tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.id, mailboxId)))
    .limit(1);
  return row?.address ?? null;
}

/**
 * Stores an outbound message once per external id (idempotent: a retry finds the first one).
 */
export async function recordOutboundMessage(
  scope: TenantDb,
  input: {
    connectionId: string;
    channel: Channel;
    externalId: string;
    fromAddress: string | null;
    to: string[];
    cc: string[];
    subject: string | null;
    bodyText: string;
    sentAt: Date;
    shipmentId?: string | null;
    organizationId?: string | null;
    /** Lets a reply to this email inherit its shipment (02 §3.1 step 4). */
    internetMessageId?: string | null;
  },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(messages)
    .values({
      tenantId: scope.tenantId,
      direction: 'outbound',
      status: 'processed',
      shipmentId: input.shipmentId ?? null,
      organizationId: input.organizationId ?? null,
      ...input,
    })
    .onConflictDoNothing({ target: [messages.tenantId, messages.connectionId, messages.externalId] })
    .returning({ id: messages.id });
  if (row) return row.id;
  const [existing] = await unwrap(scope)
    .select({ id: messages.id })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        and(eq(messages.connectionId, input.connectionId), eq(messages.externalId, input.externalId)),
      ),
    )
    .limit(1);
  return existing!.id;
}

/** What the tenant sent, newest first, with the approval that authorised each message (09 §4 outbox). */
export async function outbox(scope: TenantDb, limit = 50, since: Date | null = null) {
  return unwrap(scope)
    .select({
      id: messages.id,
      channel: messages.channel,
      fromAddress: messages.fromAddress,
      to: messages.to,
      cc: messages.cc,
      subject: messages.subject,
      bodyText: messages.bodyText,
      sentAt: messages.sentAt,
      approvalId: outboundMessages.approvalId,
      approvalTitle: approvals.title,
      traceId: approvals.traceId,
    })
    .from(messages)
    .leftJoin(outboundMessages, eq(outboundMessages.messageId, messages.id))
    .leftJoin(approvals, eq(approvals.id, outboundMessages.approvalId))
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        // The clear is stamped in real time, like created_at (sent_at runs on the demo clock).
        // A forwarder's own sent mail read from history (M14) is not something Marsa sent.
        and(
          eq(messages.direction, 'outbound'),
          eq(messages.source, 'live'),
          since ? gt(messages.createdAt, since) : undefined,
        ),
      ),
    )
    .orderBy(desc(messages.sentAt))
    .limit(Math.min(limit, 200));
}

/** The provider's id of a stored message (a reply needs it to stay in the thread). */
export async function externalIdOf(scope: TenantDb, messageId: string | null): Promise<string | null> {
  if (!messageId) return null;
  const [row] = await unwrap(scope)
    .select({ externalId: messages.externalId })
    .from(messages)
    .where(tenantWhere(scope, messages.tenantId, eq(messages.id, messageId)))
    .limit(1);
  // A request typed in by hand has no provider message: the reply goes out as a new email.
  if (!row || row.externalId.startsWith(MANUAL_REQUEST_PREFIX)) return null;
  return row.externalId;
}

export interface WhatsAppLine {
  id: string;
  direction: 'inbound' | 'outbound';
  externalId: string;
  from: string | null;
  to: string[];
  text: string;
  at: Date;
}

/** The latest WhatsApp messages of the tenant's number, newest first (the simulator, 09 §3.8). */
async function whatsappLines(scope: TenantDb, limit: number, filter?: SQL): Promise<WhatsAppLine[]> {
  const at = sql<Date>`coalesce(${messages.sentAt}, ${messages.receivedAt}, ${messages.createdAt})`;
  const rows = await unwrap(scope)
    .select({
      id: messages.id,
      direction: messages.direction,
      externalId: messages.externalId,
      from: messages.fromAddress,
      to: messages.to,
      text: messages.bodyText,
      at,
    })
    .from(messages)
    .where(tenantWhere(scope, messages.tenantId, eq(messages.channel, 'whatsapp'), filter))
    .orderBy(desc(at), desc(messages.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    ...r,
    direction: r.direction === 'inbound' ? 'inbound' : 'outbound',
    text: r.text ?? '',
    at: new Date(r.at),
  }));
}

/** The other party's number of a WhatsApp message. */
function counterpart(line: Pick<WhatsAppLine, 'direction' | 'from' | 'to'>): string | null {
  return line.direction === 'inbound' ? line.from : (line.to[0] ?? null);
}

/** One entry per number the tenant talks to on WhatsApp, the most recent conversation first. */
export async function whatsappConversations(
  scope: TenantDb,
): Promise<Array<{ number: string; last: WhatsAppLine }>> {
  const seen = new Map<string, WhatsAppLine>();
  for (const line of await whatsappLines(scope, 1000)) {
    const number = counterpart(line);
    if (number && !seen.has(number)) seen.set(number, line);
  }
  return [...seen].map(([number, last]) => ({ number, last }));
}

/** A conversation with one number, oldest first (the last `limit` messages). */
export async function whatsappThread(scope: TenantDb, number: string, limit = 200): Promise<WhatsAppLine[]> {
  const lines = await whatsappLines(
    scope,
    limit,
    or(
      and(eq(messages.direction, 'inbound'), eq(messages.fromAddress, number)),
      and(eq(messages.direction, 'outbound'), sql`${number} = any(${messages.to})`),
    ),
  );
  return lines.reverse();
}

/** An inbound message handled outside the email pipeline (an owner's reply to the brief). */
export async function markHandled(scope: TenantDb, id: string, summary: string): Promise<void> {
  await unwrap(scope)
    .update(messages)
    .set({ status: 'processed', classification: 'other', summary })
    .where(tenantWhere(scope, messages.tenantId, eq(messages.id, id)));
}

/** Emails the tenant sent since a moment (02 §4.7: the hourly send rate protects its mailbox reputation). */
export async function outboundEmailsSince(scope: TenantDb, since: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        and(
          eq(messages.direction, 'outbound'),
          eq(messages.channel, 'email'),
          eq(messages.source, 'live'),
          gt(messages.createdAt, since),
        ),
      ),
    );
  return row?.n ?? 0;
}
