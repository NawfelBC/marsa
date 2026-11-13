import type {
  Channel,
  DocType,
  LinkMethod,
  MessageClassification,
  MessageLanguage,
  MessageSource,
  MessageStatus,
  QuoteStatus,
  SupplierInvoiceStatus,
} from '@marsa/core/enums';
import { ABOUT_A_SHIPMENT, NOT_ABOUT_A_SHIPMENT } from '@marsa/core/inbound';
import {
  and,
  arrayOverlaps,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { writeAudit } from '../audit';
import { emitInbound } from './live';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  contacts,
  documents,
  files,
  memoryItems,
  messages,
  organizations,
  outboundMessages,
  quotes,
  rateRequests,
  rateResponses,
  shipmentEvents,
  shipments,
  supplierInvoices,
} from '../schema';

// The Operations Coordinator's data (02 §3.1): storing inbound messages once, what processing needs,
// thread and reference lookups, sender identification and the result of processing.

/** Past emails (M14 history imports) are read for rate memory only: never in the inbox, its counts or own-copy checks. */
const LIVE = eq(messages.source, 'live');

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
  /** What ingestion could not do (an attachment that failed to download). */
  ingestNotes?: string[];
  /** Forwarding intake (B102): the staff member who forwarded it; `from*` is the original sender. */
  forwardedByAddress?: string | null;
  forwardedByName?: string | null;
  /** M14: past emails are stored as `history` or `upload`, inbound or outbound (a sent quote). */
  source?: MessageSource;
  direction?: 'inbound' | 'outbound';
  importId?: string | null;
  threadId?: string | null;
}

/** An attachment already put in storage, under a key derived from the message and the file, so a retried sync puts the same key. */
export interface StoredAttachment {
  storageKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export interface StoredMessage {
  id: string;
  created: boolean;
  /** The same email already arrived through another mailbox (cc'd to ops@ and quotes@): kept, ignored. */
  duplicate: boolean;
  /** The stored row's status: a repeat still `new` must be processed (an interrupted sync, B52). */
  status: MessageStatus;
}

/**
 * Stores an inbound message once, with its attachments in the same transaction (unique on tenant,
 * connection, external id: webhook and polling may both deliver it, 02 §3.1 edge case 1). A copy of an
 * email already stored from another mailbox (same Message-ID) is kept for the record but ignored as
 * `duplicate`, so it is processed once. A repeat returns `created: false` and the stored status.
 */
export async function storeInbound(
  scope: TenantDb,
  input: InboundMessageInput,
  attachments: StoredAttachment[] = [],
): Promise<StoredMessage> {
  return inTransaction(scope, async (tx) => {
    let duplicate = false;
    if (input.internetMessageId) {
      // Serialises copies of one email arriving through two mailboxes at the same time.
      await unwrap(tx).execute(
        sql`select pg_advisory_xact_lock(hashtext(${`message:${tx.tenantId}:${input.internetMessageId}`}))`,
      );
      const [first] = await unwrap(tx)
        .select({ id: messages.id })
        .from(messages)
        .where(
          tenantWhere(
            tx,
            messages.tenantId,
            eq(messages.direction, input.direction ?? 'inbound'),
            // A live email is never set aside because a past copy of it was imported first (M14).
            (input.source ?? 'live') === 'live' ? LIVE : undefined,
            eq(messages.internetMessageId, input.internetMessageId),
            or(ne(messages.connectionId, input.connectionId), ne(messages.externalId, input.externalId)),
          ),
        )
        .limit(1);
      duplicate = Boolean(first);
    }
    const [row] = await unwrap(tx)
      .insert(messages)
      .values({
        ...input,
        tenantId: tx.tenantId,
        direction: input.direction ?? 'inbound',
        source: input.source ?? 'live',
        status: duplicate ? 'ignored' : 'new',
        ignoredReason: duplicate ? 'duplicate' : null,
        classification: duplicate ? 'other' : null,
      })
      .onConflictDoNothing({ target: [messages.tenantId, messages.connectionId, messages.externalId] })
      .returning({ id: messages.id, status: messages.status });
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
      // A live inbound message announces itself on the stream (B280); a duplicate or a past email does not.
      if (!duplicate && (input.source ?? 'live') === 'live' && (input.direction ?? 'inbound') === 'inbound')
        await emitInbound(tx, {
          messageId: row.id,
          channel: input.channel === 'whatsapp' ? 'whatsapp' : 'email',
          from: input.fromName ?? input.fromAddress ?? 'Unknown sender',
          subject: input.subject ?? null,
          attachments: attachments.length,
        });
      return { id: row.id, created: true, duplicate, status: row.status };
    }
    const existing = await existingMessage(tx, input.connectionId, input.externalId);
    return {
      id: existing!.id,
      created: false,
      duplicate: existing!.ignoredReason === 'duplicate',
      status: existing!.status,
    };
  });
}

