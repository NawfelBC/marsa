import type { LinkMethod, MessageClassification, MessageLanguage, MessageStatus } from '@marsa/core/enums';
import { and, arrayOverlaps, desc, eq, gte, inArray, isNotNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { contacts, files, memoryItems, messages, organizations, shipmentEvents, shipments } from '../schema';

// The Operations Coordinator's data (02 §3.1): storing inbound messages once, what processing needs,
// thread and reference lookups, sender identification and the result of processing.

export interface InboundMessageInput {
  connectionId: string;
  mailboxId: string | null;
  channel: 'email' | 'whatsapp';
  externalId: string;
  internetMessageId: string | null;
  threadExternalId: string | null;
  fromAddress: string | null;
  fromName: string | null;
  to: string[];
  cc: string[];
  subject: string | null;
  bodyText: string | null;
  bodyHtmlSanitized: string | null;
  receivedAt: Date;
  headers: Record<string, string>;
  rawStorageKey: string | null;
}

/** An attachment already put in storage, under a key derived from the message and the file, so a retried sync puts the same key. */
export interface StoredAttachment {
  storageKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Stores an inbound message once, with its attachments in the same transaction (unique on tenant,
 * connection, external id: webhook and polling may both deliver it, 02 §3.1 edge case 1). `created` is
 * false for a repeat, whose attachments are not written again.
 */
export async function storeInbound(
  scope: TenantDb,
  input: InboundMessageInput,
  attachments: StoredAttachment[] = [],
): Promise<{ id: string; created: boolean }> {
  return inTransaction(scope, async (tx) => {
    const [row] = await unwrap(tx)
      .insert(messages)
      .values({ ...input, tenantId: tx.tenantId, direction: 'inbound', status: 'new' })
      .onConflictDoNothing({ target: [messages.tenantId, messages.connectionId, messages.externalId] })
      .returning({ id: messages.id });
    if (row) {
      if (attachments.length > 0) {
        await unwrap(tx)
          .insert(files)
          .values(
            attachments.map((a) => ({
              ...a,
              tenantId: tx.tenantId,
              messageId: row.id,
              source: input.channel === 'whatsapp' ? ('whatsapp' as const) : ('email_attachment' as const),
            })),
          )
          // A key already written belongs to this message from an earlier, interrupted attempt.
          .onConflictDoNothing({ target: files.storageKey });
      }
      return { id: row.id, created: true };
    }
    const [existing] = await unwrap(tx)
      .select({ id: messages.id })
      .from(messages)
      .where(
        tenantWhere(
          tx,
          messages.tenantId,
          eq(messages.connectionId, input.connectionId),
          eq(messages.externalId, input.externalId),
        ),
      )
      .limit(1);
    return { id: existing!.id, created: false };
  });
}

export async function attachFile(
  scope: TenantDb,
  input: {
    messageId: string;
    storageKey: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    source: 'email_attachment' | 'whatsapp';
  },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(files)
    .values({ ...input, tenantId: scope.tenantId })
    .returning({ id: files.id });
  return row!.id;
}

/** The message with its attachments, for processing. */
export async function getForProcessing(scope: TenantDb, id: string) {
  const [message] = await unwrap(scope)
    .select()
    .from(messages)
    .where(tenantWhere(scope, messages.tenantId, eq(messages.id, id)))
    .limit(1);
  if (!message) return null;
  const attachments = await unwrap(scope)
    .select({ id: files.id, filename: files.filename, mimeType: files.mimeType, sizeBytes: files.sizeBytes })
    .from(files)
    .where(tenantWhere(scope, files.tenantId, eq(files.messageId, id)));
  return { ...message, attachments };
}

/**
 * The shipment an earlier message of the same thread is linked to (02 §3.1 step 4): same Graph
 * conversation, or an In-Reply-To/References id of a stored message.
 */
export async function threadShipment(
  scope: TenantDb,
  input: { messageId: string; threadExternalId: string | null; replyTo: string[] },
): Promise<string | null> {
  const conditions = [
    input.threadExternalId ? eq(messages.threadExternalId, input.threadExternalId) : undefined,
    input.replyTo.length > 0 ? inArray(messages.internetMessageId, input.replyTo) : undefined,
  ].filter((c) => c !== undefined);
  if (conditions.length === 0) return null;
  const [row] = await unwrap(scope)
    .select({ shipmentId: messages.shipmentId })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        ne(messages.id, input.messageId),
        isNotNull(messages.shipmentId),
        or(...conditions),
      ),
    )
    .orderBy(desc(messages.receivedAt))
    .limit(1);
  return row?.shipmentId ?? null;
}

