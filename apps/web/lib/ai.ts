import 'server-only';
import { createAiRuntime, type AiRuntime } from '@marsa/ai';
import { db, clock, env, logger } from './server';

// The web app's AI runtime (operator replays now; crew calls from server actions later). One per
// process, like the database pool.

const globalForAi = globalThis as unknown as { __marsaAi?: AiRuntime };

export function aiRuntime(): AiRuntime {
  globalForAi.__marsaAi ??= createAiRuntime({ env: env(), db: db(), clock, log: logger() });
  return globalForAi.__marsaAi;
}