/** A message already stored for this mailbox connection (sync skips downloading its attachments again). */
export async function existingMessage(scope: TenantDb, connectionId: string, externalId: string) {
  const [row] = await unwrap(scope)
    .select({ id: messages.id, status: messages.status, ignoredReason: messages.ignoredReason })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.connectionId, connectionId),
        eq(messages.externalId, externalId),
      ),
    )
    .limit(1);
  return row ?? null;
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
      /** The sender's organization is a party of this shipment (an AI pick of another one is never auto-accepted). */
      ownOrganization: input.organizationId
        ? sql<boolean>`coalesce(${shipments.customerId} = ${input.organizationId} or ${shipments.shipperId} = ${input.organizationId} or ${shipments.consigneeId} = ${input.organizationId}, false)`
        : sql<boolean>`false`,
    })
    .from(shipments)
    .leftJoin(organizations, eq(organizations.id, shipments.customerId))
    .where(tenantWhere(scope, shipments.tenantId, open))
    .orderBy(
      // A bare constant would be read as a column position: without a sender, recency alone orders.
      ...(input.organizationId
        ? [
            sql`case when ${shipments.customerId} = ${input.organizationId} or ${shipments.shipperId} = ${input.organizationId} or ${shipments.consigneeId} = ${input.organizationId} then 0 else 1 end`,
          ]
        : []),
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
        LIVE,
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

/**
 * Writes the outcome; a linked message also gets its timeline events (step 8). With `onlyIfNew` (the
 * pipeline), nothing is written unless the message is still `new`: a person who linked it meanwhile, or
 * a second run of the same job, wins. False when nothing was written. Events are unique per email,
 * shipment and kind (02 §4.5).
 */
export async function applyProcessing(
  scope: TenantDb,
  id: string,
  result: ProcessingResult,
  event?: { title: string; alsoMentioned: string[]; occurredAt: Date },
  options: { onlyIfNew?: boolean } = {},
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(messages)
      .set(result)
      .where(
        tenantWhere(
          tx,
          messages.tenantId,
          eq(messages.id, id),
          options.onlyIfNew ? eq(messages.status, 'new') : undefined,
        ),
      )
      .returning({ id: messages.id });
    if (rows.length === 0) return false;
    if (!event || !result.shipmentId) return true;
    await unwrap(tx)
      .insert(shipmentEvents)
      .values([
        {
          tenantId: tx.tenantId,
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
          tenantId: tx.tenantId,
          shipmentId,
          kind: 'also_mentioned' as const,
          title: `Also mentioned in an email: ${event.title}`,
          actorType: 'crew' as const,
          actorRoleKey: 'operations_coordinator' as const,
          messageId: id,
          occurredAt: event.occurredAt,
        })),
      ])
      .onConflictDoNothing();
    return true;
  });
}

/**
 * Messages waiting for a person, newest first: needs review, failed, and those still waiting for the AI
 * after the last retry (02 §4.8 "Waiting for AI", never hidden).
 */
const reviewWhere = or(
  inArray(messages.status, ['needs_review', 'failed']),
  and(eq(messages.status, 'new'), isNotNull(messages.processingError)),
);

