import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { localParts } from '@marsa/core/time';
import { reviewShipment, scanClosing } from '@marsa/crew';
import { crewSystemRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';

// The Cost Controller's queue (02 §3.10): `margin.scan_closing` checks every shipment due a look once a
// day (from 06:00 local: the hourly run acts in that hour), or one shipment on demand (its page).

export const MARGIN_SCAN_JOB = 'margin.scan_closing' satisfies JobName;

const Payload = z.object({
  tenantId: z.uuid().nullish(),
  traceId: z.string().optional(),
  /** On demand: this shipment only, at any hour. */
  shipmentId: z.uuid().optional(),
  force: z.boolean().optional(),
});

export interface CostJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
}

export function marginScanJob(deps: CostJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'cost_controller');
    await eachTenant(targets, deps.log, MARGIN_SCAN_JOB, async (t) => {
      const scope = forTenant(
        deps.db,
        systemContext(t.tenantId, data.traceId ?? system.traceId, 'cost_controller'),
      );
      const [mode, rules, tenant, now] = await Promise.all([
        tenantsRepo.crewMode(scope, 'cost_controller'),
        tenantsRepo.getRules(scope),
        tenantsRepo.getTenant(scope),
        tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
      ]);
      if (mode === 'off' || mode === null) return;
      const costDeps = {
        scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules,
        now,
        jobId: job.id,
        log: deps.log,
      };
      if (data.shipmentId) {
        const outcome = await reviewShipment(costDeps, data.shipmentId);
        deps.log.info({ event: 'margin.reviewed', shipmentId: data.shipmentId, ...outcome });
        return;
      }
      if (!data.force && localParts(now, tenant.timezone).hour !== 6) return;
      const outcome = await scanClosing(costDeps);
      deps.log.info({ event: 'margin.scanned', tenantId: t.tenantId, ...outcome });
    });
  };
}
