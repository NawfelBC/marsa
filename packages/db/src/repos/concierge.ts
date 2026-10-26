import { responsibleParty } from '@marsa/core/chases';
import { phoneKey, type ShipmentDocument } from '@marsa/core/concierge';
import type { DocType, ShipmentDirection } from '@marsa/core/enums';
import { and, desc, eq, gt, inArray, isNotNull, isNull, notInArray, or, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  contacts,
  documentRequirements,
  documents,
  files,
  messages,
  organizations,
  shipmentEvents,
  shipments,
} from '../schema';

// The Customer Service Officer's data (02 §3.9): who a WhatsApp number is, the shipments that sender
// may see (customer, shipper or consignee) with what they still have to send, the conversation not yet
// answered, opt-outs, and the 24-hour window the executor checks.

/** The last 7 digits, to narrow the contacts a number could be before comparing them properly. */
const tail = (phone: string) => phone.replace(/\D/g, '').slice(-7);

/**
 * The contact behind a WhatsApp number (its WhatsApp or phone number, however written: local "050…",
 * "00971…", "+971 …"; core `phoneKey`). A number shared by contacts of two organisations is nobody's:
 * the sender is treated as unknown, so no shipment data reaches the wrong company.
 */
export async function senderByPhone(scope: TenantDb, phone: string, callingCode = '971') {
  const key = phoneKey(phone, callingCode);
  if (!key) return null;
  const rows = await unwrap(scope)
    .select({
      contactId: contacts.id,
      contactName: contacts.name,
      optedOutAt: contacts.optedOutAt,
      isPrimary: contacts.isPrimary,
      whatsappPhone: contacts.whatsappPhone,
      phone: contacts.phone,
      organizationId: organizations.id,
      organizationName: organizations.name,
      preferredLanguage: organizations.preferredLanguage,
    })
    .from(contacts)
    .innerJoin(
      organizations,
      and(eq(organizations.id, contacts.organizationId), eq(organizations.tenantId, contacts.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        contacts.tenantId,
        isNull(organizations.archivedAt),
        or(
          sql`right(regexp_replace(coalesce(${contacts.whatsappPhone}, ''), '\\D', '', 'g'), 7) = ${tail(phone)}`,
          sql`right(regexp_replace(coalesce(${contacts.phone}, ''), '\\D', '', 'g'), 7) = ${tail(phone)}`,
        ),
      ),
    )
    .limit(50);
  const matches = rows.filter(
    (r) => phoneKey(r.whatsappPhone, callingCode) === key || phoneKey(r.phone, callingCode) === key,
  );
  if (new Set(matches.map((m) => m.organizationId)).size !== 1) return null;
  // The contact whose WhatsApp number it is, then the main contact.
  const best = [...matches].sort(
    (a, b) =>
      Number(phoneKey(b.whatsappPhone, callingCode) === key) -
        Number(phoneKey(a.whatsappPhone, callingCode) === key) || Number(b.isPrimary) - Number(a.isPrimary),
  )[0]!;
  const { isPrimary: _p, whatsappPhone: _w, phone: _ph, ...sender } = best;
  return sender;
}

/**
 * "Stop" (02 §3.9 edge case): every contact with that number is opted out (never messaged proactively
 * again, on any channel), and replies still waiting for approval to that number are withdrawn.
 */
export async function optOut(
  scope: TenantDb,
  phone: string,
  now: Date,
  callingCode = '971',
): Promise<number> {
  const key = phoneKey(phone, callingCode);
  if (!key) return 0;
  const db = unwrap(scope);
  const candidates = await db
    .select({ id: contacts.id, whatsappPhone: contacts.whatsappPhone, phone: contacts.phone })
    .from(contacts)
    .where(
      tenantWhere(
        scope,
        contacts.tenantId,
        or(
          sql`right(regexp_replace(coalesce(${contacts.whatsappPhone}, ''), '\\D', '', 'g'), 7) = ${tail(phone)}`,
          sql`right(regexp_replace(coalesce(${contacts.phone}, ''), '\\D', '', 'g'), 7) = ${tail(phone)}`,
        ),
      ),
    );
  const ids = candidates
    .filter((c) => phoneKey(c.whatsappPhone, callingCode) === key || phoneKey(c.phone, callingCode) === key)
    .map((c) => c.id);
  if (ids.length) {
    await db
      .update(contacts)
      .set({ optedOutAt: now })
      .where(tenantWhere(scope, contacts.tenantId, inArray(contacts.id, ids)));
  }
  const withdrawn = await db
    .update(approvals)
    .set({ status: 'cancelled', decisionNote: 'The customer asked not to be messaged', updatedAt: now })
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_whatsapp'),
        eq(approvals.status, 'pending'),
        sql`regexp_replace(${approvals.payload}->'message'->>'to', '\\D', '', 'g') = ${key}`,
      ),
    )
    .returning({ id: approvals.id });
  return withdrawn.length;
}

