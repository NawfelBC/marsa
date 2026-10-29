import type { KnowledgeSourceKind, KnowledgeSourceStatus } from '@marsa/core/enums';
import { normalizeOrganizationName } from '@marsa/core/names';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  files,
  knowledgeChunks,
  knowledgeQuestions,
  knowledgeSources,
  organizations,
  users,
} from '../schema';

// The Knowledge Officer's data (02 §3.13): the company's sources and their chunks with embeddings, the
// tenant-filtered vector search (HNSW with iterative scan, D32), the customer flags an answer may use,
// and the question log with "was this helpful" and the questions that found no answer.

export type KnowledgeSource = typeof knowledgeSources.$inferSelect;

export async function createSource(
  scope: TenantDb,
  input: {
    title: string;
    kind: KnowledgeSourceKind;
    fileId: string | null;
    textContent: string | null;
    organizationId: string | null;
  },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(knowledgeSources)
    .values({ tenantId: scope.tenantId, ...input })
    .returning({ id: knowledgeSources.id });
  return row!.id;
}

export async function listSources(scope: TenantDb) {
  return unwrap(scope)
    .select({ source: knowledgeSources, organizationName: organizations.name })
    .from(knowledgeSources)
    .leftJoin(
      organizations,
      and(
        eq(organizations.id, knowledgeSources.organizationId),
        eq(organizations.tenantId, knowledgeSources.tenantId),
      ),
    )
    .where(tenantWhere(scope, knowledgeSources.tenantId))
    .orderBy(asc(knowledgeSources.kind), asc(knowledgeSources.title));
}

export async function getSource(scope: TenantDb, id: string): Promise<KnowledgeSource | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(knowledgeSources)
    .where(tenantWhere(scope, knowledgeSources.tenantId, eq(knowledgeSources.id, id)))
    .limit(1);
  return row ?? null;
}

/** One source for its page in Settings › Knowledge: the customer it is about and the uploaded file. */
export async function sourceDetail(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select({
      source: knowledgeSources,
      organizationName: organizations.name,
      filename: files.filename,
    })
    .from(knowledgeSources)
    .leftJoin(
      organizations,
      and(
        eq(organizations.id, knowledgeSources.organizationId),
        eq(organizations.tenantId, knowledgeSources.tenantId),
      ),
    )
    .leftJoin(
      files,
      and(eq(files.id, knowledgeSources.fileId), eq(files.tenantId, knowledgeSources.tenantId)),
    )
    .where(tenantWhere(scope, knowledgeSources.tenantId, eq(knowledgeSources.id, id)))
    .limit(1);
  return row ?? null;
}

/**
 * A source's parts in reading order, as the Knowledge Officer searches them. A source may have 2,000
 * parts, so the page asks for the first few.
 */
export async function sourceChunks(scope: TenantDb, sourceId: string, limit = 100) {
  return unwrap(scope)
    .select({ id: knowledgeChunks.id, ordinal: knowledgeChunks.ordinal, content: knowledgeChunks.content })
    .from(knowledgeChunks)
    .where(tenantWhere(scope, knowledgeChunks.tenantId, eq(knowledgeChunks.sourceId, sourceId)))
    .orderBy(asc(knowledgeChunks.ordinal))
    .limit(limit);
}

export async function setSourceStatus(
  scope: TenantDb,
  id: string,
  input: { status: KnowledgeSourceStatus; chunkCount?: number; now: Date },
): Promise<void> {
  await unwrap(scope)
    .update(knowledgeSources)
    .set({
      status: input.status,
      ...(input.chunkCount !== undefined ? { chunkCount: input.chunkCount } : {}),
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, knowledgeSources.tenantId, eq(knowledgeSources.id, id)));
}

