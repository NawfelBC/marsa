import { Writable } from 'node:stream';
import { createAiRuntime, type AiRuntime } from '@marsa/ai';
import { systemClock } from '@marsa/core/clock';
import { loadEnv, type Env } from '@marsa/core/env';
import { connect, type Db } from '@marsa/db';
import { createStorage } from '@marsa/integrations';
import { createLogger, type Logger } from '@marsa/observability';
import type { ShadowDeps } from '../shadow-run';

// What the shadow-run scripts share: arguments, and the worker's resources built from the environment.
// `--provider fake` replays recorded answers (offline, no network); `--record` calls Gemini and records.

export function arg(name: string): string | undefined {
  const argv = process.argv;
  const inline = argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] && !argv[at + 1]!.startsWith('--') ? argv[at + 1] : undefined;
}

export function shadowResources(defaultProvider?: 'gemini' | 'fake'): {
  env: Env;
  db: Db;
  deps: ShadowDeps;
  ai: AiRuntime;
  log: Logger;
  label: string;
} {
  const env = loadEnv();
  const record = process.argv.includes('--record');
  const provider = record
    ? 'fake'
    : ((arg('provider') as 'gemini' | 'fake' | undefined) ?? defaultProvider ?? env.AI_PROVIDER);
  const quiet = !process.argv.includes('--verbose');
  const log = createLogger({
    service: 'script',
    env: env.APP_ENV,
    level: quiet ? 'warn' : env.LOG_LEVEL,
    ...(quiet ? {} : { pretty: true }),
    ...(quiet ? { destination: new Writable({ write: (_c, _e, d) => d() }) } : {}),
  });
  const db = connect(env.DATABASE_URL, { max: 8, applicationName: 'marsa-shadow-run' });
  // Offline replay without the demo's pacing: a shadow run reads a whole month at once.
  const ai = createAiRuntime({
    env: { ...env, AI_FAKE_LATENCY_MS: 0 },
    db,
    clock: systemClock,
    log,
    provider,
    ...(record
      ? { fakeMode: 'record' as const }
      : provider === 'fake'
        ? { fakeMode: 'replay' as const }
        : {}),
  });
  const label = record ? 'gemini (recording)' : provider === 'fake' ? 'recorded answers (offline)' : provider;
  return {
    env,
    db,
    ai,
    log,
    label,
    deps: {
      db,
      ai,
      storage: createStorage(env),
      clock: systemClock,
      log,
      concurrency: env.AI_MAX_CONCURRENCY,
    },
  };
}
