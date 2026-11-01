import {
  CHANNELS,
  CONVERSATION_STATES,
  DIRECTIONS_MESSAGE,
  FILE_SOURCES,
  LINK_METHODS,
  MESSAGE_CLASSIFICATIONS,
  MESSAGE_LANGUAGES,
  MESSAGE_SOURCES,
  MESSAGE_STATUSES,
  type Channel,
  type ConversationState,
  type FileSource,
  type LinkMethod,
  type MessageClassification,
  type MessageDirection,
  type MessageLanguage,
  type MessageSource,
  type MessageStatus,
} from '@marsa/core/enums';
import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, ts } from './columns';
import { contacts, organizations } from './parties';
import { imports } from './rate-memory';
import { shipments } from './shipments';
import { connections, mailboxes, tenants, users } from './tenancy';

/** Every inbound and outbound email and WhatsApp message, stored before any processing. */
export const messages = pgTable(
  'messages',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    channel: text().$type<Channel>().notNull(),
    direction: text().$type<MessageDirection>().notNull(),
    mailboxId: uuid().references(() => mailboxes.id),
    connectionId: uuid()
      .notNull()
      .references(() => connections.id),
    externalId: text().notNull(),
    internetMessageId: text(),
    threadExternalId: text(),
    threadId: text(),
    fromAddress: text(),
    fromName: text(),
    to: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    cc: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    subject: text(),
    bodyText: text(),
    bodyHtmlSanitized: text(),
    language: text().$type<MessageLanguage>(),
    receivedAt: ts(),
    sentAt: ts(),
    classification: text().$type<MessageClassification>(),
    classificationConfidence: real(),
    summary: text(),
    organizationId: uuid().references(() => organizations.id),
    contactId: uuid().references(() => contacts.id),
    shipmentId: uuid().references((): AnyPgColumn => shipments.id),
    linkMethod: text().$type<LinkMethod>(),
    linkConfidence: real(),
    status: text().$type<MessageStatus>().notNull().default('new'),
    conversationState: text().$type<ConversationState>(),
    processingError: text(),
    /** The headers the rules read (Auto-Submitted, List-Unsubscribe, In-Reply-To, References, Message-ID). */
    headers: jsonb().$type<Record<string, string>>().notNull().default({}),
    /** Why the Operations Coordinator ignored it (auto-reply, newsletter, sent by Marsa). */
    ignoredReason: text(),
    /** What ingestion could not do (an attachment that could not be downloaded), shown on the email page. */
    ingestNotes: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    rawStorageKey: text(),
    /** Forwarding intake (B102): the client's staff member who forwarded it; `from` is the original sender. */
    forwardedByAddress: text(),
    forwardedByName: text(),
    /** M14: `live` mail reaches the crew; `history` (backfill) and `upload` are read for rate memory only. */
    source: text().$type<MessageSource>().notNull().default('live'),
    /** The history import that stored it. */
    importId: uuid().references((): AnyPgColumn => imports.id),
    /** Past mail only: when rate memory finished with it (ignored, nothing to read, or its prices read). */
    ratesReadAt: ts(),
    aiCallIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: createdAt(),
  },
  (t) => [
    // Webhook and polling may deliver the same message: stored once (02 §3.1 edge case 1).
    uniqueIndex('messages_external_uq').on(t.tenantId, t.connectionId, t.externalId),
    index('messages_tenant_received_idx').on(t.tenantId, t.receivedAt),
    index('messages_shipment_idx').on(t.tenantId, t.shipmentId),
    index('messages_thread_idx').on(t.tenantId, t.threadId),
    index('messages_status_idx').on(t.tenantId, t.status),
    index('messages_source_idx').on(t.tenantId, t.source),
    index('messages_import_idx').on(t.tenantId, t.importId),
    index('messages_subject_trgm').using('gin', sql`${t.subject} gin_trgm_ops`),
    enumCheck('messages_channel_check', t.channel, CHANNELS),
    enumCheck('messages_direction_check', t.direction, DIRECTIONS_MESSAGE),
    enumCheck('messages_language_check', t.language, MESSAGE_LANGUAGES),
    enumCheck('messages_classification_check', t.classification, MESSAGE_CLASSIFICATIONS),
    enumCheck('messages_link_method_check', t.linkMethod, LINK_METHODS),
    enumCheck('messages_status_check', t.status, MESSAGE_STATUSES),
    enumCheck('messages_source_check', t.source, MESSAGE_SOURCES),
    enumCheck('messages_conversation_check', t.conversationState, CONVERSATION_STATES),
  ],
);

/** Stored files, addressed by storage key and served only through the authenticated file route. */
export const files = pgTable(
  'files',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    storageKey: text().notNull(),
    filename: text().notNull(),
    mimeType: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    sha256: text().notNull(),
    pageCount: integer(),
    source: text().$type<FileSource>().notNull(),
    messageId: uuid().references(() => messages.id),
    uploadedBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('files_storage_key_uq').on(t.storageKey),
    // Not unique: the same file may legitimately arrive twice; duplicates are detected by checks.
    index('files_sha_idx').on(t.tenantId, t.sha256),
    index('files_message_idx').on(t.tenantId, t.messageId),
    enumCheck('files_source_check', t.source, FILE_SOURCES),
  ],
);
