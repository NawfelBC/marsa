import { newTraceId } from '@marsa/core/trace';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { SpendCache } from './budget';
import { callAi, type AiRuntime } from './call';
import { MemoryFixtureStore } from './provider/fake';
import { ProviderSet } from './provider/factory';
import { promptRegistry } from './prompts/registry';
import { replayAiCall } from './replay';
import { SMOKE_CASES } from './smoke';

// Replay (07 §4.3): same input on another model or version, recorded as a new call linked to the
// original, in its own trace.

const db = testDb();
afterAll(() => db.close());

const runtime: AiRuntime = {
  db,
  providers: new ProviderSet(
    {
      AI_PROVIDER: 'fake',
      AI_MODEL_FAST: 'fast-a',
      AI_MODEL_SMART: 'smart-a',
      AI_OFFLINE_MODE: false,
      AI_FAKE_MODE: 'generic',
      GEMINI_INLINE_MAX_BYTES: 1024,
    },
    { fixtureStore: new MemoryFixtureStore() },
  ),
  registry: promptRegistry(),
  pricing: {
    'fast-b': { inputPerMTokUsd: 1, outputPerMTokUsd: 1 },
    generic: { inputPerMTokUsd: 1, outputPerMTokUsd: 1 },
  },
  now: () => new Date(),
  sleep: async () => {},
  spendCache: new SpendCache(0),
};
const noFiles = async () => null;

async function original(tenantId: string) {
  const outcome = await callAi(runtime, {
    ctx: { tenantId, traceId: newTraceId(), crewRoleKey: 'operations_coordinator' },
    promptKey: 'message.classify',
    input: SMOKE_CASES[0]!.input,
  });
  if (!outcome.ok) throw new Error('original call failed');
  const [row] = await rawDb(db).select().from(schema.aiCalls).where(eq(schema.aiCalls.id, outcome.aiCallId));
  return row!;
}

describe('replayAiCall', () => {
  it('runs the same input on another model and links the new call to the original', async () => {
    const t = await createTestTenant(db);
    const source = await original(t.id);
    const result = await replayAiCall(runtime, source, { model: 'fast-b', loadFile: noFiles });
    expect(result.ok).toBe(true);
    if (!result.ok || !result.outcome.ok) throw new Error('replay failed');
    expect(result.traceId).not.toBe(source.traceId);
    const [row] = await rawDb(db)
      .select()
      .from(schema.aiCalls)
      .where(eq(schema.aiCalls.id, result.outcome.aiCallId));
    expect(row).toMatchObject({
      tenantId: t.id,
      replayOfId: source.id,
      subjectType: 'replay',
      subjectId: source.id,
      model: 'fake:generic',
      traceId: result.traceId,
      // Fake answers never cost money, even with a price for the model (B44).
      costUsd: 0,
    });
    expect((row!.input as { promptInput: unknown }).promptInput).toEqual(SMOKE_CASES[0]!.input);
  });

  it('refuses unknown versions, calls without structured input and missing files', async () => {
    const t = await createTestTenant(db);
    const source = await original(t.id);
    expect(await replayAiCall(runtime, source, { promptVersion: 99, loadFile: noFiles })).toEqual({
      ok: false,
      reason: 'Version 99 of message.classify does not exist',
    });
    expect(
      await replayAiCall(runtime, { ...source, input: { system: 'old row' } }, { loadFile: noFiles }),
    ).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/without its structured input/),
    });
    const withFile = {
      ...source,
      input: {
        ...(source.input as object),
        files: [{ fileId: 'f-1', sha256: 'x', mimeType: 'application/pdf', pageRange: null }],
      },
    };
    expect(await replayAiCall(runtime, withFile, { loadFile: noFiles })).toEqual({
      ok: false,
      reason: 'File f-1 is no longer stored',
    });
    expect(
      await replayAiCall(runtime, { ...source, promptKey: 'nope' }, { loadFile: noFiles }),
    ).toMatchObject({
      ok: false,
    });
  });
});
