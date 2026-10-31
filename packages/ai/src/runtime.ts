import type { Clock } from '@marsa/core/clock';
import type { Env } from '@marsa/core/env';
import { asSystem, platformSettingsRepo, type Db } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { SpendCache } from './budget';
import type { AiRuntime } from './call';
import { pricingFrom } from './cost';
import { promptRegistry } from './prompts/registry';
import { ProviderSet } from './provider/factory';
import { findRecordingsDir } from './provider/recordings-dir';
import type { FixtureStore } from './provider/fake';

/**
 * 06 §3: client data reaches Gemini only once the paid tier is confirmed. Every deployed environment holds
 * client tenants (a pilot may run on `demo` before production exists), so only local development and tests
 * skip the check; demo tenants are exempt inside `callAi()`. The operator's switch in /ops, once set,
 * wins over GEMINI_PAID_TIER_CONFIRMED (null: never set, the env decides).
 */
export function paidTierRequired(
  env: Pick<Env, 'APP_ENV' | 'GEMINI_PAID_TIER_CONFIRMED'>,
  opsConfirmed: boolean | null = null,
): boolean {
  return (
    (env.APP_ENV === 'production' || env.APP_ENV === 'demo') &&
    !(opsConfirmed ?? env.GEMINI_PAID_TIER_CONFIRMED)
  );
}

/** The /ops switch as last read; web and worker each see a flip within this long. */
const PAID_TIER_CACHE_MS = 30_000;

export function paidTierCheck(
  env: Pick<Env, 'APP_ENV' | 'GEMINI_PAID_TIER_CONFIRMED'>,
  db: Db,
  cacheMs = PAID_TIER_CACHE_MS,
): boolean | (() => Promise<boolean>) {
  // Local development and tests never require it, whatever the switch says: skip the read.
  if (!paidTierRequired(env, false)) return false;
  let cached: { at: number; required: boolean } | null = null;
  return async () => {
    // Wall time, not the clock: the demo's clock may be pinned to its anchor.
    const at = Date.now();
    if (cached && at - cached.at < cacheMs) return cached.required;
    const row = await platformSettingsRepo.getSetting(asSystem(db), 'gemini_paid_tier_confirmed');
    cached = { at, required: paidTierRequired(env, row?.enabled ?? null) };
    return cached.required;
  };
}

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
      recordOnlyMissing: env.AI_RECORD_ONLY_MISSING,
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
    requirePaidTier: paidTierCheck(env, options.db),
    demoDailyCallLimit: env.DEMO_DAILY_AI_CALL_LIMIT,
  };
}

export { findRecordingsDir } from './provider/recordings-dir';
