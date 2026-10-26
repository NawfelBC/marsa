import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { localParts } from '@marsa/core/time';
import { proposeRules } from '@marsa/crew';
import { crewSystemRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';

// `memory.detect_patterns` (02 §4.1, D20): nightly at 02:00 local, the corrections of every working
// tenant are searched for patterns and rules proposed for a person to confirm.

export const MEMORY_PATTERNS_JOB = 'memory.detect_patterns' satisfies JobName;

export interface MemoryJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
}

const Payload = z.object({
  tenantId: z.uuid().nullish(),
  traceId: z.string().optional(),
  /** "Run now" (the demo controls, tests): any hour. */
  force: z.boolean().optional(),
});

export function memoryPatternsJob(deps: MemoryJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.activeTenants(system);
    await eachTenant(targets, deps.log, MEMORY_PATTERNS_JOB, async (t) => {
      const scope = forTenant(deps.db, systemContext(t.tenantId, data.traceId ?? system.traceId));
      const [tenant, now] = await Promise.all([
        tenantsRepo.getTenant(scope),
        tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
      ]);
      if (!data.force && localParts(now, tenant.timezone).hour !== 2) return;
      const outcome = await proposeRules({ scope, ai: deps.ai, now, jobId: job.id, log: deps.log });
      deps.log.info({ event: 'memory.patterns', tenantId: t.tenantId, ...outcome });
    });
  };
}
