import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { answerWhatsApp } from '@marsa/crew';
import { forTenant, systemContext, tenantsRepo, type Db } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { policyExecute } from './policy-execute';
import { sendInContext } from './quotes';

// The Customer Service Officer's queue (02 §3.9): `concierge.reply` drafts the answer to a customer's
// WhatsApp (an approval, D7); a price request also goes to the Pricing Officer.

export const CONCIERGE_JOB = 'concierge.reply' satisfies JobName;

const Payload = z.object({ tenantId: z.uuid(), traceId: z.string(), messageId: z.uuid() });

export interface ConciergeJobDeps {
  db: Db;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  send?: (
    name: JobName,
    payload: Record<string, unknown>,
    options?: { startAfterSeconds?: number },
  ) => Promise<unknown>;
}

export function conciergeReplyJob(deps: ConciergeJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'customer_service_officer'));
    const [mode, rules, tenant, now] = await Promise.all([
      tenantsRepo.crewMode(scope, 'customer_service_officer'),
      tenantsRepo.getRules(scope),
      tenantsRepo.getTenant(scope),
      tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
    ]);
    if (mode === 'off' || mode === null) {
      // Nobody answers customers on WhatsApp then: say so once a message waits (it stays in the inbox).
      deps.log.warn({ event: 'concierge.not_hired', messageId: data.messageId });
      return;
    }
    const outcome = await answerWhatsApp(
      {
        scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules,
        now,
        wallNow: deps.clock.now(),
        timeZone: tenant.timezone,
        companyName: tenant.name,
        jobId: job.id,
        log: deps.log,
        ...(deps.send ? { send: sendInContext(deps.send, data) } : {}),
        ...policyExecute(deps.send, scope),
      },
      { messageId: data.messageId },
    );
    // Still in a burst (or a clock ran ahead): look again when the 20 s of quiet are over.
    if (outcome.kind === 'too_soon' && deps.send)
      await deps.send(CONCIERGE_JOB, data, { startAfterSeconds: outcome.waitSeconds });
    deps.log.info({ event: 'concierge.answered', messageId: data.messageId, ...outcome });
  };
}
