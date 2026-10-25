import type { Clock } from '@marsa/core/clock';
import { approvalExpiryRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import { currentTraceId, type Logger } from '@marsa/observability';

// approvals.expire (hourly) and approvals.recover (every 5 minutes), across tenants. Expiry judges each
// demo tenant on its own business clock, like its decisions (09 §1.3). Recovery re-queues approved
// approvals whose execution never ran, and fails executions a dead worker left half-done (a person then
// checks the outbox and decides on Retry).

export const EXPIRE_JOB = 'approvals.expire' satisfies JobName;
export const RECOVER_JOB = 'approvals.recover' satisfies JobName;

export interface HousekeepingDeps {
  db: Db;
  system: () => SystemDb;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
}

export function approvalsExpireJob(deps: HousekeepingDeps) {
  return async (): Promise<void> => {
    const system = deps.system();
    const demo = await approvalExpiryRepo.demoTenantIds(system);
    let expired = await approvalExpiryRepo.expireDueApprovals(system, deps.clock.now(), {
      excludeTenantIds: demo,
    });
    for (const tenantId of demo) {
      const scope = forTenant(deps.db, systemContext(tenantId, currentTraceId() ?? system.traceId));
      const now = await tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow);
      expired += await approvalExpiryRepo.expireDueApprovals(system, now, { tenantId });
    }
    if (expired > 0) deps.log.info({ event: 'approvals.expired', count: expired });
  };
}

export function approvalsRecoverJob(
  deps: HousekeepingDeps & {
    notifier: Notifier;
    requeue: (approval: { id: string; tenantId: string; traceId: string | null }) => Promise<void>;
  },
) {
  return async (): Promise<void> => {
    const system = deps.system();
    const now = deps.clock.now();
    for (const a of await approvalExpiryRepo.claimStuckApproved(system, now)) {
      await deps.requeue(a);
      deps.log.warn({ event: 'approvals.recover.requeued', approvalId: a.id, tenantId: a.tenantId });
    }
    for (const a of await approvalExpiryRepo.failInterrupted(system, now)) {
      deps.log.error({ event: 'approvals.recover.interrupted', approvalId: a.id, tenantId: a.tenantId });
      if (!a.decidedBy) continue;
      try {
        await deps.notifier.notify({
          tenantId: a.tenantId,
          recipients: [{ userId: a.decidedBy }],
          channels: ['in_app'],
          kind: 'approval_failed',
          title: `“${a.title}” may not have been sent`,
          body: a.error,
          link: `/app/approvals/${a.id}`,
          traceId: a.traceId ?? system.traceId,
        });
      } catch (err) {
        deps.log.warn({ event: 'approvals.recover.notify_failed', err });
      }
    }
  };
}
