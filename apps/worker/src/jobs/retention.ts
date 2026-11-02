import type { Clock } from '@marsa/core/clock';
import { retentionRepo, tenantAdminRepo, type SystemDb } from '@marsa/db';
import type { FileStorage } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';

// retention.purge (nightly, 06 §15, 07 §3.2): AI call inputs and outputs past the shorter of
// AI_CALLS_RETENTION_DAYS and the tenant's setting are cleared (metadata kept, pinned rows kept); raw
// emails past the tenant's `rawEmailDays` are deleted from storage. Settings › Data says the same.
// Companies whose scheduled deletion is 7 days old are deleted with all their data (B225).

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
    const companies = await purgeDueCompanies(system, deps);
    deps.log.info({ event: 'retention.purged', aiCalls, rawEmails, liveEvents, companies });
  };
}

/**
 * Each due company in its own transaction; one that fails is logged and tried again the next night, and
 * the others still go. Its stored files go after the commit, best effort (a key left holds bytes nothing
 * points at).
 */
async function purgeDueCompanies(
  system: SystemDb,
  deps: { storage: FileStorage; log: Logger },
): Promise<number> {
  let deleted = 0;
  for (const tenantId of await tenantAdminRepo.tenantsDueForDeletion(system)) {
    const purged = await tenantAdminRepo.purgeTenant(system, tenantId).catch((err: unknown) => {
      deps.log.error({ event: 'tenant.purge_failed', tenantId, err });
      return null;
    });
    if (!purged?.ok) continue;
    let left = 0;
    for (const key of purged.storageKeys)
      await deps.storage.delete(key).catch((err: unknown) => {
        left += 1;
        deps.log.warn({ event: 'tenant.file_left', tenantId, key, err });
      });
    deps.log.info({ event: 'tenant.deleted', tenantId, files: purged.storageKeys.length, filesLeft: left });
    deleted += 1;
  }
  return deleted;
}
