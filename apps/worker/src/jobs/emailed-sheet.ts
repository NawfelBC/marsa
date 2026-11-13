import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { proposeEmailedSheet } from '@marsa/crew';
import { forTenant, systemContext, tenantsRepo, type Db } from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// ratesheet.propose (B281): a file the Documentation Officer identified as a rate sheet is read by the
// Pricing Officer and offered as "Import this rate sheet?". Off when the Pricing Officer is off.

export const EMAILED_SHEET_JOB = 'ratesheet.propose' satisfies JobName;

const Payload = z.object({ tenantId: z.uuid(), traceId: z.string(), fileId: z.uuid() });

export interface EmailedSheetJobDeps {
  db: Db;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
}

export function emailedSheetJob(deps: EmailedSheetJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'pricing_officer'));
    const [mode, rules, tenant, now] = await Promise.all([
      tenantsRepo.crewMode(scope, 'pricing_officer'),
      tenantsRepo.getRules(scope),
      tenantsRepo.getTenant(scope),
      tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
    ]);
    if (mode === null || mode === 'off') {
      deps.log.info({ event: 'ratesheet.skipped', reason: 'crew_off', fileId: data.fileId });
      return;
    }
    const outcome = await proposeEmailedSheet(
      {
        scope,
        ai: deps.ai,
        storage: deps.storage,
        notifier: deps.notifier,
        rules,
        now,
        timeZone: tenant.timezone,
        jobId: job.id,
        log: deps.log,
      },
      { fileId: data.fileId },
    );
    deps.log.info({ event: 'ratesheet.proposed', fileId: data.fileId, outcome: outcome.kind });
  };
}
