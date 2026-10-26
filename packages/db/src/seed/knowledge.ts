import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chunkText } from '@marsa/core/knowledge';
import { KNOWLEDGE_SOURCES } from '@marsa/fixtures';
import type { Database } from '../client';
import * as s from '../schema';

// The demo's knowledge (09 §1.6: 8 procedures and 12 customer rules), ready to answer from: each source
// cut into chunks as `knowledge.ingest` cuts it, with the embedding recorded for that chunk's text
// (packages/fixtures/recordings/embed). A chunk never recorded is stored without an embedding and is
// not searched, so the offline demo answers only from what was recorded live.

const DIMENSIONS = 768;

/**
 * The recording key of one text's embedding: what the AI layer's `fixtureKey` gives for the embedding
 * input `{ text, dimensions, taskType }` (a test in `@marsa/ai` keeps the two equal).
 */
export function embedFixtureKey(
  text: string,
  taskType: 'document' | 'query',
  dimensions = DIMENSIONS,
): string {
  const normalized = text.length > 80 ? text.replace(/\s+/g, ' ').trim() : text;
  const input = JSON.stringify({ dimensions, taskType, text: normalized });
  return createHash('sha256').update(`embed@1|${input}|`).digest('hex');
}

/** packages/fixtures/recordings, from the working directory upwards (as the AI layer finds it). */
function recordingsDir(): string | null {
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return join(dir, 'packages', 'fixtures', 'recordings');
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function recordedVector(root: string | null, text: string): number[] | null {
  if (!root) return null;
  const path = join(root, 'embed', `${embedFixtureKey(text, 'document')}.json`);
  if (!existsSync(path)) return null;
  const data = (JSON.parse(readFileSync(path, 'utf8')) as { response?: { data?: unknown } }).response?.data;
  return Array.isArray(data) && data.length === DIMENSIONS ? (data as number[]) : null;
}

export async function insertKnowledge(
  database: Database,
  input: { tenantId: string; organizations: Record<string, string>; now: Date },
): Promise<{ sources: number; chunks: number; embedded: number }> {
  const root = recordingsDir();
  let chunks = 0;
  let embedded = 0;
  for (const source of KNOWLEDGE_SOURCES) {
    const cut = chunkText(source.text).chunks;
    const organizationId = source.organization ? (input.organizations[source.organization] ?? null) : null;
    const [row] = await database
      .insert(s.knowledgeSources)
      .values({
        tenantId: input.tenantId,
        title: source.title,
        kind: source.kind,
        textContent: source.text,
        organizationId,
        status: 'ready',
        chunkCount: cut.length,
        createdAt: input.now,
        updatedAt: input.now,
      })
      .returning({ id: s.knowledgeSources.id });
    const values = cut.map((c) => {
      const vector = recordedVector(root, c.text);
      if (vector) embedded++;
      return {
        tenantId: input.tenantId,
        sourceId: row!.id,
        ordinal: c.index,
        content: c.text,
        embedding: vector,
        metadata: { heading: c.heading, tokens: c.tokens, organizationId },
        createdAt: input.now,
      };
    });
    chunks += values.length;
    if (values.length) await database.insert(s.knowledgeChunks).values(values);
  }
  return { sources: KNOWLEDGE_SOURCES.length, chunks, embedded };
}
