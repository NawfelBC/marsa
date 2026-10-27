import type { Clock } from '@marsa/core/clock';
import type { Env } from '@marsa/core/env';
import type { Db } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { SpendCache } from './budget';
import type { AiRuntime } from './call';
import { pricingFrom } from './cost';
import { promptRegistry } from './prompts/registry';
import { ProviderSet } from './provider/factory';
import { findRecordingsDir } from './provider/recordings-dir';
import type { FixtureStore } from './provider/fake';

// One AI runtime per process (web, worker, scripts), built from the validated env so every entry point
// resolves providers, prices and timeouts the same way.

export function createAiRuntime(options: {
  env: Env;
  db: Db;
  clock: Clock;
  log?: Logger;
  /** Tests and scripts that read or write recordings somewhere else. */
  fixtureStore?: FixtureStore;
  fixturesDir?: string;
  /** Overrides AI_PROVIDER / AI_FAKE_MODE for one script run (smoke check, recording). */
  provider?: 'gemini' | 'fake';
  fakeMode?: Env['AI_FAKE_MODE'];
}): AiRuntime {
  const { env } = options;
  const providers = new ProviderSet(
    {
      AI_PROVIDER: options.provider ?? env.AI_PROVIDER,
      GEMINI_API_KEY: env.GEMINI_API_KEY,
      AI_MODEL_FAST: env.AI_MODEL_FAST,
      AI_MODEL_SMART: env.AI_MODEL_SMART,
      AI_MODEL_EMBED: env.AI_MODEL_EMBED,
      AI_OFFLINE_MODE: env.AI_OFFLINE_MODE,
      AI_FAKE_MODE: options.fakeMode ?? env.AI_FAKE_MODE,
      GEMINI_INLINE_MAX_BYTES: env.GEMINI_INLINE_MAX_BYTES,
    },
    {
      fixtureStore: options.fixtureStore,
      fixturesDir: options.fixturesDir ?? findRecordingsDir(),
      fakeLatencyMs: env.AI_FAKE_LATENCY_MS,
      offlinePacing: { factor: env.AI_OFFLINE_LATENCY_FACTOR, minMs: env.AI_OFFLINE_MIN_LATENCY_MS },
      ...(env.AI_FIXTURE_MISS_DIR ? { missDir: env.AI_FIXTURE_MISS_DIR } : {}),
    },
  );
  return {
    db: options.db,
    providers,
    registry: promptRegistry(),
    pricing: pricingFrom(env.AI_PRICING_JSON),
    log: options.log,
    now: () => options.clock.now(),
    spendCache: new SpendCache(),
    requirePaidTier: env.APP_ENV === 'production' && !env.GEMINI_PAID_TIER_CONFIRMED,
    demoDailyCallLimit: env.DEMO_DAILY_AI_CALL_LIMIT,
  };
}

export { findRecordingsDir } from './provider/recordings-dir';