/** A source's chunks, replaced as a whole (a source edited or read again never keeps stale chunks). */
export async function replaceChunks(
  scope: TenantDb,
  sourceId: string,
  chunks: Array<{ ordinal: number; content: string; embedding: number[]; metadata: Record<string, unknown> }>,
): Promise<void> {
  await inTransaction(scope, async (tx) => {
    const db = unwrap(tx);
    await db
      .delete(knowledgeChunks)
      .where(tenantWhere(tx, knowledgeChunks.tenantId, eq(knowledgeChunks.sourceId, sourceId)));
    for (let i = 0; i < chunks.length; i += 200)
      await db
        .insert(knowledgeChunks)
        .values(chunks.slice(i, i + 200).map((c) => ({ ...c, tenantId: tx.tenantId, sourceId })));
  });
}

/** A deleted source takes its chunks with it; past answers keep their text ("source removed"). */
export async function deleteSource(scope: TenantDb, id: string): Promise<boolean> {
  const rows = await unwrap(scope)
    .delete(knowledgeSources)
    .where(tenantWhere(scope, knowledgeSources.tenantId, eq(knowledgeSources.id, id)))
    .returning({ id: knowledgeSources.id });
  return rows.length > 0;
}

export interface ChunkHit {
  id: string;
  sourceId: string;
  title: string;
  kind: KnowledgeSourceKind;
  organizationId: string | null;
  content: string;
  updatedAt: Date;
  similarity: number;
}

/**
 * The nearest chunks of this tenant by cosine similarity (02 §3.13 step 2). The HNSW index is searched
 * with `hnsw.iterative_scan` so the tenant filter still returns `limit` rows when other tenants' chunks
 * are nearer (D32).
 */
export async function searchChunks(
  scope: TenantDb,
  input: { embedding: number[]; limit: number },
): Promise<ChunkHit[]> {
  const vector = `[${input.embedding.join(',')}]`;
  return inTransaction(scope, async (tx) => {
    const db = unwrap(tx);
    await db.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
    await db.execute(sql`set local hnsw.ef_search = 100`);
    const rows = await db
      .select({
        id: knowledgeChunks.id,
        sourceId: knowledgeChunks.sourceId,
        title: knowledgeSources.title,
        kind: knowledgeSources.kind,
        organizationId: knowledgeSources.organizationId,
        content: knowledgeChunks.content,
        updatedAt: knowledgeSources.updatedAt,
        similarity: sql<number>`1 - (${knowledgeChunks.embedding} <=> ${vector}::vector)`,
      })
      .from(knowledgeChunks)
      .innerJoin(
        knowledgeSources,
        and(
          eq(knowledgeSources.id, knowledgeChunks.sourceId),
          eq(knowledgeSources.tenantId, knowledgeChunks.tenantId),
        ),
      )
      .where(
        tenantWhere(
          tx,
          knowledgeChunks.tenantId,
          eq(knowledgeSources.status, 'ready'),
          sql`${knowledgeChunks.embedding} is not null`,
        ),
      )
      .orderBy(sql`${knowledgeChunks.embedding} <=> ${vector}::vector`)
      .limit(input.limit);
    return rows.map((r) => ({ ...r, similarity: Number(r.similarity) }));
  });
}

/** Chunks by id for an answer's citation chips; a removed source's chunk is simply missing. */
export async function chunksByIds(scope: TenantDb, ids: string[]) {
  if (ids.length === 0) return [];
  return unwrap(scope)
    .select({
      id: knowledgeChunks.id,
      content: knowledgeChunks.content,
      title: knowledgeSources.title,
      kind: knowledgeSources.kind,
      sourceId: knowledgeSources.id,
    })
    .from(knowledgeChunks)
    .innerJoin(
      knowledgeSources,
      and(
        eq(knowledgeSources.id, knowledgeChunks.sourceId),
        eq(knowledgeSources.tenantId, knowledgeChunks.tenantId),
      ),
    )
    .where(tenantWhere(scope, knowledgeChunks.tenantId, inArray(knowledgeChunks.id, ids)));
}

/**
 * The customers the question may be about (`knowledge.rewrite_query` chooses among at most 20): those
 * whose name shares a word with the question first.
 */
