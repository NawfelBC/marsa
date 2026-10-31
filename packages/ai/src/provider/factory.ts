import { join } from 'node:path';
import { findRecordingsDir } from './recordings-dir';
import { DirectoryFixtureStore, FakeLlmProvider, type FakeMode, type FixtureStore } from './fake';
import { GeminiProvider } from './gemini';
import type { LlmProvider, Tier } from './types';

// Which provider and model a call uses (06-ai-layer §5): the tenant's ai_config overrides, then the env
// defaults. Code names tiers, never models. Offline mode (env or the tenant switch) forces recorded
// answers so a walk-in demo works without network.

export interface AiEnv {
  AI_PROVIDER: 'gemini' | 'fake';
  GEMINI_API_KEY?: string;
  AI_MODEL_FAST?: string;
  AI_MODEL_SMART?: string;
  AI_MODEL_EMBED?: string;
  AI_OFFLINE_MODE: boolean;
  AI_FAKE_MODE: FakeMode;
  GEMINI_INLINE_MAX_BYTES: number;
}

export interface TenantAiConfig {
  provider?: 'gemini' | 'fake';
  models?: Partial<Record<Tier, string>>;
  offline?: boolean;
  monthlyBudgetUsd?: number;
  /** Operator lifted the budget hold until this instant (ISO). */
  holdLiftedUntil?: string;
}

export function parseTenantAiConfig(raw: unknown): TenantAiConfig {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const models = (c.models && typeof c.models === 'object' ? c.models : {}) as Record<string, unknown>;
  return {
    provider: c.provider === 'gemini' || c.provider === 'fake' ? c.provider : undefined,
    models: Object.fromEntries(
      (['fast', 'smart', 'embed'] as const).flatMap((t) =>
        typeof models[t] === 'string' ? [[t, models[t]]] : [],
      ),
    ),
    offline: c.offline === true,
    monthlyBudgetUsd: typeof c.monthlyBudgetUsd === 'number' ? c.monthlyBudgetUsd : undefined,
    holdLiftedUntil: typeof c.holdLiftedUntil === 'string' ? c.holdLiftedUntil : undefined,
  };
}

export interface Resolved {
  provider: LlmProvider;
  model: string;
  tier: Tier;
}

export class ProviderSet {
  private gemini: GeminiProvider | undefined;
  private readonly fakes = new Map<FakeMode, FakeLlmProvider>();
  private readonly store: FixtureStore;

  constructor(
    private readonly env: AiEnv,
    options: {
      fixtureStore?: FixtureStore;
      fixturesDir?: string;
      fakeLatencyMs?: number;
      /** Offline demo pacing (09 §3.5); without it offline answers come at `fakeLatencyMs`. */
      offlinePacing?: { factor: number; minMs: number };
      /** AI_FIXTURE_MISS_DIR: inputs that found no recording are written here. */
      missDir?: string;
      /** AI_RECORD_ONLY_MISSING: record mode keeps existing recordings. */
      recordOnlyMissing?: boolean;
    } = {},
  ) {
    this.store =
      options.fixtureStore ??
      new DirectoryFixtureStore(
        options.fixturesDir ??
          findRecordingsDir() ??
          join(process.cwd(), 'packages', 'fixtures', 'recordings'),
      );
    this.fakeLatencyMs = options.fakeLatencyMs ?? 0;
    this.offlinePacing = options.offlinePacing;
    this.missDir = options.missDir;
    this.recordOnlyMissing = options.recordOnlyMissing ?? false;
  }

  private readonly recordOnlyMissing: boolean;

  private readonly missDir: string | undefined;

  private readonly fakeLatencyMs: number;
  private readonly offlinePacing: { factor: number; minMs: number } | undefined;
  private offlineFake: FakeLlmProvider | undefined;

  /** The provider of offline mode: recorded answers only, paced like the real thing. */
  offline(): FakeLlmProvider {
    if (!this.offlinePacing) return this.fake('replay');
    this.offlineFake ??= new FakeLlmProvider({
      mode: 'replay',
      store: this.store,
      replayPacing: this.offlinePacing,
      ...(this.missDir ? { missDir: this.missDir } : {}),
    });
    return this.offlineFake;
  }

  private geminiProvider(): GeminiProvider {
    if (!this.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set');
    this.gemini ??= new GeminiProvider({
      apiKey: this.env.GEMINI_API_KEY,
      inlineMaxBytes: this.env.GEMINI_INLINE_MAX_BYTES,
    });
    return this.gemini;
  }

  fake(mode: FakeMode): FakeLlmProvider {
    let fake = this.fakes.get(mode);
    if (!fake) {
      fake = new FakeLlmProvider({
        mode,
        store: this.store,
        delegate: mode === 'record' ? this.geminiProvider() : undefined,
        latencyMs: this.fakeLatencyMs,
        ...(mode === 'record' && this.recordOnlyMissing ? { onlyMissing: true } : {}),
        ...(this.missDir ? { missDir: this.missDir } : {}),
      });
      this.fakes.set(mode, fake);
    }
    return fake;
  }

  resolve(
    tier: Tier,
    tenant: TenantAiConfig = {},
    override?: { provider?: string; model?: string },
  ): Resolved {
    const offline = this.env.AI_OFFLINE_MODE || tenant.offline === true;
    const providerId = offline ? 'fake' : (override?.provider ?? tenant.provider ?? this.env.AI_PROVIDER);
    const envModel = {
      fast: this.env.AI_MODEL_FAST,
      smart: this.env.AI_MODEL_SMART,
      embed: this.env.AI_MODEL_EMBED,
    }[tier];
    const model = override?.model ?? tenant.models?.[tier] ?? envModel ?? `fake-${tier}`;
    if (providerId === 'gemini') return { provider: this.geminiProvider(), model, tier };
    return { provider: offline ? this.offline() : this.fake(this.env.AI_FAKE_MODE), model, tier };
  }
}
