import 'server-only';
import { createAiRuntime, demoCallsToday, parseTenantAiConfig, type AiRuntime } from '@marsa/ai';
import { tenantsRepo, type TenantDb } from '@marsa/db';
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

/** A live demo tenant past today's DEMO_DAILY_AI_CALL_LIMIT (B94): the app says so on every screen. */
export async function demoAiLimitReached(scope: TenantDb): Promise<boolean> {
  const limit = env().DEMO_DAILY_AI_CALL_LIMIT;
  if (limit <= 0) return false;
  const tenant = await tenantsRepo.getTenant(scope);
  if (!tenant.isDemo || isOfflineDemo(tenant)) return false;
  return (await demoCallsToday(scope, clock.now())) >= limit;
}