export async function knownCustomers(scope: TenantDb, question: string, limit = 20) {
  const rows = await unwrap(scope)
    .select({ id: organizations.id, name: organizations.name, normalized: organizations.nameNormalized })
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        isNull(organizations.archivedAt),
        sql`('customer' = any(${organizations.roles}) or ${organizations.kind} = 'customer')`,
      ),
    )
    .orderBy(asc(organizations.name))
    .limit(500);
  const words = new Set(
    normalizeOrganizationName(question)
      .split(' ')
      .filter((w) => w.length > 2),
  );
  const score = (n: string) => n.split(' ').filter((w) => words.has(w)).length;
  return rows
    .map((r) => ({ ...r, score: score(r.normalized) }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ id, name }) => ({ id, name }));
}

/** What a customer's own record says (02 §3.13 step 2: structured flags beside the documents). */
export async function customerFacts(scope: TenantDb, organizationIds: string[]) {
  if (organizationIds.length === 0) return [];
  return unwrap(scope)
    .select({
      id: organizations.id,
      name: organizations.name,
      flags: organizations.flags,
      paymentTermsDays: organizations.paymentTermsDays,
      preferredLanguage: organizations.preferredLanguage,
    })
    .from(organizations)
    .where(tenantWhere(scope, organizations.tenantId, inArray(organizations.id, organizationIds)));
}

export async function recordQuestion(
  scope: TenantDb,
  input: {
    userId: string;
    question: string;
    answer: string;
    grounded: boolean;
    citedChunkIds: string[];
    aiCallId: string | null;
    now: Date;
  },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(knowledgeQuestions)
    .values({
      tenantId: scope.tenantId,
      userId: input.userId,
      question: input.question,
      answer: input.answer,
      grounded: input.grounded,
      citedChunkIds: input.citedChunkIds,
      aiCallId: input.aiCallId,
      createdAt: input.now,
    })
    .returning({ id: knowledgeQuestions.id });
  return row!.id;
}

/** "Was this helpful?": the person who asked answers it. */
export async function setHelpful(
  scope: TenantDb,
  input: { id: string; userId: string; helpful: boolean },
): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(knowledgeQuestions)
    .set({ helpful: input.helpful })
    .where(
      tenantWhere(
        scope,
        knowledgeQuestions.tenantId,
        eq(knowledgeQuestions.id, input.id),
        eq(knowledgeQuestions.userId, input.userId),
      ),
    )
    .returning({ id: knowledgeQuestions.id });
  return rows.length > 0;
}

/** One person's recent questions, newest first (the conversation on /app/ask). */
export async function recentQuestions(scope: TenantDb, userId: string, limit = 10) {
  return unwrap(scope)
    .select()
    .from(knowledgeQuestions)
    .where(tenantWhere(scope, knowledgeQuestions.tenantId, eq(knowledgeQuestions.userId, userId)))
    .orderBy(desc(knowledgeQuestions.createdAt))
    .limit(limit);
}

/** "Questions we couldn't answer" (02 §3.13 step 5): the gaps in the company's documents. */
export async function unansweredQuestions(scope: TenantDb, limit = 20) {
  return unwrap(scope)
    .select({
      id: knowledgeQuestions.id,
      question: knowledgeQuestions.question,
      createdAt: knowledgeQuestions.createdAt,
      askedBy: users.name,
    })
    .from(knowledgeQuestions)
    .leftJoin(users, eq(users.id, knowledgeQuestions.userId))
    .where(tenantWhere(scope, knowledgeQuestions.tenantId, eq(knowledgeQuestions.grounded, false)))
    .orderBy(desc(knowledgeQuestions.createdAt))
    .limit(limit);
}

/** Chunks that cannot be searched (no embedding): seed:verify expects none. */
export async function unembeddedChunks(scope: TenantDb): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(knowledgeChunks)
    .where(tenantWhere(scope, knowledgeChunks.tenantId, sql`${knowledgeChunks.embedding} is null`));
  return row?.n ?? 0;
}