export async function needsReview(scope: TenantDb, limit = 50) {
  return unwrap(scope)
    .select({
      id: messages.id,
      subject: messages.subject,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      summary: messages.summary,
      classification: messages.classification,
      status: messages.status,
      processingError: messages.processingError,
      receivedAt: messages.receivedAt,
      organizationName: organizations.name,
    })
    .from(messages)
    .leftJoin(organizations, eq(organizations.id, messages.organizationId))
    .where(tenantWhere(scope, messages.tenantId, eq(messages.direction, 'inbound'), LIVE, reviewWhere))
    .orderBy(desc(messages.receivedAt))
    .limit(Math.min(limit, 200));
}

/** How many messages wait for a person (Mission Control: "unsure about 2 emails", 06 §8.3). */
export async function needsReviewCount(scope: TenantDb): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(tenantWhere(scope, messages.tenantId, eq(messages.direction, 'inbound'), LIVE, reviewWhere));
  return row?.n ?? 0;
}

/**
 * The inbox's views (design/screens/Inbox, PhoneInbox). Needs a person is the review list above;
 * Unlinked is an email of a shipment kind the crew could not place, or one waiting for a person
 * without a shipment. A person's "not about a shipment" ignores the email, so it is never unlinked.
 */
export type InboxView = 'all' | 'review' | 'linked' | 'unlinked' | 'email' | 'whatsapp';

const unlinkedWhere = and(
  eq(messages.channel, 'email'),
  isNull(messages.shipmentId),
  or(
    reviewWhere,
    and(eq(messages.status, 'processed'), inArray(messages.classification, [...ABOUT_A_SHIPMENT])),
  ),
);

function viewWhere(view: InboxView) {
  switch (view) {
    case 'all':
      return undefined;
    case 'review':
      return reviewWhere;
    case 'linked':
      return isNotNull(messages.shipmentId);
    case 'unlinked':
      return unlinkedWhere;
    case 'email':
    case 'whatsapp':
      return eq(messages.channel, view);
  }
}

/** What the crew did with a message: the quote it drafted, the documents and invoice it read, a reply. */
export interface MessageWork {
  quote: { id: string; number: string; status: QuoteStatus } | null;
  documents: Array<{
    id: string;
    fileId: string;
    docType: DocType;
    isDraft: boolean;
    extracted: Record<string, unknown> | null;
  }>;
  invoice: { id: string; invoiceNumber: string | null; status: SupplierInvoiceStatus } | null;
  /** A WhatsApp message the Customer Service Officer answered: when its reply went out. */
  repliedAt: Date | null;
  /** A supplier's reply to a rate request: the request it answers and the quote it prices. */
  rates: { requestRef: string; quoteNumber: string | null; late: boolean } | null;
}

