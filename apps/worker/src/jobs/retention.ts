import type { Clock } from '@marsa/core/clock';
import { retentionRepo, type SystemDb } from '@marsa/db';
import type { FileStorage } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';

// retention.purge (nightly, 06 §15, 07 §3.2): AI call inputs and outputs past the shorter of
// AI_CALLS_RETENTION_DAYS and the tenant's setting are cleared (metadata kept, pinned rows kept); raw
// emails past the tenant's `rawEmailDays` are deleted from storage. Settings › Data says the same.

export const RETENTION_JOB = 'retention.purge' satisfies JobName;

const BATCH = 500;

export function retentionPurgeJob(deps: {
  system: () => SystemDb;
  storage: FileStorage;
  clock: Clock;
  log: Logger;
  maxDays: number;
}) {
  return async (): Promise<void> => {
    const system = deps.system();
    const now = deps.clock.now();
    const aiCalls = await retentionRepo.purgeAiCallInputs(system, { now, maxDays: deps.maxDays });
    const liveEvents = await retentionRepo.purgeCrewEvents(system, { now });
    let rawEmails = 0;
    for (;;) {
      const batch = await retentionRepo.expiredRawEmails(system, { now, limit: BATCH });
      if (batch.length === 0) break;
      for (const m of batch) await deps.storage.delete(m.rawStorageKey!);
      await retentionRepo.forgetRawEmails(
        system,
        batch.map((m) => m.id),
      );
      rawEmails += batch.length;
      if (batch.length < BATCH) break;
    }
    deps.log.info({ event: 'retention.purged', aiCalls, rawEmails, liveEvents });
  };
}
