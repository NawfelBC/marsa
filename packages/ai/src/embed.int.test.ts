import { newTraceId } from '@marsa/core/trace';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { SpendCache } from './budget';
import type { AiRuntime } from './call';
import { EMBED_DIMENSIONS, embedTexts } from './embed';
import { FakeLlmProvider, MemoryFixtureStore } from './provider/fake';
import { promptRegistry } from './prompts/registry';
import type { LlmProvider } from './provider/types';

// Embeddings through the AI layer (02 §3.13, rule 4): recorded in ai_calls, recorded per text and
// replayed offline, pseudo-vectors for texts never recorded, a provider failure reported.

const db = testDb();
afterAll(() => db.close());

function runtime(provider: LlmProvider): AiRuntime {
  return {
    db,
    providers: { resolve: () => ({ provider, model: 'gemini-embedding-test', tier: 'embed' }) },
    registry: promptRegistry(),
    pricing: {},
    now: () => new Date(),
    spendCache: new SpendCache(0),
  };
}

const realish: LlmProvider = {
  id: 'gemini',
  generateStructured: async () => {
    throw new Error('unused');
  },
  generateText: async () => {
    throw new Error('unused');
  },
  embed: async (req) => ({
    vectors: req.texts.map((t) =>
      Array.from({ length: req.dimensions }, (_, i) => (i === t.length % req.dimensions ? 1 : 0)),
    ),
    usage: { inputTokens: 12, outputTokens: 0 },
    model: req.model,
    latencyMs: 5,
  }),
  supports: { pdfInput: false, imageInput: false, jsonSchema: true, thinking: false, maxInlineBytes: 0 },
};

describe('embedTexts', () => {
  it('records a call per batch, without the texts themselves', async () => {
    const t = await createTestTenant(db);
    const traceId = newTraceId();
    const out = await embedTexts(runtime(realish), {
      ctx: { tenantId: t.id, traceId, crewRoleKey: 'knowledge_officer' },
      texts: ['Hazardous cargo to Saudi Arabia', 'Reefer pre-trip inspection'],
      taskType: 'document',
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.vectors).toHaveLength(2);
    expect(out.vectors[0]).toHaveLength(EMBED_DIMENSIONS);
    const [call] = await rawDb(db)
      .select()
      .from(schema.aiCalls)
      .where(eq(schema.aiCalls.id, out.aiCallIds[0]!));
    expect(call).toMatchObject({
      promptKey: 'embed',
      tier: 'embed',
      schemaValid: true,
      crewRoleKey: 'knowledge_officer',
    });
    expect(JSON.stringify(call!.input)).not.toContain('Reefer pre-trip');
  });

  it('record mode keeps vectors per text; replay returns them offline; unknown texts get pseudo-vectors', async () => {
    const t = await createTestTenant(db);
    const store = new MemoryFixtureStore();
    const recorder = new FakeLlmProvider({ mode: 'record', store, delegate: realish });
    const ctx = { tenantId: t.id, traceId: newTraceId() };
    const recorded = await embedTexts(runtime(recorder), { ctx, texts: ['Batha border'], taskType: 'query' });
    const replayer = new FakeLlmProvider({ mode: 'replay', store });
    const replayed = await embedTexts(runtime(replayer), {
      ctx,
      texts: ['Batha border', 'never seen'],
      taskType: 'query',
    });
    expect(recorded.ok && replayed.ok).toBe(true);
    if (!recorded.ok || !replayed.ok) return;
    expect(replayed.vectors[0]).toEqual(recorded.vectors[0]);
    expect(replayed.vectors[1]).toHaveLength(EMBED_DIMENSIONS);
    const norm = Math.hypot(...replayed.vectors[1]!);
    expect(norm).toBeCloseTo(1, 5);
  });

  it('a provider failure is reported and recorded', async () => {
    const t = await createTestTenant(db);
    const failing: LlmProvider = {
      ...realish,
      embed: async () => {
        throw new Error('network down');
      },
    };
    const out = await embedTexts(runtime(failing), {
      ctx: { tenantId: t.id, traceId: newTraceId() },
      texts: ['x'],
      taskType: 'query',
    });
    expect(out).toMatchObject({ ok: false, error: { kind: 'provider_error', retryable: true } });
    const calls = await rawDb(db).select().from(schema.aiCalls).where(eq(schema.aiCalls.tenantId, t.id));
    expect(calls[0]).toMatchObject({ promptKey: 'embed', schemaValid: false, errorKind: 'provider_error' });
  });

  it('nothing to embed: nothing recorded', async () => {
    const t = await createTestTenant(db);
    expect(
      await embedTexts(runtime(realish), {
        ctx: { tenantId: t.id, traceId: newTraceId() },
        texts: [],
        taskType: 'query',
      }),
    ).toEqual({
      ok: true,
      vectors: [],
      aiCallIds: [],
    });
  });
});