/** Shipments whose stored references equal any of the normalised values, per value. */
export async function shipmentsByReferences(
  scope: TenantDb,
  values: string[],
): Promise<Map<string, string[]>> {
  const unique = [...new Set(values)];
  if (unique.length === 0) return new Map();
  const rows = await unwrap(scope)
    .select({ id: shipments.id, refs: shipments.refsNormalized })
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, arrayOverlaps(shipments.refsNormalized, unique)));
  const out = new Map<string, string[]>();
  for (const value of unique)
    out.set(
      value,
      rows.filter((r) => r.refs.includes(value)).map((r) => r.id),
    );
  return out;
}

/**
 * Open shipments for the AI link fallback (02 §3.1 step 7): the sender organization's first, last 90
 * days, at most 10.
 */
export async function linkCandidates(scope: TenantDb, input: { organizationId: string | null; since: Date }) {
  const open = and(
    notInArray(shipments.stage, ['closed', 'cancelled']),
    gte(shipments.updatedAt, input.since),
  );
  return unwrap(scope)
    .select({
      shipmentId: shipments.id,
      ref: shipments.ref,
      customer: organizations.name,
      originName: shipments.originName,
      destinationName: shipments.destinationName,
      mode: shipments.mode,
      eta: shipments.eta,
      keyRefs: shipments.refsNormalized,
    })
    .from(shipments)
    .leftJoin(organizations, eq(organizations.id, shipments.customerId))
    .where(tenantWhere(scope, shipments.tenantId, open))
    .orderBy(
      input.organizationId
        ? sql`case when ${shipments.customerId} = ${input.organizationId} or ${shipments.shipperId} = ${input.organizationId} or ${shipments.consigneeId} = ${input.organizationId} then 0 else 1 end`
        : sql`0`,
      desc(shipments.updatedAt),
    )
    .limit(10);
}

/**
 * The sender (02 §3.1 step 3): exact email → contact → organization; else the domain → organization,
 * unless it is a free-mail domain (decided by the caller).
 */
export async function findSender(
  scope: TenantDb,
  input: { email: string | null; domain: string | null; domainUsable: boolean },
): Promise<{ organizationId: string | null; contactId: string | null }> {
  if (input.email) {
    const email = input.email.toLowerCase();
    const [contact] = await unwrap(scope)
      .select({ id: contacts.id, organizationId: contacts.organizationId })
      .from(contacts)
      .where(tenantWhere(scope, contacts.tenantId, eq(sql`lower(${contacts.email})`, email)))
      .limit(1);
    if (contact) return { organizationId: contact.organizationId, contactId: contact.id };
    const [byEmail] = await unwrap(scope)
      .select({ id: organizations.id })
      .from(organizations)
      .where(tenantWhere(scope, organizations.tenantId, sql`${email} = any(${organizations.emails})`))
      .limit(1);
    if (byEmail) return { organizationId: byEmail.id, contactId: null };
  }
  if (input.domain && input.domainUsable) {
    const [byDomain] = await unwrap(scope)
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        tenantWhere(
          scope,
          organizations.tenantId,
          or(
            sql`${input.domain} = any(${organizations.emailDomains})`,
            sql`exists (select 1 from unnest(${organizations.emails}) e where lower(split_part(e, '@', 2)) = ${input.domain})`,
          ),
        ),
      )
      .limit(1);
    if (byDomain) return { organizationId: byDomain.id, contactId: null };
  }
  return { organizationId: null, contactId: null };
}

