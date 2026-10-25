import type { z } from 'zod';

// The provider interface (06-ai-layer §2). Providers translate one request into one model call and map
// failures to LlmError; they never retry (callAi owns retries, repair and escalation).

export type Tier = 'fast' | 'smart' | 'embed';

export interface LlmFile {
  /** files.id, for logging and evidence. */
  fileId: string;
  sha256: string;
  mimeType: string;
  /** Lazy: read only if the provider needs the bytes. */
  bytes: () => Promise<Uint8Array>;
  /** 1-based inclusive page range. */
  pageRange?: [number, number];
}

export type RequestPart = { text: string } | { file: LlmFile };

/** What the call is, for fixture keys and logs; providers that talk to a model ignore it. */
export interface RequestMeta {
  promptKey: string;
  promptVersion: number;
  /** The validated prompt input (hashed for fixture keys). */
  input: unknown;
  /** The demo anchor's "now": dates in the input are hashed relative to it (D21). */
  anchor?: Date | null;
}

export interface StructuredRequest<T> {
  model: string;
  meta?: RequestMeta;
  system: string;
  parts: RequestPart[];
  schema: z.ZodType<T>;
  /** Provider-compatible JSON schema (see schema-json.ts). */
  jsonSchema: Record<string, unknown>;
  temperature: number;
  maxOutputTokens?: number;
  timeoutMs: number;
  thinkingBudget?: number | null;
}

export type TextRequest = Omit<StructuredRequest<string>, 'schema' | 'jsonSchema'>;

export interface EmbedRequest {
  model: string;
  texts: string[];
  dimensions: number;
  taskType?: 'document' | 'query';
  timeoutMs: number;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens?: number;
  cachedTokens?: number;
}

export interface LlmResult<T> {
  data: T;
  rawText: string;
  usage: LlmUsage;
  model: string;
  finishReason: string | null;
  latencyMs: number;
}

export type LlmErrorKind =
  | 'timeout'
  | 'rate_limited'
  | 'safety_block'
  | 'schema_invalid'
  | 'provider_error'
  | 'input_too_large'
  | 'auth'
  | 'budget_hold'
  | 'max_tokens';

export class LlmError extends Error {
  constructor(
    public readonly kind: LlmErrorKind,
    message: string,
    public readonly retryable: boolean,
    public readonly retryAfterMs?: number,
    /** What the provider billed and returned before the failure (cut-off or blocked answers). */
    public readonly billed?: { usage: LlmUsage; rawText: string | null; model: string },
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

export interface LlmProvider {
  readonly id: string;
  generateStructured(req: StructuredRequest<unknown>): Promise<LlmResult<unknown>>;
  generateText(req: TextRequest): Promise<LlmResult<string>>;
  embed(
    req: EmbedRequest,
  ): Promise<{ vectors: number[][]; usage: LlmUsage; model: string; latencyMs: number }>;
  readonly supports: {
    pdfInput: boolean;
    imageInput: boolean;
    jsonSchema: boolean;
    thinking: boolean;
    maxInlineBytes: number;
  };
}
