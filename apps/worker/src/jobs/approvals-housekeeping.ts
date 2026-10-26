import { agedPriority } from '@marsa/core/approval-kinds';
import { neededBy } from '@marsa/core/chases';
import type { Clock } from '@marsa/core/clock';
import { LOCATION_GROUPS } from '@marsa/core/locations';
import { businessMinutesBetween } from '@marsa/core/ops/health';
import { localDateString } from '@marsa/core/time';
import {
  approvalExpiryRepo,
  approvalsRepo,
  crewSystemRepo,
  pricingRepo,
  quotesRepo,
  forTenant,
  systemContext,
  tenantsRepo,
  usersRepo,
  writeAudit,
  type Db,
  type SystemDb,
} from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import { currentTraceId, type Logger } from '@marsa/observability';

// approvals.expire (hourly), approvals.recover (every 5 minutes) and approvals.reprioritise (every 15
// minutes), across tenants. Expiry and aging judge each demo tenant on its own business clock, like its
// decisions (09 §1.3). Recovery re-queues approved approvals whose execution never ran, and fails
// executions a dead worker left half-done (a person then checks the outbox and decides on Retry).

export const EXPIRE_JOB = 'approvals.expire' satisfies JobName;
export const RECOVER_JOB = 'approvals.recover' satisfies JobName;
export const REPRIORITISE_JOB = 'approvals.reprioritise' satisfies JobName;

export interface HousekeepingDeps {
  db: Db;
  system: () => SystemDb;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
}

export function approvalsExpireJob(deps: HousekeepingDeps & { notifier?: Notifier }) {
  return async (): Promise<void> => {
    const system = deps.system();
    const demo = await approvalExpiryRepo.demoTenantIds(system);
    const expiredQuotes: Array<{ tenantId: string; quoteId: string; title: string }> = [];
    let expired = await approvalExpiryRepo.expireDueApprovals(system, deps.clock.now(), {
      excludeTenantIds: demo,
      expiredQuotes,
    });
    for (const tenantId of demo) {
      const scope = forTenant(deps.db, systemContext(tenantId, currentTraceId() ?? system.traceId));
      const now = await tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow);
      expired += await approvalExpiryRepo.expireDueApprovals(system, now, { tenantId, expiredQuotes });
    }
    if (expired > 0) deps.log.info({ event: 'approvals.expired', count: expired });
    // The re-price suggestion (02 §2.5.3): the sales team hears of each quote that expired unsent.
    for (const q of expiredQuotes) {
      if (!deps.notifier) break;
      const scope = forTenant(deps.db, systemContext(q.tenantId, currentTraceId() ?? system.traceId));
      // Only when the lane still has rates valid today: otherwise re-pricing would only ask partners.
      const quote = await quotesRepo.getQuoteDetail(scope, q.quoteId);
      if (!quote?.mode || !quote.originCode || !quote.destinationCode) continue;
      const today = localDateString(deps.clock.now(), 'UTC');
      const lane = await pricingRepo.ratesForLane(scope, {
        mode: quote.mode,
        origins: [quote.originCode, ...(LOCATION_GROUPS[quote.originCode] ?? [])],
        destinations: [quote.destinationCode, ...(LOCATION_GROUPS[quote.destinationCode] ?? [])],
      });
      if (!lane.some((rate) => rate.validFrom <= today && rate.validTo >= today)) continue;
      const sales = (await usersRepo.listUsers(scope)).filter(
        (u) => u.isActive && u.role !== 'operator' && (u.department === 'sales' || u.role === 'owner'),
      );
      if (sales.length === 0) continue;
      await deps.notifier
        .notify({
          tenantId: q.tenantId,
          recipients: sales.map((u) => ({ userId: u.id })),
          channels: ['in_app'],
          kind: 'system',
          title: `“${q.title}” expired before anyone sent it`,
          body: 'The rates for its lane are still valid: re-price it from the quote.',
          link: `/app/quotes/${q.quoteId}`,
          traceId: scope.ctx.traceId,
        })
        .catch((err: unknown) => deps.log.warn({ event: 'approvals.expired.notify_failed', err }));
    }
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

const URGENT_WITHIN_MS = 48 * 3_600_000;

/**
 * Priorities set when an approval was drafted go stale as it waits (02 §2.5.1): a quote request older than
 * two business hours, or a chase whose document is now needed within 48 hours, moves to the top.
 */
export function approvalsReprioritiseJob(deps: HousekeepingDeps) {
  return async (): Promise<void> => {
    const system = deps.system();
    for (const { tenantId } of await crewSystemRepo.activeTenants(system)) {
      const scope = forTenant(deps.db, systemContext(tenantId, currentTraceId() ?? system.traceId));
      const now = await tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow);
      const { general } = await tenantsRepo.getRules(scope);
      const week = {
        timeZone: general.timezone,
        workingDays: general.workingDays,
        workdayStart: general.workdayStart,
        workdayEnd: general.workdayEnd,
        publicHolidays: general.publicHolidays,
      };
      const { quotes, chases } = await approvalsRepo.agingCandidates(scope);
      const raised = [
        ...quotes.map((q) => ({
          ...q,
          next: agedPriority(q.kind, q.priority, {
            quoteRequestAgeBusinessMinutes: businessMinutesBetween(q.requestedAt, now, week),
          }),
        })),
        ...chases.map((c) => {
          const times = c.needs
            .map((n) =>
              neededBy(n, {
                id: n.id,
                direction: n.direction,
                etd: n.etd,
                eta: n.eta,
                cancelled: false,
              })?.getTime(),
            )
            .filter((t): t is number => t !== undefined);
          const soonest = times.length ? Math.min(...times) : null;
          return {
            ...c,
            next: agedPriority(c.kind, c.priority, {
              blockingDocumentWithin48h: soonest !== null && soonest - now.getTime() <= URGENT_WITHIN_MS,
            }),
          };
        }),
      ].filter((a) => a.next !== a.priority);
      for (const a of raised) {
        if (!(await approvalsRepo.raisePriority(scope, a.id, a.next, now))) continue;
        await writeAudit(scope, {
          action: 'approval.priority_raised',
          summary: `“${a.title}” is now ${a.next}`,
          subjectType: 'approval',
          subjectId: a.id,
          details: { from: a.priority, to: a.next },
        });
      }
      if (raised.length > 0)
        deps.log.info({ event: 'approvals.reprioritised', tenantId, count: raised.length });
    }
  };
}