/** When the person behind a number opted out, if they did (the executor refuses proactive sends after). */
export async function optedOutAt(scope: TenantDb, phone: string, callingCode = '971'): Promise<Date | null> {
  const key = phoneKey(phone, callingCode);
  if (!key) return null;
  const rows = await unwrap(scope)
    .select({ at: contacts.optedOutAt, whatsappPhone: contacts.whatsappPhone, phone: contacts.phone })
    .from(contacts)
    .where(
      tenantWhere(
        scope,
        contacts.tenantId,
        isNotNull(contacts.optedOutAt),
        or(
          sql`right(regexp_replace(coalesce(${contacts.whatsappPhone}, ''), '\\D', '', 'g'), 7) = ${tail(phone)}`,
          sql`right(regexp_replace(coalesce(${contacts.phone}, ''), '\\D', '', 'g'), 7) = ${tail(phone)}`,
        ),
      ),
    );
  const times = rows
    .filter((c) => phoneKey(c.whatsappPhone, callingCode) === key || phoneKey(c.phone, callingCode) === key)
    .map((c) => c.at!);
  return times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null;
}

/**
 * Every shipment an organisation may hear about (customer, shipper or consignee; open or closed), for
 * the authorisation check: a ref in a message is theirs or it is not, whatever its stage (02 §3.9 step 3).
 */
export async function partyShipmentRefs(scope: TenantDb, organizationId: string) {
  return unwrap(scope)
    .select({
      id: shipments.id,
      ref: shipments.ref,
      customerId: shipments.customerId,
      stage: shipments.stage,
      assignedUserId: shipments.assignedUserId,
    })
    .from(shipments)
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        or(
          eq(shipments.customerId, organizationId),
          eq(shipments.shipperId, organizationId),
          eq(shipments.consigneeId, organizationId),
        ),
      ),
    );
}

export interface PartyShipment {
  id: string;
  ref: string;
  originName: string | null;
  destinationName: string | null;
  mode: string;
  stage: string;
  eta: Date | null;
  ata: Date | null;
  lastEvent: { title: string; at: Date } | null;
  missingFromCustomer: string[];
}

/** The open shipments a sender's organisation is the customer, shipper or consignee of (02 §3.9 step 3). */
export async function partyShipments(scope: TenantDb, organizationId: string): Promise<PartyShipment[]> {
  const db = unwrap(scope);
  const rows = await db
    .select({
      id: shipments.id,
      ref: shipments.ref,
      originName: shipments.originName,
      destinationName: shipments.destinationName,
      mode: shipments.mode,
      direction: shipments.direction,
      stage: shipments.stage,
      eta: shipments.eta,
      ata: shipments.ata,
      customerId: shipments.customerId,
      shipperId: shipments.shipperId,
      partnerAgentId: shipments.partnerAgentId,
    })
    .from(shipments)
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        notInArray(shipments.stage, ['closed', 'cancelled']),
        or(
          eq(shipments.customerId, organizationId),
          eq(shipments.shipperId, organizationId),
          eq(shipments.consigneeId, organizationId),
        ),
      ),
    )
    .orderBy(desc(shipments.createdAt))
    .limit(10);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const events = await db
    .select({
      shipmentId: shipmentEvents.shipmentId,
      title: shipmentEvents.title,
      at: shipmentEvents.occurredAt,
    })
    .from(shipmentEvents)
    .where(tenantWhere(scope, shipmentEvents.tenantId, inArray(shipmentEvents.shipmentId, ids)))
    .orderBy(desc(shipmentEvents.occurredAt));
  const missing = await db
    .select({
      shipmentId: documentRequirements.shipmentId,
      docType: documentRequirements.docType,
      label: documentRequirements.label,
    })
    .from(documentRequirements)
    .where(
      tenantWhere(
        scope,
        documentRequirements.tenantId,
        inArray(documentRequirements.shipmentId, ids),
        eq(documentRequirements.status, 'missing'),
      ),
    );
  return rows.map((r) => {
    const last = events.find((e) => e.shipmentId === r.id);
    // What this sender has to send: the shipper's papers when they are the shipper (the customer of an export).
    const isShipper =
      r.shipperId === organizationId || (r.customerId === organizationId && r.direction === 'export');
    return {
      id: r.id,
      ref: r.ref,
      originName: r.originName,
      destinationName: r.destinationName,
      mode: r.mode,
      stage: r.stage,
      eta: r.eta,
      ata: r.ata,
      lastEvent: last ? { title: last.title, at: last.at } : null,
      missingFromCustomer: isShipper
        ? missing
            .filter(
              (m) =>
                m.shipmentId === r.id &&
                responsibleParty(
                  m.docType as DocType,
                  r.direction as ShipmentDirection,
                  r.partnerAgentId !== null,
                ) === 'shipper',
            )
            .map((m) => m.label)
        : [],
    };
  });
}

