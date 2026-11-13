import { ApiError, GoogleGenAI, type GenerateContentResponse, type Part } from '@google/genai';
import {
  LlmError,
  type EmbedRequest,
  type LlmProvider,
  type LlmResult,
  type LlmUsage,
  type RequestPart,
  type StructuredRequest,
  type TextRequest,
} from './types';

// Google Gemini through the API key (06-ai-layer §3). One client per process. The SDK's own retries are
// off: callAi decides about retries, repair and escalation.

export interface GeminiConfig {
  apiKey: string;
  /** Payloads above this go through the Files API (GEMINI_INLINE_MAX_BYTES). */
  inlineMaxBytes: number;
  /** Test hook (MSW intercepts the default endpoint anyway). */
  baseUrl?: string;
}

const SAFETY_REASONS = new Set([
  'SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'RECITATION',
  'IMAGE_SAFETY',
]);

function retryAfterMs(error: ApiError): number | undefined {
  // The API puts the delay in the error details ("retryDelay": "17s").
  const match = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(error.message);
  return match ? Math.ceil(Number(match[1]) * 1000) : undefined;
}

/** Maps any failure from the SDK to an LlmError (06 §3 error table). */
export function mapGeminiError(error: unknown): LlmError {
  if (error instanceof LlmError) return error;
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return new LlmError('timeout', 'The model did not answer in time', true);
  }
  if (error instanceof ApiError) {
    const status = error.status;
    if (status === 429 || /RESOURCE_EXHAUSTED/.test(error.message)) {
      return new LlmError('rate_limited', 'Rate limited by Gemini', true, retryAfterMs(error));
    }
    if (status === 401 || status === 403) return new LlmError('auth', 'Gemini refused the API key', false);
    if (status === 400 && /too large|exceeds|payload|size|token count/i.test(error.message)) {
      return new LlmError('input_too_large', 'The input is too large for one call', false);
    }
    if (status >= 500 || /UNAVAILABLE/.test(error.message)) {
      return new LlmError('provider_error', `Gemini error ${status}`, true);
    }
    // Gemini's own words (a schema it cannot use, an unsupported file): the operator needs them, and
    // they carry no secret (the API key travels in a header, never in the message).
    const detail = error.message.replace(/key=[^&\s]+/gi, 'key=…').slice(0, 300);
    return new LlmError('provider_error', `Gemini error ${status}: ${detail}`, false);
  }
  const message = error instanceof Error ? error.message : String(error);
  // Network failures (fetch failed, connection reset) are worth retrying.
  return new LlmError('provider_error', `Gemini call failed: ${message}`, true);
}

