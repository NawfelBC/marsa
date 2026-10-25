import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Clock } from '@marsa/core/clock';
import type { Env } from '@marsa/core/env';
import type { Db } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { SpendCache } from './budget';
import type { AiRuntime } from './call';
import { pricingFrom } from './cost';
import { promptRegistry } from './prompts/registry';
import { ProviderSet } from './provider/factory';
import type { FixtureStore } from './provider/fake';

// One AI runtime per process (web, worker, scripts), built from the validated env so every entry point
// resolves providers, prices and timeouts the same way.

/**
 * The recordings directory (packages/fixtures/recordings), found from the working directory upwards: in
 * a Next bundle `import.meta.url` no longer points at this package.
 */
export function findRecordingsDir(from: string = process.cwd()): string | undefined {
  let dir = from;
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'packages', 'fixtures', 'recordings');
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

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
    { fixtureStore: options.fixtureStore, fixturesDir: options.fixturesDir ?? findRecordingsDir() },
  );
  return {
    db: options.db,
    providers,
    registry: promptRegistry(),
    pricing: pricingFrom(env.AI_PRICING_JSON),
    log: options.log,
    now: () => options.clock.now(),
    spendCache: new SpendCache(),
  };
}
