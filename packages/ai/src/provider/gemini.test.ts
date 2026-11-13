import { http, HttpResponse, delay } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { toProviderJsonSchema } from '../schema-json';
import { GeminiProvider, withDeadline } from './gemini';
import { LlmError, type StructuredRequest } from './types';

// The Gemini provider against a mocked API (10-testing §1: no network in tests).

const ENDPOINT = 'https://generativelanguage.googleapis.com/*';
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const provider = new GeminiProvider({ apiKey: 'test-key', inlineMaxBytes: 1024 });
const schema = z.object({ classification: z.string(), confidence: z.number() });
const request: StructuredRequest<unknown> = {
  model: 'gemini-test',
  system: 'Classify the email.',
  parts: [{ text: 'Please quote DXB to FRA' }],
  schema,
  jsonSchema: toProviderJsonSchema(schema),
  temperature: 0,
  timeoutMs: 2_000,
};

const candidate = (text: string, finishReason = 'STOP') => ({
  candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason }],
  usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 14, thoughtsTokenCount: 30 },
  modelVersion: 'gemini-test-001',
});

async function failure(promise: Promise<unknown>): Promise<LlmError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof LlmError) return error;
    throw error;
  }
  throw new Error('expected a failure');
}

describe('GeminiProvider', () => {
  it('sends system, schema and parts, and returns parsed JSON with usage', async () => {
    let body: Record<string, unknown> = {};
    server.use(
      http.post(ENDPOINT, async ({ request: req }) => {
        body = (await req.json()) as Record<string, unknown>;
        return HttpResponse.json(candidate('{"classification":"quote_request","confidence":0.97}'));
      }),
    );
    const result = await provider.generateStructured(request);
    expect(result.data).toEqual({ classification: 'quote_request', confidence: 0.97 });
    expect(result.usage).toEqual({
      inputTokens: 120,
      outputTokens: 14,
      thinkingTokens: 30,
      cachedTokens: undefined,
    });
    expect(result.model).toBe('gemini-test-001');
    const config = (body.generationConfig ?? body.config ?? {}) as Record<string, unknown>;
    expect(JSON.stringify(body)).toContain('Classify the email.');
    expect(config.responseMimeType).toBe('application/json');
    expect(JSON.stringify(config)).toContain('classification');
  });

  it('maps 429 to a retryable rate limit with the server delay', async () => {
    server.use(
      http.post(ENDPOINT, () =>
        HttpResponse.json(
          {
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'quota',
              details: [{ retryDelay: '17s' }],
            },
          },
          { status: 429 },
        ),
      ),
    );
    const error = await failure(provider.generateStructured(request));
    expect(error).toMatchObject({ kind: 'rate_limited', retryable: true, retryAfterMs: 17_000 });
  });

  it('maps 500 to a retryable provider error and 401 to a non-retryable auth error', async () => {
    server.use(
      http.post(ENDPOINT, () =>
        HttpResponse.json({ error: { code: 500, message: 'boom' } }, { status: 500 }),
      ),
    );
    expect(await failure(provider.generateStructured(request))).toMatchObject({
      kind: 'provider_error',
      retryable: true,
    });
    server.use(
      http.post(ENDPOINT, () =>
        HttpResponse.json({ error: { code: 401, message: 'bad key' } }, { status: 401 }),
      ),
    );
    expect(await failure(provider.generateStructured(request))).toMatchObject({
      kind: 'auth',
      retryable: false,
    });
  });

  it('times out with a retryable timeout', async () => {
    server.use(
      http.post(ENDPOINT, async () => {
        await delay(1_000);
        return HttpResponse.json(candidate('{}'));
      }),
    );
    const error = await failure(provider.generateStructured({ ...request, timeoutMs: 100 }));
    expect(error).toMatchObject({ kind: 'timeout', retryable: true });
  });

  it('returns malformed JSON as raw text without data (callAi repairs it)', async () => {
    server.use(http.post(ENDPOINT, () => HttpResponse.json(candidate('{"classification": "quote_req'))));
    const result = await provider.generateStructured(request);
    expect(result.data).toBeUndefined();
    expect(result.rawText).toBe('{"classification": "quote_req');
  });

  it('maps safety blocks and cut-off answers', async () => {
    server.use(http.post(ENDPOINT, () => HttpResponse.json({ promptFeedback: { blockReason: 'SAFETY' } })));
    expect(await failure(provider.generateStructured(request))).toMatchObject({
      kind: 'safety_block',
      retryable: false,
    });
    server.use(http.post(ENDPOINT, () => HttpResponse.json(candidate('{"classif', 'MAX_TOKENS'))));
    expect(await failure(provider.generateStructured(request))).toMatchObject({ kind: 'max_tokens' });
  });

  it('refuses files above the inline limit as too large', async () => {
    const file = {
      fileId: 'f',
      sha256: 's',
      mimeType: 'application/pdf',
      bytes: async () => new Uint8Array(4096),
    };
    const error = await failure(provider.generateStructured({ ...request, parts: [{ file }] }));
    expect(error).toMatchObject({ kind: 'input_too_large', retryable: false });
  });
});

describe('withDeadline (B282)', () => {
  it('gives up on a call that never answers, and passes an answer in time through', async () => {
    vi.useFakeTimers();
    try {
      const never = withDeadline(1_000, new Promise<string>(() => undefined));
      const caught = never.catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(2_001);
      expect(await caught).toBeInstanceOf(Error);
      const fast = withDeadline(1_000, Promise.resolve('ok'));
      await expect(fast).resolves.toBe('ok');
    } finally {
      vi.useRealTimers();
    }
  });
});