/**
 * The messages from a number not yet answered: inbound since our last reply to it, oldest first (a burst
 * is answered once).
 */
export async function unanswered(scope: TenantDb, phone: string) {
  const db = unwrap(scope);
  const [lastOut] = await db
    .select({ at: sql<Date>`coalesce(${messages.sentAt}, ${messages.createdAt})` })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.channel, 'whatsapp'),
        eq(messages.direction, 'outbound'),
        sql`${phone} = any(${messages.to})`,
      ),
    )
    .orderBy(desc(sql`coalesce(${messages.sentAt}, ${messages.createdAt})`))
    .limit(1);
  return db
    .select({
      id: messages.id,
      text: messages.bodyText,
      at: messages.receivedAt,
      createdAt: messages.createdAt,
      state: messages.conversationState,
    })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.channel, 'whatsapp'),
        eq(messages.direction, 'inbound'),
        eq(messages.fromAddress, phone),
        // Not yet taken up by the assistant: a burst answered while its draft waits for approval is done.
        isNull(messages.conversationState),
        lastOut ? gt(messages.receivedAt, new Date(lastOut.at)) : undefined,
      ),
    )
    .orderBy(messages.receivedAt);
}

/** The sender, once known, on the messages (the Pricing Officer and the customer page find them). */
export async function linkSender(
  scope: TenantDb,
  messageIds: string[],
  sender: { organizationId: string; contactId: string },
): Promise<void> {
  if (messageIds.length === 0) return;
  await unwrap(scope)
    .update(messages)
    .set({ organizationId: sender.organizationId, contactId: sender.contactId })
    .where(tenantWhere(scope, messages.tenantId, inArray(messages.id, messageIds)));
}

/** Conversation state on the messages a reply covers: `needs_review` when a person takes over. */
export async function setConversationState(
  scope: TenantDb,
  messageIds: string[],
  state: 'open' | 'needs_review' | 'handed_over' | 'closed',
): Promise<void> {
  if (messageIds.length === 0) return;
  await unwrap(scope)
    .update(messages)
    .set({ conversationState: state, status: 'processed' })
    .where(tenantWhere(scope, messages.tenantId, inArray(messages.id, messageIds)));
}

/** The customer's last WhatsApp message: free text only within 24 hours of it (02 §3.9 step 7). */
export async function lastInboundAt(scope: TenantDb, phone: string): Promise<Date | null> {
  const [row] = await unwrap(scope)
    .select({ at: messages.receivedAt })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.channel, 'whatsapp'),
        eq(messages.direction, 'inbound'),
        eq(messages.fromAddress, phone),
      ),
    )
    .orderBy(desc(messages.receivedAt))
    .limit(1);
  return row?.at ?? null;
}

