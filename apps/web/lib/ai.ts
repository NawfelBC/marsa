import 'server-only';
import { createAiRuntime, parseTenantAiConfig, type AiRuntime } from '@marsa/ai';
import { db, clock, env, logger } from './server';

// The web app's AI runtime (operator replays now; crew calls from server actions later). One per
// process, like the database pool.

const globalForAi = globalThis as unknown as { __marsaAi?: AiRuntime };

export function aiRuntime(): AiRuntime {
  globalForAi.__marsaAi ??= createAiRuntime({ env: env(), db: db(), clock, log: logger() });
  return globalForAi.__marsaAi;
}

/** A demo tenant answered from recordings (09 §3.5): its own switch, or AI_OFFLINE_MODE for everyone. */
export function isOfflineDemo(tenant: { isDemo: boolean; aiConfig: unknown }): boolean {
  return tenant.isDemo && (env().AI_OFFLINE_MODE || parseTenantAiConfig(tenant.aiConfig).offline === true);
}
