import { DEFAULT_MONTHLY_AI_BUDGET_USD } from '@marsa/core/ops/alerts';
import { DEMO_AI_LIMIT_REACHED } from '@marsa/core/copy';
import type { CrewRoleKey } from '@marsa/core/crew';
import {
  aiCallsRepo,
  asSystem,
  forTenant,
  memoryRepo,
  systemContext,
  tenantsRepo,
  type Db,
  type TenantDb,
} from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { budgetState, mayRun, SpendCache } from './budget';
import { costUsd, type PricingTable } from './cost';
import { postValidate } from './hooks';
import { PROMPTS, type PromptInput, type PromptKey, type PromptOutput } from './prompts/definitions';
import { type PromptRegistry, type PromptVersion } from './prompts/registry';
import { renderPrompt, type MemoryForPrompt } from './prompts/render';
import { parseTenantAiConfig, type ProviderSet, type Resolved } from './provider/factory';
import { FixtureMissingError } from './provider/fake';
import { LlmError, type LlmFile, type LlmResult, type Tier } from './provider/types';
import { toProviderJsonSchema } from './schema-json';

// callAi() (06-ai-layer §6): the only way any code talks to a model. It validates, resolves, guards the
// budget, injects memory, calls with retries, validates with one repair, post-validates, escalates,
// records every attempt in ai_calls, and returns an outcome. It never throws provider errors.

export interface AiRuntime {
  db: Db;
  providers: Pick<ProviderSet, 'resolve'>;
  registry: PromptRegistry;
  pricing: PricingTable;
  log?: Logger;
  now: () => Date;
  /** Waits between retries (tests pass a fake). */
  sleep?: (ms: number) => Promise<void>;
  timeouts?: Partial<Record<Tier, number>>;
  memoryExampleMaxChars?: number;
  spendCache?: SpendCache;
  /**
   * Deployed without the Gemini paid tier confirmed (env or the /ops switch): Gemini calls for client
   * tenants are refused (06 §3). A function is asked on each such call, so a flip in /ops applies live.
   */
  requirePaidTier?: boolean | (() => Promise<boolean>);
  /** Live calls a demo tenant may make per UTC day (DEMO_DAILY_AI_CALL_LIMIT, B94); unset or 0: no cap. */
  demoDailyCallLimit?: number;
}

export interface CallContext {
  /** null for calls outside a tenant (evals, system replays). */
  tenantId: string | null;
  traceId: string;
  crewRoleKey?: CrewRoleKey | null;
  /** The demo anchor's "now", for fixture keys (D21). */
  anchor?: Date | null;
}

export interface CallArgs<K extends PromptKey> {
  ctx: CallContext;
  promptKey: K;
  input: PromptInput<K>;
  files?: LlmFile[];
  subject?: { type: string; id: string };
  jobId?: string;
  /** Memory scope (organization, lane, doc type). */
  memoryScope?: { organizationId?: string | null; lane?: string | null; docType?: string | null };
  overrides?: { promptVersion?: number; tier?: Tier; model?: string; provider?: string };
  replayOfId?: string;
  /** A dry run (M14 shadow run): memory is read, but its use is not counted; only ai_calls is written. */
  readOnly?: boolean;
}

export type AiOutcome<T> =
  | { ok: true; data: T; aiCallId: string; confidence: number; model: string; escalated: boolean }
  | { ok: false; error: LlmError; aiCallId: string | null };

const DEFAULT_TIMEOUTS: Record<Tier, number> = { fast: 30_000, smart: 120_000, embed: 20_000 };
const MAX_ATTEMPTS = 3;
const sharedSpend = new SpendCache();

function backoffMs(attempt: number, retryAfterMs?: number): number {
  const base = Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 500);
  return Math.max(base, retryAfterMs ?? 0);
}

function startOfMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** A demo tenant's live calls so far this UTC day, against DEMO_DAILY_AI_CALL_LIMIT (B94). */
export function demoCallsToday(scope: TenantDb, now: Date): Promise<number> {
  return aiCallsRepo.liveCallsSince(
    scope,
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
  );
}

interface AttemptRecord {
  resolved: Resolved;
  prompt: PromptVersion;
  input: unknown;
  result?: LlmResult<unknown>;
  parsed?: unknown;
  schemaValid: boolean;
  repairAttempted: boolean;
  error?: LlmError;
  confidence?: number | null;
  attempt: number;
  latencyMs?: number;
}

