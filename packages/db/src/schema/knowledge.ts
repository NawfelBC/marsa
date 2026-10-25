import {
  KNOWLEDGE_SOURCE_KINDS,
  KNOWLEDGE_SOURCE_STATUSES,
  type KnowledgeSourceKind,
  type KnowledgeSourceStatus,
} from '@marsa/core/enums';
import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, uuid, vector } from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, updatedAt } from './columns';
import { files } from './communication';
import { aiCalls } from './observability';
import { organizations } from './parties';
import { tenants, users } from './tenancy';

/** Embedding dimension of this deployment (EMBED_DIM). Changing it requires a migration and a re-index. */
export const EMBED_DIMENSIONS = 768;

export const knowledgeSources = pgTable(
  'knowledge_sources',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    title: text().notNull(),
    kind: text().$type<KnowledgeSourceKind>().notNull(),
    fileId: uuid().references(() => files.id),
    textContent: text(),
    organizationId: uuid().references(() => organizations.id),
    status: text().$type<KnowledgeSourceStatus>().notNull().default('processing'),
    chunkCount: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('knowledge_sources_tenant_idx').on(t.tenantId, t.status),
    enumCheck('knowledge_sources_kind_check', t.kind, KNOWLEDGE_SOURCE_KINDS),
    enumCheck('knowledge_sources_status_check', t.status, KNOWLEDGE_SOURCE_STATUSES),
  ],
);

export const knowledgeChunks = pgTable(
  'knowledge_chunks',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sourceId: uuid()
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: 'cascade' }),
    ordinal: integer().notNull(),
    content: text().notNull(),
    embedding: vector({ dimensions: EMBED_DIMENSIONS }),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('knowledge_chunks_source_idx').on(t.tenantId, t.sourceId),
    // Tenant-filtered searches use hnsw.iterative_scan (pgvector >= 0.8, D32).
    index('knowledge_chunks_embedding_hnsw').using('hnsw', sql`${t.embedding} vector_cosine_ops`),
  ],
);

export const knowledgeQuestions = pgTable(
  'knowledge_questions',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    question: text().notNull(),
    answer: text().notNull(),
    grounded: boolean().notNull(),
    citedChunkIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    aiCallId: uuid().references(() => aiCalls.id),
    helpful: boolean(),
    createdAt: createdAt(),
  },
  (t) => [index('knowledge_questions_tenant_idx').on(t.tenantId, t.createdAt)],
);
