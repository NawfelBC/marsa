import { CREW } from '@marsa/core/crew';
import { newTraceId, traceShortCode } from '@marsa/core/trace';
import type { Clock } from '@marsa/core/clock';
import { forTenant, notificationsRepo, systemContext, usersRepo, type Db } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import { JOBS, type JobDefinition } from '@marsa/jobs';
import { getContext, type Logger } from '@marsa/observability';

// "A crew member needing attention" (02 §2.13): when one of its jobs fails for good, the tenant's
// managers and owners hear about it in-app, at most once every six hours per crew member (a failing
// schedule would otherwise notify every run). The Crew page shows the same "Needs attention" chip.

const QUIET_MS = 6 * 3_600_000;

export function crewAttention(deps: { db: Db; notifier: Notifier; clock: Clock; log: Logger }) {
  return async (input: { tenantId: string; jobName: string; error: string }): Promise<void> => {
    const role = (JOBS as Record<string, JobDefinition>)[input.jobName]?.crewRoleKey;
    if (!role) return;
    try {
      const scope = forTenant(deps.db, systemContext(input.tenantId, getContext()?.traceId ?? newTraceId()));
      const link = `/app/crew/${role}`;
      const since = new Date(deps.clock.now().getTime() - QUIET_MS);
      if (await notificationsRepo.sentSince(scope, { kind: 'crew_attention', link, since })) return;
      const leads = (await usersRepo.listUsers(scope)).filter(
        (u) => u.isActive && (u.role === 'owner' || u.role === 'manager'),
      );
      if (leads.length === 0) return;
      await deps.notifier.notify({
        tenantId: input.tenantId,
        recipients: leads.map((u) => ({ userId: u.id })),
        channels: ['in_app'],
        kind: 'crew_attention',
        title: `${CREW[role].title} needs attention`,
        // Internal details stay in the error log; the trace code finds them for the operator.
        body: `A task could not be finished. Your operator has the details (reference ${traceShortCode(scope.ctx.traceId)}).`,
        link,
        traceId: scope.ctx.traceId,
      });
    } catch (err) {
      // Telling people is best effort: the failure itself is already in job_events and error_events.
      deps.log.warn({ event: 'crew_attention.notify_failed', err });
    }
  };
}