/** Internet message ids of what the tenant sent (rule 2: messages sent by Marsa itself are ignored). */
export async function isOwnMessage(scope: TenantDb, internetMessageId: string | null): Promise<boolean> {
  if (!internetMessageId) return false;
  const [row] = await unwrap(scope)
    .select({ id: messages.id })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.direction, 'outbound'),
        eq(messages.internetMessageId, internetMessageId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export interface ProcessingResult {
  status: MessageStatus;
  ignoredReason?: string | null;
  classification?: MessageClassification | null;
  classificationConfidence?: number | null;
  language?: MessageLanguage | null;
  summary?: string | null;
  organizationId?: string | null;
  contactId?: string | null;
  shipmentId?: string | null;
  linkMethod?: LinkMethod | null;
  linkConfidence?: number | null;
  processingError?: string | null;
  aiCallIds?: string[];
}

/** Writes the outcome; a linked message also gets its timeline event (step 8). Once per message. */
export async function applyProcessing(
  scope: TenantDb,
  id: string,
  result: ProcessingResult,
  event?: { title: string; alsoMentioned: string[]; occurredAt: Date },
): Promise<void> {
  await unwrap(scope)
    .update(messages)
    .set(result)
    .where(tenantWhere(scope, messages.tenantId, eq(messages.id, id)));
  if (!event || !result.shipmentId) return;
  const existing = await unwrap(scope)
    .select({ id: shipmentEvents.id })
    .from(shipmentEvents)
    .where(tenantWhere(scope, shipmentEvents.tenantId, eq(shipmentEvents.messageId, id)))
    .limit(1);
  if (existing.length > 0) return;
  await unwrap(scope)
    .insert(shipmentEvents)
    .values([
      {
        tenantId: scope.tenantId,
        shipmentId: result.shipmentId,
        kind: 'email_linked',
        title: event.title,
        actorType: 'crew',
        actorRoleKey: 'operations_coordinator',
        messageId: id,
        occurredAt: event.occurredAt,
      },
      // An email that also names other shipments leaves an event on them (02 §3.1 edge case 2).
      ...event.alsoMentioned.map((shipmentId) => ({
        tenantId: scope.tenantId,
        shipmentId,
        kind: 'also_mentioned' as const,
        title: `Also mentioned in an email: ${event.title}`,
        actorType: 'crew' as const,
        actorRoleKey: 'operations_coordinator' as const,
        messageId: id,
        occurredAt: event.occurredAt,
      })),
    ]);
}

/** Messages waiting for a person (needs review), newest first. */
export async function needsReview(scope: TenantDb, limit = 50) {
  return unwrap(scope)
    .select({
      id: messages.id,
      subject: messages.subject,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      summary: messages.summary,
      classification: messages.classification,
      receivedAt: messages.receivedAt,
      organizationName: organizations.name,
    })
    .from(messages)
    .leftJoin(organizations, eq(organizations.id, messages.organizationId))
    .where(tenantWhere(scope, messages.tenantId, eq(messages.status, 'needs_review')))
    .orderBy(desc(messages.receivedAt))
    .limit(Math.min(limit, 200));
}

/**
 * A person links (or relinks) an email to a shipment (02 §3.1, needs review). The link becomes a memory
 * example for `message.link_shipment` scoped to the sender's organization (D20), and the shipment's
 * timeline shows it. False when the message or the shipment is not this tenant's.
 */
export async function linkManually(
  scope: TenantDb,
  input: { messageId: string; shipmentId: string; userId: string; now: Date },
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const [message] = await unwrap(tx)
      .select({
        id: messages.id,
        subject: messages.subject,
        fromAddress: messages.fromAddress,
        shipmentId: messages.shipmentId,
        organizationId: messages.organizationId,
        summary: messages.summary,
      })
      .from(messages)
      .where(tenantWhere(tx, messages.tenantId, eq(messages.id, input.messageId)))
      .for('update')
      .limit(1);
    const [shipment] = await unwrap(tx)
      .select({ id: shipments.id, ref: shipments.ref })
      .from(shipments)
      .where(tenantWhere(tx, shipments.tenantId, eq(shipments.id, input.shipmentId)))
      .limit(1);
    if (!message || !shipment) return false;
    if (message.shipmentId === shipment.id) return true;
    await unwrap(tx)
      .update(messages)
      .set({ shipmentId: shipment.id, linkMethod: 'manual', linkConfidence: 1, status: 'processed' })
      .where(tenantWhere(tx, messages.tenantId, eq(messages.id, message.id)));
    const title = message.subject?.trim() || '(no subject)';
    await unwrap(tx).insert(shipmentEvents).values({
      tenantId: tx.tenantId,
      shipmentId: shipment.id,
      kind: 'email_linked',
      title,
      actorType: 'user',
      actorUserId: input.userId,
      messageId: message.id,
      occurredAt: input.now,
    });
    await unwrap(tx)
      .insert(memoryItems)
      .values({
        tenantId: tx.tenantId,
        crewRoleKey: 'operations_coordinator',
        promptKey: 'message.link_shipment',
        kind: 'example',
        title: `Linked “${title}” to ${shipment.ref}`,
        context: { messageId: message.id, subject: message.subject, from: message.fromAddress },
        before: { shipmentId: message.shipmentId },
        after: { shipmentId: shipment.id, ref: shipment.ref },
        scope: message.organizationId ? { organizationId: message.organizationId } : {},
        createdBy: input.userId,
        active: true,
      });
    await writeAudit(tx, {
      action: 'message.linked',
      summary: `Linked the email “${title}” to ${shipment.ref}`,
      subjectType: 'message',
      subjectId: message.id,
      details: { shipmentId: shipment.id, previousShipmentId: message.shipmentId },
    });
    return true;
  });
}

/** How a sync batch turned out: emails linked and distinct shipments touched (the feed entry). */
export async function batchOutcome(
  scope: TenantDb,
  messageIds: string[],
): Promise<{ linked: number; shipments: number }> {
  if (messageIds.length === 0) return { linked: 0, shipments: 0 };
  const rows = await unwrap(scope)
    .select({ shipmentId: messages.shipmentId })
    .from(messages)
    .where(
      tenantWhere(scope, messages.tenantId, inArray(messages.id, messageIds), isNotNull(messages.shipmentId)),
    );
  return { linked: rows.length, shipments: new Set(rows.map((r) => r.shipmentId)).size };
}