function usageOf(response: GenerateContentResponse): LlmUsage {
  const u = response.usageMetadata;
  return {
    inputTokens: u?.promptTokenCount ?? 0,
    outputTokens: u?.candidatesTokenCount ?? 0,
    thinkingTokens: u?.thoughtsTokenCount ?? undefined,
    cachedTokens: u?.cachedContentTokenCount ?? undefined,
  };
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

class DeadlineExceeded extends Error {}

/**
 * B282: the SDK takes an abort signal but a stalled connection was seen to hang for 15 minutes anyway,
 * holding the worker's queue (one job per queue at a time). The call is given up at the deadline, whatever
 * the SDK does; a late answer is ignored and the job retries as for any timeout.
 */
export function withDeadline<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineExceeded(`no answer in ${ms} ms`)), ms + 1_000);
  });
  work.catch(() => undefined);
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export class GeminiProvider implements LlmProvider {
  readonly id = 'gemini';
  readonly supports;
  private readonly client: GoogleGenAI;

  constructor(private readonly config: GeminiConfig) {
    this.client = new GoogleGenAI({
      apiKey: config.apiKey,
      httpOptions: { retryOptions: { attempts: 1 }, ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}) },
    });
    this.supports = {
      pdfInput: true,
      imageInput: true,
      jsonSchema: true,
      thinking: true,
      maxInlineBytes: config.inlineMaxBytes,
    };
  }

  private async parts(parts: RequestPart[]): Promise<Part[]> {
    const out: Part[] = [];
    let inlineBytes = 0;
    for (const part of parts) {
      if ('text' in part) {
        out.push({ text: part.text });
        continue;
      }
      const bytes = await part.file.bytes();
      inlineBytes += bytes.byteLength;
      if (inlineBytes > this.config.inlineMaxBytes) {
        // The Files API path (upload + cache by sha256) arrives with document extraction (M6).
        throw new LlmError('input_too_large', 'Files above the inline limit need the Files API', false);
      }
      out.push({ inlineData: { mimeType: part.file.mimeType, data: toBase64(bytes) } });
    }
    return out;
  }

  private async generate(
    req: TextRequest & { jsonSchema?: Record<string, unknown> },
  ): Promise<{ response: GenerateContentResponse; latencyMs: number }> {
    const started = Date.now();
    const signal = AbortSignal.timeout(req.timeoutMs);
    try {
      const response = await withDeadline(
        req.timeoutMs,
        this.client.models.generateContent({
          model: req.model,
          contents: [{ role: 'user', parts: await this.parts(req.parts) }],
          config: {
            systemInstruction: req.system,
            temperature: req.temperature,
            maxOutputTokens: req.maxOutputTokens,
            abortSignal: signal,
            ...(req.jsonSchema
              ? { responseMimeType: 'application/json', responseJsonSchema: req.jsonSchema }
              : {}),
            ...(req.thinkingBudget !== undefined && req.thinkingBudget !== null
              ? { thinkingConfig: { thinkingBudget: req.thinkingBudget } }
              : {}),
          },
        }),
      );
      return { response, latencyMs: Date.now() - started };
    } catch (error) {
      if (signal.aborted || error instanceof DeadlineExceeded)
        throw new LlmError('timeout', 'The model did not answer in time', true);
      throw mapGeminiError(error);
    }
  }

  private check(
    response: GenerateContentResponse,
    model: string,
  ): { text: string; finishReason: string | null } {
    // A blocked or cut-off answer is still billed: the error carries the usage so callAi records the cost.
    const billed = {
      usage: usageOf(response),
      rawText: response.text ?? null,
      model: response.modelVersion ?? model,
    };
    const block = response.promptFeedback?.blockReason;
    if (block) throw new LlmError('safety_block', `Blocked by Gemini: ${block}`, false, undefined, billed);
    const candidate = response.candidates?.[0];
    const finishReason = candidate?.finishReason ?? null;
    if (finishReason && SAFETY_REASONS.has(finishReason)) {
      throw new LlmError('safety_block', `Blocked by Gemini: ${finishReason}`, false, undefined, billed);
    }
    if (finishReason === 'MAX_TOKENS') {
      throw new LlmError('max_tokens', 'The answer was cut off', false, undefined, billed);
    }
    const text = response.text;
    if (text === undefined || text === '')
      throw new LlmError('provider_error', 'Gemini returned no text', true, undefined, billed);
    return { text, finishReason };
  }

  async generateStructured(req: StructuredRequest<unknown>): Promise<LlmResult<unknown>> {
    const { response, latencyMs } = await this.generate(req);
    const { text, finishReason } = this.check(response, req.model);
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      // Returned as unparsed text: callAi treats it as a schema failure and attempts one repair.
      data = undefined;
    }
    return {
      data,
      rawText: text,
      usage: usageOf(response),
      model: response.modelVersion ?? req.model,
      finishReason,
      latencyMs,
    };
  }

  async generateText(req: TextRequest): Promise<LlmResult<string>> {
    const { response, latencyMs } = await this.generate(req);
    const { text, finishReason } = this.check(response, req.model);
    return {
      data: text,
      rawText: text,
      usage: usageOf(response),
      model: response.modelVersion ?? req.model,
      finishReason,
      latencyMs,
    };
  }

  async embed(req: EmbedRequest) {
    const started = Date.now();
    const call = (texts: string[]) =>
      withDeadline(
        req.timeoutMs,
        this.client.models.embedContent({
          model: req.model,
          // One content per text: a list of plain strings can be read as the parts of one content, and a
          // multimodal embedding model then returns a single vector for all of them.
          contents: texts.map((text) => ({ role: 'user', parts: [{ text }] })),
          config: {
            outputDimensionality: req.dimensions,
            taskType: req.taskType === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
            abortSignal: AbortSignal.timeout(req.timeoutMs),
          },
        }),
      );
    try {
      let vectors = ((await call(req.texts)).embeddings ?? []).map((e) => e.values ?? []);
      // A model that still answers with fewer vectors than texts is asked one text at a time.
      if (vectors.length !== req.texts.length) {
        vectors = [];
        for (const text of req.texts) vectors.push((await call([text])).embeddings?.[0]?.values ?? []);
      }
      return {
        vectors,
        usage: { inputTokens: 0, outputTokens: 0 },
        model: req.model,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      if (error instanceof DeadlineExceeded)
        throw new LlmError('timeout', 'The model did not answer in time', true);
      throw mapGeminiError(error);
    }
  }
}
