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

  it("finds a demo email rendered with the reset day's dates, which are hashed as written", async () => {
    const store = new MemoryFixtureStore();
    const recorder = new FakeLlmProvider({ mode: 'record', store, delegate: real });
    // Received the day before the anchor (a Monday on every anchor used here), as the hash already
    // writes relative to the anchor: the fallback must not move it again.
    const email = (anchor: string, bodyText: string) => {
      const received = new Date(Date.parse(anchor) - 86_400_000).toISOString().slice(0, 10);
      const input = { bodyText, messageDate: `${received} (Monday)` };
      return {
        ...req(input),
        meta: { promptKey: 'message.classify', promptVersion: 1, input, anchor: new Date(anchor) },
      };
    };
    // Recorded on the canonical anchor (Tue 27 Oct, 09:46 Dubai); the email says "today + 5".
    await recorder.generateStructured(email('2026-10-27T05:46:00Z', 'Cargo ready: Sun 1 Nov'));
    await recorder.generateStructured(email('2026-10-27T05:46:00Z', 'Invoice date 27 October 2026'));
    const replay = new FakeLlmProvider({ mode: 'replay', store });
    for (const [anchor, body] of [
      ['2026-11-24T05:46:00Z', 'Cargo ready: Sun 29 Nov'],
      ['2026-09-29T05:46:00Z', 'Cargo ready: Sun 4 Oct'],
      // A fixed document's date does not move with the demo and is still found as written.
      ['2026-11-24T05:46:00Z', 'Invoice date 27 October 2026'],
    ] as const) {
      await expect(replay.generateStructured(email(anchor, body))).resolves.toMatchObject({
        data: realAnswer,
      });
    }
    // Any other date is a different email.
    await expect(
      replay.generateStructured(email('2026-11-24T05:46:00Z', 'Cargo ready: Mon 30 Nov')),
    ).rejects.toBeInstanceOf(FixtureMissingError);
  });

  it('moves the evidence of a templated email with it: the quote and the value it backs', async () => {
    const store = new MemoryFixtureStore();
    const extracted = (quote: string, value: string) => ({
      readyDate: { value, source: { quote }, confidence: 0.9 },
    });
    const extraction = (anchor: string, bodyText: string) => ({
      ...req({ bodyText }),
      meta: {
        promptKey: 'quote.extract_request',
        promptVersion: 1,
        input: { bodyText },
        anchor: new Date(anchor),
      },
    });
    await new FakeLlmProvider({
      mode: 'record',
      store,
      delegate: {
        ...real,
        generateStructured: async () => ({
          ...(await real.generateStructured(req({}))),
          data: extracted('Cargo ready: Sun 1 Nov', '2026-11-01'),
        }),
      },
    }).generateStructured(extraction('2026-10-27T05:46:00Z', 'Cargo ready: Sun 1 Nov'));
    const replay = new FakeLlmProvider({ mode: 'replay', store });
    // Rendered on the shifted day, the email and so its quote say 29 Nov.
    const later = await replay.generateStructured(
      extraction('2026-11-24T05:46:00Z', 'Cargo ready: Sun 29 Nov'),
    );
    expect(later.data).toEqual(extracted('Cargo ready: Sun 29 Nov', '2026-11-29'));
    // Found by its exact key, a document's date stays as the source says.
    const same = await replay.generateStructured(
      extraction('2026-11-24T05:46:00Z', 'Cargo ready: Sun 1 Nov'),
    );
    expect(same.data).toEqual(extracted('Cargo ready: Sun 1 Nov', '2026-11-01'));
  });

  it('finds the recording of a reply whose attachment was rendered on the reset day (other bytes)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'marsa-rendered-'));
    dirs.push(dir);
    const store = new DirectoryFixtureStore(dir);
    const withFile = (anchor: string, sha: string, bodyText = 'Please find our rate sheet attached.') => ({
      ...req({ bodyText }),
      parts: [
        { text: 't' },
        {
          file: {
            fileId: 'f',
            sha256: sha,
            mimeType: 'application/pdf',
            bytes: async () => new Uint8Array(),
          },
        },
      ],
      meta: {
        promptKey: 'message.classify',
        promptVersion: 1,
        input: { bodyText, attachments: [{ filename: 'rates.pdf', sizeBytes: sha.length }] },
        anchor: new Date(anchor),
      },
    });
    await new FakeLlmProvider({ mode: 'record', store, delegate: real }).generateStructured(
      withFile('2026-10-27T05:46:00Z', 'sha-canonical'),
    );
    // Recorded before B267, the stored input kept the size, which changes with the rendered file.
    const [recorded] = await store.list('message.classify');
    const input = recorded!.input as { attachments: Array<Record<string, unknown>> };
    await store.put({
      ...recorded!,
      input: { ...input, attachments: [{ ...input.attachments[0], sizeBytes: 13 }] },
    });
    const replay = new FakeLlmProvider({ mode: 'replay', store });
    await expect(
      replay.generateStructured(withFile('2026-11-24T05:46:00Z', 'sha-rendered-later')),
    ).resolves.toMatchObject({ data: realAnswer });
    // The classification gets no file, only the attachment's name: the old key had its size.
    const { parts: _parts, ...noFile } = withFile('2026-11-24T05:46:00Z', 'sha-rendered-later');
    await expect(replay.generateStructured({ ...noFile, parts: [{ text: 't' }] })).resolves.toMatchObject({
      data: realAnswer,
    });
    // On the recordings' own day another file is another file.
    await expect(
      replay.generateStructured(withFile('2026-10-27T05:46:00Z', 'sha-other')),
    ).rejects.toBeInstanceOf(FixtureMissingError);
    // Another message is not matched, and two recordings of the same message are ambiguous.
    await expect(
      replay.generateStructured(withFile('2026-11-24T05:46:00Z', 'sha-x', 'Another reply.')),
    ).rejects.toBeInstanceOf(FixtureMissingError);
    await new FakeLlmProvider({ mode: 'record', store, delegate: real }).generateStructured(
      withFile('2026-10-27T05:46:00Z', 'sha-second-canonical'),
    );
    await expect(
      new FakeLlmProvider({ mode: 'replay', store }).generateStructured(
        withFile('2026-11-24T05:46:00Z', 'sha-y'),
      ),
    ).rejects.toBeInstanceOf(FixtureMissingError);
  });

  it('puts the current deadline words where the recorded draft quotes the recorded ones', async () => {
    const store = new MemoryFixtureStore();
    const draft = (deadline: string) => ({ subject: 'Rate request', body: `Please reply by ${deadline}.` });
    const drafting = (deadline: string, answer: unknown = draft(deadline)) => ({
      ...req({ deadline }),
      meta: {
        promptKey: 'rates.draft_request',
        promptVersion: 1,
        input: { deadline, partner: 'Eastgate' },
        anchor: new Date('2026-10-27T05:46:00Z'),
      },
      answer,
    });
    const recordWith = async (deadline: string, answer: unknown) => {
      const { answer: data, ...request } = drafting(deadline, answer);
      await new FakeLlmProvider({
        mode: 'record',
        store,
        delegate: {
          ...real,
          generateStructured: async () => ({ ...(await real.generateStructured(req({}))), data }),
        },
      }).generateStructured(request);
    };
    await recordWith('13:47 Dubai time today', draft('13:47 Dubai time today'));
    const replay = new FakeLlmProvider({ mode: 'replay', store });
    const { answer: _a, ...later } = drafting('07:31 Dubai time tomorrow');
    const result = await replay.generateStructured(later);
    expect(result.data).toEqual(draft('07:31 Dubai time tomorrow'));
    expect(JSON.parse(result.rawText)).toEqual(draft('07:31 Dubai time tomorrow'));
    // The Arabic form is one field too: replaced whole.
    const { answer: _b, ...arabic } = drafting('13:00 بتوقيت دبي غداً');
    expect((await replay.generateStructured(arabic)).data).toEqual(draft('13:00 بتوقيت دبي غداً'));

    // A recorded draft that does not quote its deadline would tell suppliers a stale one: not replayed.
    const other = new MemoryFixtureStore();
    await new FakeLlmProvider({
      mode: 'record',
      store: other,
      delegate: {
        ...real,
        generateStructured: async () => ({
          ...(await real.generateStructured(req({}))),
          data: { subject: 'Rate request', body: 'Please reply by early afternoon.' },
        }),
      },
    }).generateStructured(drafting('13:47 Dubai time today'));
    await expect(
      new FakeLlmProvider({ mode: 'replay', store: other }).generateStructured(later),
    ).rejects.toBeInstanceOf(FixtureMissingError);
  });
});