/** WhatsApp chats answered or handed over since a time: the crew card's "Chats today" (02 §2.10). */
export async function chatsSince(
  scope: TenantDb,
  since: Date,
): Promise<{ chats: number; handedOver: number }> {
  const [row] = await unwrap(scope)
    .select({
      chats: sql<number>`count(distinct ${messages.fromAddress})::int`,
      handedOver: sql<number>`count(distinct ${messages.fromAddress}) filter (where ${messages.conversationState} in ('needs_review', 'handed_over'))::int`,
    })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.channel, 'whatsapp'),
        eq(messages.direction, 'inbound'),
        sql`${messages.receivedAt} >= ${since}`,
        sql`${messages.conversationState} is not null`,
      ),
    );
  return { chats: row?.chats ?? 0, handedOver: row?.handedOver ?? 0 };
}

/** A shipment's documents with their files, for copies (02 §3.9 step 3: code picks what may go). */
export async function shipmentDocuments(scope: TenantDb, shipmentId: string): Promise<ShipmentDocument[]> {
  const rows = await unwrap(scope)
    .select({
      docType: documents.docType,
      isDraft: documents.isDraft,
      supersededById: documents.supersededById,
      fileId: documents.fileId,
      filename: files.filename,
      createdAt: documents.createdAt,
      onFile: sql<number>`(select count(*)::int from documents o where o.tenant_id = ${documents.tenantId} and o.file_id = ${documents.fileId})`,
    })
    .from(documents)
    .innerJoin(files, and(eq(files.id, documents.fileId), eq(files.tenantId, documents.tenantId)))
    .where(tenantWhere(scope, documents.tenantId, eq(documents.shipmentId, shipmentId)));
  return rows.map((r) => ({
    docType: r.docType,
    isDraft: r.isDraft,
    superseded: r.supersededById !== null,
    fileId: r.fileId,
    filename: r.filename,
    soleOnFile: r.onFile === 1,
    createdAt: r.createdAt,
  }));
}

/** The files that came with the messages a reply covers (photos, documents, voice notes). */
export async function filesOfMessages(scope: TenantDb, messageIds: string[]) {
  if (messageIds.length === 0) return [];
  return unwrap(scope)
    .select({ id: files.id, messageId: files.messageId, filename: files.filename, mimeType: files.mimeType })
    .from(files)
    .where(tenantWhere(scope, files.tenantId, inArray(files.messageId, messageIds)));
}

/** Customers' contacts with a WhatsApp number, for the demo simulator's contact picker (09 §3.8). */
export async function customerContacts(scope: TenantDb, limit = 12) {
  return unwrap(scope)
    .select({
      name: contacts.name,
      whatsappPhone: contacts.whatsappPhone,
      organizationName: organizations.name,
    })
    .from(contacts)
    .innerJoin(
      organizations,
      and(eq(organizations.id, contacts.organizationId), eq(organizations.tenantId, contacts.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        contacts.tenantId,
        isNull(organizations.archivedAt),
        sql`${contacts.whatsappPhone} is not null`,
        sql`'customer' = any(${organizations.roles})`,
      ),
    )
    .orderBy(desc(contacts.isPrimary), organizations.name)
    .limit(limit);
}

/**
 * Off-topic chats from a number since a time (drafts the assistant marked "other"): after 3 the
 * assistant stops answering and staff are told once (02 §3.9 edge case: spam or abuse).
 */
export async function offTopicSince(scope: TenantDb, phone: string, since: Date, callingCode = '971') {
  const key = phoneKey(phone, callingCode);
  if (!key) return 0;
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_whatsapp'),
        eq(approvals.crewRoleKey, 'customer_service_officer'),
        sql`${approvals.evidence}->>'intent' = 'other'`,
        sql`regexp_replace(${approvals.payload}->'message'->>'to', '\\D', '', 'g') = ${key}`,
        sql`${approvals.createdAt} >= ${since}`,
      ),
    );
  return row?.n ?? 0;
}

/** Once a person has answered a conversation that needed one, it is handed over (02 §3.9 step 6). */
export async function markHandedOver(scope: TenantDb, phone: string): Promise<void> {
  await unwrap(scope)
    .update(messages)
    .set({ conversationState: 'handed_over' })
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.channel, 'whatsapp'),
        eq(messages.direction, 'inbound'),
        eq(messages.fromAddress, phone),
        eq(messages.conversationState, 'needs_review'),
      ),
    );
}
