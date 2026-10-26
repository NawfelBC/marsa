import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { clockTime } from '@marsa/core/metrics';
import { composeAndSendBrief, handleOwnerReply } from '@marsa/crew';
import { crewSystemRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';

// brief.compose_and_send (02 §3.5): every 5 minutes, each tenant whose Chief of Staff works gets its brief
// once its local brief time has come (DST-safe: the time is compared in the tenant's zone). The demo's
// "Send brief now" queues it with `demoNow` for one tenant.

export const BRIEF_JOB = 'brief.compose_and_send' satisfies JobName;
export const OWNER_REPLY_JOB = 'brief.owner_reply' satisfies JobName;

const Payload = z.object({
  tenantId: z.uuid().nullish(),
  traceId: z.string().optional(),
  demoNow: z.boolean().optional(),
  /** "Send me a test" from Settings › Owner's brief: this user only, now. */
  testFor: z.uuid().optional(),
});

export interface BriefJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  /** Queues the approval executor (an owner's confirmed approval). */
  send?: (name: JobName, payload: Record<string, unknown>) => Promise<unknown>;
}

export function briefJob(deps: BriefJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'chief_of_staff');
    await eachTenant(targets, deps.log, 'brief.compose_and_send', async (t) => {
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
      const asked = data.demoNow || Boolean(data.testFor);
      if (mode === 'off' && !asked) return;
      if (!asked && clockTime(now, tenant.timezone) < rules.brief.time) return;
      const outcome = await composeAndSendBrief(
        { scope, ai: deps.ai, notifier: deps.notifier, rules, now, jobId: job.id, log: deps.log },
        {
          timeZone: tenant.timezone,
          ...(data.demoNow ? { demoNow: true } : {}),
          ...(data.testFor ? { testFor: data.testFor } : {}),
        },
      );
      if (outcome.kind === 'sent')
        deps.log.info({ event: 'brief.sent', tenantId: t.tenantId, recipients: outcome.recipients });
    });
  };
}

const ReplyPayload = z.object({
  tenantId: z.uuid(),
  traceId: z.string(),
  userId: z.uuid(),
  text: z.string().min(1).max(4000),
});

export function ownerReplyJob(deps: BriefJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ReplyPayload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'chief_of_staff'));
    const [rules, tenant, now] = await Promise.all([
      tenantsRepo.getRules(scope),
      tenantsRepo.getTenant(scope),
      tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
    ]);
    const outcome = await handleOwnerReply(
      {
        scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules,
        now,
        timeZone: tenant.timezone,
        jobId: job.id,
        log: deps.log,
        execute: async (approvalId) => {
          await deps.send?.('approval.execute', {
            approvalId,
            tenantId: data.tenantId,
            traceId: data.traceId,
          });
        },
      },
      { userId: data.userId, text: data.text },
    );
    deps.log.info({ event: 'brief.owner_reply', kind: outcome.kind });
  };
}