/** The work behind each message, keyed by message id (one query per kind, whatever the page size). */
export async function messageWork(
  scope: TenantDb,
  items: Array<{ id: string; channel: Channel; fromAddress: string | null; receivedAt: Date | null }>,
): Promise<Map<string, MessageWork>> {
  const ids = items.map((i) => i.id);
  const work = new Map<string, MessageWork>(
    ids.map((id) => [id, { quote: null, documents: [], invoice: null, repliedAt: null, rates: null }]),
  );
  if (ids.length === 0) return work;
  const chats = items.filter((i) => i.channel === 'whatsapp' && i.fromAddress);
  const phones = chats.map((i) => i.fromAddress!);
  // Only replies after the oldest chat message on the page can answer one of them.
  const earliest = chats
    .map((i) => i.receivedAt)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const [quoteRows, docRows, invoiceRows, replyRows, rateRows] = await Promise.all([
    unwrap(scope)
      .select({
        messageId: quotes.requestMessageId,
        id: quotes.id,
        number: quotes.number,
        status: quotes.status,
      })
      .from(quotes)
      .where(tenantWhere(scope, quotes.tenantId, inArray(quotes.requestMessageId, ids)))
      .orderBy(desc(quotes.createdAt)),
    unwrap(scope)
      .select({
        messageId: documents.messageId,
        id: documents.id,
        fileId: documents.fileId,
        docType: documents.docType,
        isDraft: documents.isDraft,
        extracted: documents.extracted,
      })
      .from(documents)
      .where(tenantWhere(scope, documents.tenantId, inArray(documents.messageId, ids)))
      .orderBy(documents.createdAt),
    unwrap(scope)
      .select({
        messageId: files.messageId,
        id: supplierInvoices.id,
        invoiceNumber: supplierInvoices.invoiceNumber,
        status: supplierInvoices.status,
      })
      .from(supplierInvoices)
      .innerJoin(files, eq(files.id, supplierInvoices.fileId))
      .where(tenantWhere(scope, supplierInvoices.tenantId, inArray(files.messageId, ids))),
    phones.length === 0
      ? Promise.resolve([])
      : unwrap(scope)
          .select({ to: messages.to, sentAt: messages.sentAt })
          .from(messages)
          .where(
            tenantWhere(
              scope,
              messages.tenantId,
              eq(messages.channel, 'whatsapp'),
              eq(messages.direction, 'outbound'),
              arrayOverlaps(messages.to, phones),
              earliest ? gte(messages.sentAt, earliest) : undefined,
            ),
          ),
    unwrap(scope)
      .select({
        messageId: rateResponses.messageId,
        requestRef: rateRequests.ref,
        quoteNumber: quotes.number,
        late: rateResponses.late,
      })
      .from(rateResponses)
      .innerJoin(
        rateRequests,
        and(
          eq(rateRequests.tenantId, rateResponses.tenantId),
          eq(rateRequests.id, rateResponses.rateRequestId),
        ),
      )
      .leftJoin(quotes, and(eq(quotes.tenantId, rateRequests.tenantId), eq(quotes.id, rateRequests.quoteId)))
      .where(tenantWhere(scope, rateResponses.tenantId, inArray(rateResponses.messageId, ids)))
      .orderBy(rateResponses.createdAt),
  ]);
  for (const r of rateRows) {
    const w = r.messageId ? work.get(r.messageId) : undefined;
    if (w && !w.rates) w.rates = { requestRef: r.requestRef, quoteNumber: r.quoteNumber, late: r.late };
  }
  for (const q of quoteRows) {
    const w = q.messageId ? work.get(q.messageId) : undefined;
    if (w && !w.quote) w.quote = { id: q.id, number: q.number, status: q.status };
  }
  for (const d of docRows) {
    const w = d.messageId ? work.get(d.messageId) : undefined;
    if (w)
      w.documents.push({
        id: d.id,
        fileId: d.fileId,
        docType: d.docType,
        isDraft: d.isDraft,
        extracted: d.extracted,
      });
  }
  for (const i of invoiceRows) {
    const w = i.messageId ? work.get(i.messageId) : undefined;
    if (w && !w.invoice) w.invoice = { id: i.id, invoiceNumber: i.invoiceNumber, status: i.status };
  }
  for (const item of items) {
    if (item.channel !== 'whatsapp' || !item.fromAddress || !item.receivedAt) continue;
    // The first reply to this number after the message arrived.
    const reply = replyRows
      .filter((r) => r.sentAt && r.sentAt >= item.receivedAt! && r.to.includes(item.fromAddress!))
      .map((r) => r.sentAt!)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    work.get(item.id)!.repliedAt = reply ?? null;
  }
  return work;
}

/** Inbound messages in a view, newest first, one page at a time, with the work behind each. */
export async function listInbox(
  scope: TenantDb,
  options: { view: InboxView; page?: number; pageSize: number },
) {
  const inView = and(eq(messages.direction, 'inbound'), LIVE, viewWhere(options.view));
  const [{ n } = { n: 0 }] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(tenantWhere(scope, messages.tenantId, inView));
  const pageCount = Math.max(1, Math.ceil(n / options.pageSize));
  const page = Math.min(Math.max(1, options.page ?? 1), pageCount);
  const rows = await unwrap(scope)
    .select({
      id: messages.id,
      channel: messages.channel,
      subject: messages.subject,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      preview: sql<string | null>`left(${messages.bodyText}, 200)`,
      classification: messages.classification,
      status: messages.status,
      processingError: messages.processingError,
      ignoredReason: messages.ignoredReason,
      conversationState: messages.conversationState,
      receivedAt: messages.receivedAt,
      linkMethod: messages.linkMethod,
      organizationName: organizations.name,
      shipmentRef: shipments.ref,
      attachments: sql<number>`(select count(*)::int from ${files} where ${files.tenantId} = ${messages.tenantId} and ${files.messageId} = ${messages.id})`,
    })
    .from(messages)
    .leftJoin(organizations, eq(organizations.id, messages.organizationId))
    .leftJoin(shipments, eq(shipments.id, messages.shipmentId))
    .where(tenantWhere(scope, messages.tenantId, inView))
    .orderBy(sql`${messages.receivedAt} desc nulls last`, desc(messages.id))
    .limit(options.pageSize)
    .offset((page - 1) * options.pageSize);
  const work = await messageWork(scope, rows);
  return {
    rows: rows.map((r) => ({ ...r, work: work.get(r.id)! })),
    total: n,
    page,
    pageCount,
    pageSize: options.pageSize,
  };
}