export async function callAi<K extends PromptKey>(
  runtime: AiRuntime,
  args: CallArgs<K>,
): Promise<AiOutcome<PromptOutput<K>>> {
  const def = PROMPTS[args.promptKey];
  // 1. Input validation failures are programmer errors: throw.
  const input = def.input.parse(args.input);
  const prompt = runtime.registry.get(args.promptKey, args.overrides?.promptVersion);
  const scope: TenantDb | null = args.ctx.tenantId
    ? forTenant(runtime.db, systemContext(args.ctx.tenantId, args.ctx.traceId, args.ctx.crewRoleKey ?? null))
    : null;
  const tenantRow = scope ? await tenantsRepo.getTenant(scope) : null;
  const tenantConfig = tenantRow ? parseTenantAiConfig(tenantRow.aiConfig) : {};
  // A demo tenant's dates are hashed relative to its anchor (D21), even when the caller gives none: the
  // worker's jobs run without one, and the recordings must match after a reset on another day.
  const anchor =
    args.ctx.anchor ?? (scope && tenantRow?.isDemo ? await tenantsRepo.demoAnchorInstant(scope) : null);
  const sleep = runtime.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = runtime.now();
  let attemptNo = 0;

  const record = async (a: AttemptRecord): Promise<string> => {
    // Replayed and generic answers cost nothing: offline demos must not eat into a tenant's budget (B44).
    // Record mode calls Gemini and returns its real model id, so it is costed like a live call.
    const billed = a.result
      ? { usage: a.result.usage, rawText: a.result.rawText, model: a.result.model }
      : (a.error?.billed ?? null);
    const isFake = billed ? billed.model.startsWith('fake:') : a.resolved.provider.id.startsWith('fake');
    const cost = billed ? (isFake ? 0 : costUsd(billed.usage, billed.model, runtime.pricing)) : null;
    if (cost === null && billed && !isFake) {
      runtime.log?.warn({ event: 'ai.unknown_model_price', model: billed.model }, 'No price for this model');
    }
    const row: aiCallsRepo.AiCallRecord = {
      crewRoleKey: args.ctx.crewRoleKey ?? null,
      promptKey: args.promptKey,
      promptVersion: a.prompt.version,
      provider: a.resolved.provider.id,
      model: a.result?.model ?? a.resolved.model,
      tier: a.resolved.tier,
      input: a.input,
      outputRaw: billed?.rawText ?? null,
      outputParsed: a.schemaValid ? (a.parsed ?? null) : null,
      schemaValid: a.schemaValid,
      repairAttempted: a.repairAttempted,
      errorKind: a.error ? (a.error.kind === 'max_tokens' ? 'provider_error' : a.error.kind) : null,
      errorMessage: a.error?.message ?? null,
      tokensIn: billed?.usage.inputTokens ?? null,
      tokensOut: billed ? billed.usage.outputTokens + (billed.usage.thinkingTokens ?? 0) : null,
      costUsd: cost,
      latencyMs: a.latencyMs ?? a.result?.latencyMs ?? null,
      confidence: a.confidence ?? null,
      traceId: args.ctx.traceId,
      jobId: args.jobId ?? null,
      subjectType: args.subject?.type ?? null,
      subjectId: args.subject?.id ?? null,
      attempt: a.attempt,
      replayOfId: args.replayOfId ?? null,
    };
    const id = scope
      ? await aiCallsRepo.recordAiCall(scope, row)
      : await aiCallsRepo.recordSystemAiCall(asSystem(runtime.db, args.ctx.traceId), row);
    if (scope && cost) (runtime.spendCache ?? sharedSpend).add(scope.tenantId, cost);
    runtime.log?.info({
      event: 'ai.call',
      promptKey: args.promptKey,
      promptVersion: a.prompt.version,
      provider: row.provider,
      model: row.model,
      tier: row.tier,
      attempt: a.attempt,
      schemaValid: a.schemaValid,
      errorKind: row.errorKind,
      latencyMs: row.latencyMs,
      tokensIn: row.tokensIn,
      tokensOut: row.tokensOut,
      costUsd: cost,
    });
    return id;
  };

  const run = async (tier: Tier, escalated: boolean): Promise<AiOutcome<PromptOutput<K>>> => {
    // 3. Provider, model and tier.
    // A model override applies to the first tier only, so escalation still moves to a stronger model.
    const resolved = runtime.providers.resolve(
      tier,
      tenantConfig,
      escalated ? { ...args.overrides, model: undefined } : args.overrides,
    );

    // 06 §3: client data reaches Gemini only once the paid tier is confirmed (free-tier data may be used
    // for training). Demo tenants and system calls are exempt.
    if (
      resolved.provider.id === 'gemini' &&
      tenantRow &&
      !tenantRow.isDemo &&
      (typeof runtime.requirePaidTier === 'function'
        ? await runtime.requirePaidTier()
        : runtime.requirePaidTier)
    ) {
      const error = new LlmError(
        'auth',
        'Gemini paid tier not confirmed (GEMINI_PAID_TIER_CONFIRMED or /ops): calls for client tenants are refused',
        false,
      );
      attemptNo++;
      const id = await record({
        resolved,
        prompt,
        input,
        schemaValid: false,
        repairAttempted: false,
        error,
        attempt: attemptNo,
      });
      return { ok: false, error, aiCallId: id };
    }

    // 4. Budget guard. A demo tenant is anyone's with the private link, on our paid key: it gets a daily
    // cap on live calls (replays are free) and then waits, like a budget hold, until the next UTC day.
    const demoLimit = runtime.demoDailyCallLimit ?? 0;
    if (scope && tenantRow?.isDemo && demoLimit > 0 && !resolved.provider.id.startsWith('fake')) {
      const today = await demoCallsToday(scope, now);
      if (today >= demoLimit) {
        runtime.log?.warn(
          { event: 'ai.demo_limit_reached', tenantId: scope.tenantId, calls: today, limit: demoLimit },
          'Demo tenant reached its daily AI call limit',
        );
        const error = new LlmError('budget_hold', DEMO_AI_LIMIT_REACHED, true);
        attemptNo++;
        const id = await record({
          resolved,
          prompt,
          input,
          schemaValid: false,
          repairAttempted: false,
          error,
          attempt: attemptNo,
        });
        return { ok: false, error, aiCallId: id };
      }
    }
    if (scope) {
      const spent = await (runtime.spendCache ?? sharedSpend).get(scope.tenantId, now.getTime(), () =>
        aiCallsRepo.spendSince(scope, startOfMonth(now)),
      );
      const state = budgetState(spent, tenantConfig.monthlyBudgetUsd ?? DEFAULT_MONTHLY_AI_BUDGET_USD);
      const lifted = tenantConfig.holdLiftedUntil ? new Date(tenantConfig.holdLiftedUntil) > now : false;
      if (!mayRun(state, prompt.priority, lifted)) {
        const error = new LlmError('budget_hold', 'Waiting for budget', true);
        attemptNo++;
        const id = await record({
          resolved,
          prompt,
          input,
          schemaValid: false,
          repairAttempted: false,
          error,
          attempt: attemptNo,
        });
        return { ok: false, error, aiCallId: id };
      }
    }

    // 5–6. Memory and rendering.
    const memory: MemoryForPrompt = scope
      ? await memoryRepo.memoryForPrompt(scope, {
          promptKey: args.promptKey,
          crewRoleKey: args.ctx.crewRoleKey ?? null,
          scope: args.memoryScope ?? {},
          maxRules: prompt.memory.maxRules,
          maxExamples: prompt.memory.maxExamples,
        })
      : { rules: [], examples: [] };
    const rendered = renderPrompt(prompt, input, memory, args.files ?? [], {
      exampleMaxChars: runtime.memoryExampleMaxChars ?? 2000,
    });
    const jsonSchema = toProviderJsonSchema(def.output);
    // The rendered prompt for reading, plus the structured input, files and memory scope a replay needs
    // to run the same call on another version or model (07 §4.3).
    const loggedInput = {
      system: rendered.system,
      parts: rendered.parts.map((p) =>
        'text' in p ? p : { fileId: p.file.fileId, mimeType: p.file.mimeType },
      ),
      memoryIds: rendered.memoryIds,
      promptInput: input,
      files: (args.files ?? []).map((f) => ({
        fileId: f.fileId,
        sha256: f.sha256,
        mimeType: f.mimeType,
        pageRange: f.pageRange ?? null,
      })),
      memoryScope: args.memoryScope ?? {},
      config: { temperature: prompt.temperature, schema: def.outputName, tier: prompt.tier },
    };
    let maxOutputTokens: number | undefined;
    let repairNote: string | null = null;
    let lastId: string | null = null;
    let lastError: LlmError | null = null;
    let maxTokensRetried = false;

    // 8. Call with retries; 9. parse and one repair attempt.
    for (let attempt = 0; attempt < MAX_ATTEMPTS + 1; attempt++) {
      attemptNo++;
      const parts = repairNote ? [...rendered.parts, { text: repairNote }] : rendered.parts;
      const started = Date.now();
      try {
        const result = await resolved.provider.generateStructured({
          model: resolved.model,
          system: rendered.system,
          parts,
          schema: def.output,
          jsonSchema,
          temperature: prompt.temperature,
          maxOutputTokens,
          timeoutMs: runtime.timeouts?.[tier] ?? DEFAULT_TIMEOUTS[tier],
          meta: {
            promptKey: args.promptKey,
            promptVersion: prompt.version,
            input,
            anchor,
          },
        });
        const parsed = def.output.safeParse(result.data);
        if (!parsed.success) {
          const error = new LlmError(
            'schema_invalid',
            parsed.error.issues
              .map((i) => `${i.path.join('.')}: ${i.message}`)
              .join('; ')
              .slice(0, 1000),
            false,
          );
          lastId = await record({
            resolved,
            prompt,
            input: repairNote ? { ...loggedInput, repairNote } : loggedInput,
            result,
            schemaValid: false,
            repairAttempted: repairNote !== null,
            error,
            attempt: attemptNo,
          });
          if (repairNote !== null) return { ok: false, error, aiCallId: lastId };
          repairNote = `Your previous answer did not match the schema: ${error.message}. Return corrected JSON only.`;
          continue;
        }
        // 10. Post-validation (evidence, number guard, reference validators).
        const checked = postValidate(
          args.promptKey,
          parsed.data as PromptOutput<K>,
          input as PromptInput<K>,
          runtime.now(),
        );
        if (!checked.ok) {
          const error = new LlmError('schema_invalid', checked.reason, false);
          lastId = await record({
            resolved,
            prompt,
            input: repairNote ? { ...loggedInput, repairNote } : loggedInput,
            result,
            parsed: parsed.data,
            schemaValid: false,
            repairAttempted: repairNote !== null,
            error,
            attempt: attemptNo,
          });
          if (repairNote !== null) return { ok: false, error, aiCallId: lastId };
          repairNote = `Your previous answer was rejected: ${checked.reason}. Return corrected JSON only.`;
          continue;
        }
        lastId = await record({
          resolved,
          prompt,
          input: loggedInput,
          result,
          parsed: checked.data,
          schemaValid: true,
          repairAttempted: repairNote !== null,
          confidence: checked.confidence,
          attempt: attemptNo,
        });
        // 13. Count memory use (not for replays: they never change production data).
        if (scope && !args.replayOfId && !args.readOnly)
          await memoryRepo.markMemoryUsed(scope, rendered.memoryIds, runtime.now());
        // 11. Escalate when unsure.
        if (
          prompt.escalateTo &&
          tier !== 'smart' &&
          !escalated &&
          checked.confidence < prompt.confidenceThreshold
        ) {
          const better = await run(prompt.escalateTo, true);
          if (better.ok) return better;
        }
        return {
          ok: true,
          data: checked.data,
          aiCallId: lastId,
          confidence: checked.confidence,
          model: result.model,
          escalated,
        };
      } catch (caught) {
        if (caught instanceof FixtureMissingError) throw caught;
        const error =
          caught instanceof LlmError ? caught : new LlmError('provider_error', String(caught), true);
        lastError = error;
        lastId = await record({
          resolved,
          prompt,
          input: loggedInput,
          schemaValid: false,
          repairAttempted: repairNote !== null,
          error,
          attempt: attemptNo,
          latencyMs: Date.now() - started,
        });
        if (error.kind === 'max_tokens' && !maxTokensRetried) {
          // Cut off: one more try with twice the room (06 §3).
          maxTokensRetried = true;
          maxOutputTokens = (maxOutputTokens ?? 8192) * 2;
          continue;
        }
        if (!error.retryable || attempt >= MAX_ATTEMPTS - 1) {
          const final =
            error.kind === 'max_tokens' ? new LlmError('provider_error', error.message, false) : error;
          return { ok: false, error: final, aiCallId: lastId };
        }
        await sleep(backoffMs(attempt, error.retryAfterMs));
      }
    }
    return {
      ok: false,
      error: lastError ?? new LlmError('provider_error', 'No answer', false),
      aiCallId: lastId,
    };
  };

  return run(args.overrides?.tier ?? prompt.tier, false);
}
