import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { scanRequirements } from '@marsa/crew';
import { crewSystemRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';
import { policyExecute, type SendJob } from './policy-execute';

// requirements.scan (02 §3.3): hourly over every tenant whose Shipment Controller works, or one shipment
// when the payload names it (a stage change, "Advance time" in the demo). Chases are drafted for approval;
// an AI outage only means the code's own wording.

export const REQUIREMENTS_JOB = 'requirements.scan' satisfies JobName;

const Payload = z.object({
  tenantId: z.uuid().nullish(),
  shipmentId: z.uuid().optional(),
  traceId: z.string().optional(),
});

export interface RequirementsJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  send?: SendJob;
}

export function requirementsScanJob(deps: RequirementsJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'shipment_controller');
    await eachTenant(targets, deps.log, 'requirements.scan', async (t) => {
      const scope = forTenant(
        deps.db,
        systemContext(t.tenantId, data.traceId ?? system.traceId, 'shipment_controller'),
      );
      const [mode, rules, tenant, now] = await Promise.all([
        tenantsRepo.crewMode(scope, 'shipment_controller'),
        tenantsRepo.getRules(scope),
        tenantsRepo.getTenant(scope),
        tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
      ]);
      if (mode === 'off') return;
      const outcome = await scanRequirements(
        {
          scope,
          ai: deps.ai,
          notifier: deps.notifier,
          rules,
          now,
          jobId: job.id,
          log: deps.log,
          ...policyExecute(deps.send, scope),
        },
        { timeZone: tenant.timezone, ...(data.shipmentId ? { shipmentId: data.shipmentId } : {}) },
      );
      if (outcome.drafted.length || outcome.escalated.length) {
        deps.log.info({ event: 'requirements.scanned', tenantId: t.tenantId, ...outcome });
      }
    });
  };
}