export type InboxRow = Awaited<ReturnType<typeof listInbox>>['rows'][number];

/** The inbox's figures: what waits for a person, what is unlinked, and today's received and linked. */
export async function inboxCounts(scope: TenantDb, options: { since: Date }) {
  const [row] = await unwrap(scope)
    .select({
      review: sql<number>`count(*) filter (where ${reviewWhere})::int`,
      unlinked: sql<number>`count(*) filter (where ${unlinkedWhere})::int`,
      receivedToday: sql<number>`count(*) filter (where ${messages.receivedAt} >= ${options.since})::int`,
      linkedToday: sql<number>`count(*) filter (where ${messages.receivedAt} >= ${options.since} and ${messages.shipmentId} is not null)::int`,
    })
    .from(messages)
    .where(tenantWhere(scope, messages.tenantId, eq(messages.direction, 'inbound'), LIVE));
  return row ?? { review: 0, unlinked: 0, receivedToday: 0, linkedToday: 0 };
}

/** One inbound message for the email page: what it says, its files and where it is linked. */
export async function messageDetail(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select({
      id: messages.id,
      channel: messages.channel,
      conversationState: messages.conversationState,
      subject: messages.subject,
      fromName: messages.fromName,
      forwardedByName: messages.forwardedByName,
      source: messages.source,
      forwardedByAddress: messages.forwardedByAddress,
      fromAddress: messages.fromAddress,
      to: messages.to,
      cc: messages.cc,
      bodyText: messages.bodyText,
      bodyHtmlSanitized: messages.bodyHtmlSanitized,
      receivedAt: messages.receivedAt,
      classification: messages.classification,
      summary: messages.summary,
      language: messages.language,
      status: messages.status,
      ignoredReason: messages.ignoredReason,
      processingError: messages.processingError,
      ingestNotes: messages.ingestNotes,
      linkMethod: messages.linkMethod,
      organizationId: messages.organizationId,
      organizationName: organizations.name,
      shipmentId: messages.shipmentId,
      shipmentRef: shipments.ref,
    })
    .from(messages)
    .leftJoin(organizations, eq(organizations.id, messages.organizationId))
    .leftJoin(shipments, eq(shipments.id, messages.shipmentId))
    .where(tenantWhere(scope, messages.tenantId, eq(messages.id, id), eq(messages.direction, 'inbound')))
    .limit(1);
  if (!row) return null;
  const attachments = await unwrap(scope)
    .select({ id: files.id, filename: files.filename, mimeType: files.mimeType, sizeBytes: files.sizeBytes })
    .from(files)
    .where(tenantWhere(scope, files.tenantId, eq(files.messageId, id)));
  return { ...row, attachments };
}

/**
 * A person decides the email is not about a shipment: it leaves the review list, ignored, so it is not
 * listed as unlinked either.
 */
export async function dismissReview(scope: TenantDb, id: string): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(messages)
      .set({ status: 'ignored', ignoredReason: NOT_ABOUT_A_SHIPMENT, processingError: null })
      .where(tenantWhere(tx, messages.tenantId, eq(messages.id, id), reviewWhere))
      .returning({ subject: messages.subject });
    if (rows.length === 0) return false;
    await cancelLinkApproval(tx, id, 'Sorted by a person: not about a shipment');
    await writeAudit(tx, {
      action: 'message.reviewed',
      summary: `Marked the email “${rows[0]!.subject?.trim() || '(no subject)'}” as not about a shipment`,
      subjectType: 'message',
      subjectId: id,
    });
    return true;
  });
}

