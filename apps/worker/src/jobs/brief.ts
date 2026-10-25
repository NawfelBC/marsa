import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { clockTime } from '@marsa/core/metrics';
import { composeAndSendBrief } from '@marsa/crew';
import { crewSystemRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// brief.compose_and_send (02 §3.5): every 5 minutes, each tenant whose Chief of Staff works gets its brief
// once its local brief time has come (DST-safe: the time is compared in the tenant's zone). The demo's
// "Send brief now" queues it with `demoNow` for one tenant.

export const BRIEF_JOB = 'brief.compose_and_send' satisfies JobName;

const Payload = z.object({
  tenantId: z.uuid().optional(),
  traceId: z.string().optional(),
  demoNow: z.boolean().optional(),
});

export interface BriefJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
}

export function briefJob(deps: BriefJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'chief_of_staff');
    for (const t of targets) {
      const scope = forTenant(
        deps.db,
        systemContext(t.tenantId, data.traceId ?? system.traceId, 'chief_of_staff'),
      );
      const [mode, rules, tenant, now] = await Promise.all([
        tenantsRepo.crewMode(scope, 'chief_of_staff'),
        tenantsRepo.getRules(scope),
        tenantsRepo.getTenant(scope),
        tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
      ]);
      if (mode === 'off' && !data.demoNow) continue;
      if (!data.demoNow && clockTime(now, tenant.timezone) < rules.brief.time) continue;
      const outcome = await composeAndSendBrief(
        { scope, ai: deps.ai, notifier: deps.notifier, rules, now, jobId: job.id, log: deps.log },
        { timeZone: tenant.timezone, ...(data.demoNow ? { demoNow: true } : {}) },
      );
      if (outcome.kind === 'sent')
        deps.log.info({ event: 'brief.sent', tenantId: t.tenantId, recipients: outcome.recipients });
    }
  };
}
