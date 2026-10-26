import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toProviderJsonSchema } from '../schema-json';
import {
  DirectoryFixtureStore,
  FakeLlmProvider,
  FixtureMissingError,
  MemoryFixtureStore,
  pacedLatency,
  stubFromSchema,
} from './fake';
import type { LlmProvider, StructuredRequest } from './types';

const schema = z.object({
  classification: z.enum(['quote_request', 'other']),
  confidence: z.number().min(0).max(1),
  reference: z.string().nullable(),
  refs: z.array(z.string()),
});
const req = (input: unknown): StructuredRequest<unknown> => ({
  model: 'm',
  system: 's',
  parts: [{ text: 't' }],
  schema,
  jsonSchema: toProviderJsonSchema(schema),
  temperature: 0,
  timeoutMs: 1000,
  meta: { promptKey: 'message.classify', promptVersion: 1, input },
});

const realAnswer = { classification: 'quote_request', confidence: 0.96, reference: null, refs: [] };
const real: LlmProvider = {
  id: 'real',
  supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
  generateStructured: async () => ({
    data: realAnswer,
    rawText: JSON.stringify(realAnswer),
    usage: { inputTokens: 10, outputTokens: 5 },
    model: 'gemini-x',
    finishReason: 'STOP',
    latencyMs: 1,
  }),
  generateText: async () => {
    throw new Error('unused');
  },
  embed: async () => {
    throw new Error('unused');
  },
};

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe('FakeLlmProvider (06 §4)', () => {
  it('records from the real provider, then replays without it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'marsa-recordings-'));
    dirs.push(dir);
    const store = new DirectoryFixtureStore(dir);
    await new FakeLlmProvider({ mode: 'record', store, delegate: real }).generateStructured(
      req({ subject: 'Rate request' }),
    );
    const replay = await new FakeLlmProvider({ mode: 'replay', store }).generateStructured(
      req({ subject: 'Rate request' }),
    );
    expect(replay.data).toEqual(realAnswer);
    expect(replay.model).toBe('fake:gemini-x');
    expect(replay.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
  });

  it('fails replay with the key and an input preview when nothing was recorded', async () => {
    const error = await new FakeLlmProvider({ mode: 'replay', store: new MemoryFixtureStore() })
      .generateStructured(req({ subject: 'Unrecorded' }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FixtureMissingError);
    expect((error as FixtureMissingError).inputPreview).toContain('Unrecorded');
  });

  it('answers with a schema-valid stub in generic mode', async () => {
    const result = await new FakeLlmProvider({
      mode: 'generic',
      store: new MemoryFixtureStore(),
    }).generateStructured(req({}));
    expect(schema.safeParse(result.data).success).toBe(true);
    expect(result.data).toEqual({
      classification: 'quote_request',
      confidence: 0,
      reference: null,
      refs: [],
    });
    expect(stubFromSchema({ type: 'boolean' })).toBe(false);
  });

  it('injects errors in order, then answers', async () => {
    const store = new MemoryFixtureStore();
    const fake = new FakeLlmProvider({ mode: 'generic', store });
    fake.injectErrors('rate_limited', 'provider_error');
    await expect(fake.generateStructured(req({}))).rejects.toMatchObject({
      kind: 'rate_limited',
      retryable: true,
    });
    await expect(fake.generateStructured(req({}))).rejects.toMatchObject({ kind: 'provider_error' });
    await expect(fake.generateStructured(req({}))).resolves.toMatchObject({ model: 'fake:generic' });
  });

  it('embeds deterministically into unit vectors', async () => {
    const fake = new FakeLlmProvider({ mode: 'replay', store: new MemoryFixtureStore() });
    const a = await fake.embed({
      model: 'e',
      texts: ['hello', 'hello', 'other'],
      dimensions: 8,
      timeoutMs: 1,
    });
    expect(a.vectors[0]).toEqual(a.vectors[1]);
    expect(a.vectors[0]).not.toEqual(a.vectors[2]);
    expect(Math.hypot(...a.vectors[0]!)).toBeCloseTo(1, 6);
  });
});

describe('offline demo pacing (09 §3.5)', () => {
  it('waits 60% of the recorded latency, at least the minimum', () => {
    const pacing = { factor: 0.6, minMs: 1500 };
    expect(pacedLatency(5000, pacing)).toBe(3000);
    expect(pacedLatency(800, pacing)).toBe(1500);
    expect(pacedLatency(undefined, pacing)).toBe(1500);
  });

  it('records the real latency, and a paced replay answers no sooner than it says', async () => {
    const store = new MemoryFixtureStore();
    await new FakeLlmProvider({ mode: 'record', store, delegate: real }).generateStructured(req({ q: 1 }));
    const recorded = [...store.recordings.values()][0]!;
    expect(typeof recorded.latencyMs).toBe('number');
    const paced = new FakeLlmProvider({ mode: 'replay', store, replayPacing: { factor: 0, minMs: 40 } });
    const started = Date.now();
    expect((await paced.generateStructured(req({ q: 1 }))).data).toEqual(realAnswer);
    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
    // A missing recording fails at once: no pacing before the loud failure.
    await expect(paced.generateStructured(req({ q: 2 }))).rejects.toBeInstanceOf(FixtureMissingError);
  });
});

describe('replay on another demo day (D21)', () => {
  it('finds the recording made on another anchor and moves its dates by the days between', async () => {
    const store = new MemoryFixtureStore();
    const dated = { classification: 'quote_request', confidence: 0.9, reference: '2026-10-28', refs: [] };
    const recorder = new FakeLlmProvider({
      mode: 'record',
      store,
      delegate: {
        ...real,
        generateStructured: async () => ({ ...(await real.generateStructured(req({}))), data: dated }),
      },
    });
    const at = (anchor: string, messageDate: string) => ({
      ...req({ messageDate }),
      meta: {
        promptKey: 'message.classify',
        promptVersion: 1,
        input: { messageDate },
        anchor: new Date(anchor),
      },
    });
    await recorder.generateStructured(at('2026-10-27T05:46:00Z', '2026-10-27 (Tuesday)'));
    const replay = new FakeLlmProvider({ mode: 'replay', store });
    const later = await replay.generateStructured(at('2026-11-26T05:46:00Z', '2026-11-26 (Thursday)'));
    expect(later.data).toMatchObject({ reference: '2026-11-27' });
  });
});