/** A pending link question for this email is withdrawn once a person answered it elsewhere (D10). */
async function cancelLinkApproval(tx: TenantDb, messageId: string, note: string) {
  const rows = await unwrap(tx)
    .update(approvals)
    .set({ status: 'cancelled', decisionNote: note, updatedAt: sql`now()` })
    .where(
      tenantWhere(
        tx,
        approvals.tenantId,
        eq(approvals.idempotencyKey, `link_message:${messageId}`),
        eq(approvals.status, 'pending'),
      ),
    )
    .returning({ id: approvals.id, title: approvals.title });
  for (const r of rows) {
    await writeAudit(tx, {
      action: 'approval.cancelled',
      summary: `“${r.title}” was withdrawn: ${note}`,
      subjectType: 'approval',
      subjectId: r.id,
    });
  }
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
      // A past email (M14) is never linked: it is read for rate memory only.
      .where(tenantWhere(tx, messages.tenantId, eq(messages.id, input.messageId), LIVE))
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
      .set({
        shipmentId: shipment.id,
        linkMethod: 'manual',
        linkConfidence: 1,
        status: 'processed',
        // A person linking it overrides an earlier "Not about a shipment".
        ignoredReason: null,
      })
      .where(tenantWhere(tx, messages.tenantId, eq(messages.id, message.id)));
    await cancelLinkApproval(tx, message.id, `Linked by a person to ${shipment.ref}`);
    if (message.shipmentId) {
      // Relinked: the email leaves the wrong shipment's timeline.
      await unwrap(tx)
        .delete(shipmentEvents)
        .where(
          tenantWhere(
            tx,
            shipmentEvents.tenantId,
            eq(shipmentEvents.messageId, message.id),
            eq(shipmentEvents.shipmentId, message.shipmentId),
            eq(shipmentEvents.kind, 'email_linked'),
          ),
        );
    }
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

/**
 * The email a delivery failure returns (02 §3.3): by a Message-ID it quotes, else the latest email sent to
 * the failed address since `since`. Only emails an approval sent count.
 */
export async function bouncedOriginal(
  scope: TenantDb,
  input: { messageIds: string[]; recipients: string[]; since: Date },
): Promise<{ messageId: string; approvalId: string } | null> {
  // The ids in the order given (most telling first), each an exact match sent since `since`.
  for (const id of input.messageIds.slice(0, 10)) {
    const [byId] = await unwrap(scope)
      .select({ messageId: messages.id, approvalId: outboundMessages.approvalId })
      .from(messages)
      .innerJoin(
        outboundMessages,
        and(eq(outboundMessages.messageId, messages.id), eq(outboundMessages.tenantId, messages.tenantId)),
      )
      .where(
        tenantWhere(
          scope,
          messages.tenantId,
          eq(messages.direction, 'outbound'),
          eq(messages.internetMessageId, id),
          gt(messages.createdAt, input.since),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (byId) return byId;
  }
  if (!input.recipients.length) return null;
  const [byAddress] = await unwrap(scope)
    .select({ messageId: messages.id, approvalId: outboundMessages.approvalId })
    .from(messages)
    .innerJoin(
      outboundMessages,
      and(eq(outboundMessages.messageId, messages.id), eq(outboundMessages.tenantId, messages.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.direction, 'outbound'),
        eq(messages.channel, 'email'),
        gt(messages.createdAt, input.since),
        // The address itself, with or without a name ("Ms. Chen <chen@x.com>"), compared exactly.
        sql`exists (select 1 from unnest(${messages.to}) r
          where lower(trim(regexp_replace(r, '^.*<([^>]+)>.*$', '\\1'))) = any (array[${sql.join(
            input.recipients.map((r) => sql`${r.toLowerCase()}`),
            sql`, `,
          )}]))`,
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return byAddress ?? null;
}
