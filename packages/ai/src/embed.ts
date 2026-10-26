import type { CrewRoleKey } from '@marsa/core/crew';
import { aiCallsRepo, forTenant, systemContext, tenantsRepo } from '@marsa/db';
import type { AiRuntime } from './call';
import { costUsd } from './cost';
import { parseTenantAiConfig } from './provider/factory';
import { LlmError } from './provider/types';

// Embeddings for the Knowledge Officer (02 §3.13, 06 §5 `embed` tier): through the AI layer like every
// other call, recorded in `ai_calls` (prompt key `embed`), replayed offline from recordings. Vectors are
// 768-dimensional, as `knowledge_chunks.embedding` stores them.

export const EMBED_DIMENSIONS = 768;
const BATCH = 50;

export type EmbedOutcome =
  | { ok: true; vectors: number[][]; aiCallIds: string[] }
  | { ok: false; error: { kind: string; message: string; retryable: boolean } };

export async function embedTexts(
  runtime: AiRuntime,
  args: {
    ctx: { tenantId: string; traceId: string; crewRoleKey?: CrewRoleKey | null };
    texts: string[];
    taskType: 'document' | 'query';
    subject?: { type: string; id: string };
    jobId?: string;
  },
): Promise<EmbedOutcome> {
  if (args.texts.length === 0) return { ok: true, vectors: [], aiCallIds: [] };
  const scope = forTenant(
    runtime.db,
    systemContext(args.ctx.tenantId, args.ctx.traceId, args.ctx.crewRoleKey ?? null),
  );
  const tenant = await tenantsRepo.getTenant(scope);
  const resolved = runtime.providers.resolve('embed', parseTenantAiConfig(tenant.aiConfig));
  const vectors: number[][] = [];
  const aiCallIds: string[] = [];
  for (let i = 0; i < args.texts.length; i += BATCH) {
    const texts = args.texts.slice(i, i + BATCH);
    const started = Date.now();
    try {
      const out = await resolved.provider.embed({
        model: resolved.model,
        texts,
        dimensions: EMBED_DIMENSIONS,
        taskType: args.taskType,
        timeoutMs: runtime.timeouts?.embed ?? 20_000,
      });
      if (out.vectors.length !== texts.length || out.vectors.some((v) => v.length !== EMBED_DIMENSIONS))
        throw new LlmError('provider_error', 'The embedding provider returned the wrong shape', false);
      vectors.push(...out.vectors);
      aiCallIds.push(
        await record(runtime, scope, args, resolved, texts, {
          latencyMs: out.latencyMs || Date.now() - started,
          model: out.model,
          tokensIn: out.usage.inputTokens,
          error: null,
        }),
      );
    } catch (error) {
      const e = error instanceof LlmError ? error : new LlmError('provider_error', String(error), true);
      await record(runtime, scope, args, resolved, texts, {
        latencyMs: Date.now() - started,
        model: resolved.model,
        tokensIn: null,
        error: e,
      });
      return { ok: false, error: { kind: e.kind, message: e.message, retryable: e.retryable } };
    }
  }
  return { ok: true, vectors, aiCallIds };
}

async function record(
  runtime: AiRuntime,
  scope: ReturnType<typeof forTenant>,
  args: Parameters<typeof embedTexts>[1],
  resolved: ReturnType<AiRuntime['providers']['resolve']>,
  texts: string[],
  r: { latencyMs: number; model: string; tokensIn: number | null; error: LlmError | null },
): Promise<string> {
  const fake = r.model.startsWith('fake') || resolved.provider.id.startsWith('fake');
  const usage = { inputTokens: r.tokensIn ?? Math.ceil(texts.join(' ').length / 4), outputTokens: 0 };
  return aiCallsRepo.recordAiCall(scope, {
    crewRoleKey: args.ctx.crewRoleKey ?? null,
    promptKey: 'embed',
    promptVersion: 1,
    provider: resolved.provider.id,
    model: r.model,
    tier: 'embed',
    // The texts themselves are company documents: only their count and first words are kept here.
    input: { count: texts.length, taskType: args.taskType, preview: texts[0]?.slice(0, 120) ?? '' },
    outputRaw: null,
    outputParsed: r.error ? null : { vectors: texts.length, dimensions: EMBED_DIMENSIONS },
    schemaValid: r.error === null,
    repairAttempted: false,
    errorKind: r.error ? (r.error.kind === 'max_tokens' ? 'provider_error' : r.error.kind) : null,
    errorMessage: r.error?.message ?? null,
    tokensIn: usage.inputTokens,
    tokensOut: 0,
    costUsd: r.error || fake ? 0 : costUsd(usage, r.model, runtime.pricing),
    latencyMs: r.latencyMs,
    confidence: null,
    traceId: args.ctx.traceId,
    jobId: args.jobId ?? null,
    subjectType: args.subject?.type ?? null,
    subjectId: args.subject?.id ?? null,
    attempt: 1,
    replayOfId: null,
  });
}
