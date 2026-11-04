import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { priceQuoteRequest, redraftForRule } from '@marsa/crew';
import { forTenant, systemContext, tenantsRepo, type Db } from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// The Pricing Officer's queue (02 §3.6): `quote.price` turns a quote request the Operations Coordinator
// classified into a priced draft reply waiting for a person. An AI outage retries; the quote is made once.

export const PRICE_JOB = 'quote.price' satisfies JobName;
export const REDRAFT_JOB = 'quote.redraft_for_rule' satisfies JobName;

const Payload = z.object({
  tenantId: z.uuid(),
  traceId: z.string(),
  messageId: z.uuid(),
  /** The customer's answer to the missing-details question: the same quote continues (B257). */
  answerMessageId: z.uuid().optional(),
});

export interface QuoteJobDeps {
  db: Db;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  send?: (name: JobName, payload: Record<string, unknown>) => Promise<unknown>;
  storage?: FileStorage;
}

/**
 * A follow-up job queued from a job carries that job's tenant and trace, so the next handler can scope
 * itself (its payload schema requires them).
 */
export function sendInContext(
  send: (name: JobName, payload: Record<string, unknown>) => Promise<unknown>,
  data: { tenantId: string; traceId: string },
) {
  return async (name: JobName, payload: Record<string, unknown>) =>
    void (await send(name, { ...payload, tenantId: data.tenantId, traceId: data.traceId }));
}

export function priceQuoteJob(deps: QuoteJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'pricing_officer'));
    const [mode, rules, tenant, now] = await Promise.all([
      tenantsRepo.crewMode(scope, 'pricing_officer'),
      tenantsRepo.getRules(scope),
      tenantsRepo.getTenant(scope),
      tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
    ]);
    if (mode === 'off' || mode === null) {
      deps.log.info({ event: 'quote.skipped', reason: 'crew_off', messageId: data.messageId });
      return;
    }
    const outcome = await priceQuoteRequest(
      {
        scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules,
        now,
        timeZone: tenant.timezone,
        jobId: job.id,
        log: deps.log,
        ...(deps.send ? { send: sendInContext(deps.send, data) } : {}),
        ...(deps.storage ? { storage: deps.storage } : {}),
      },
      {
        messageId: data.messageId,
        ...(data.answerMessageId ? { answerMessageId: data.answerMessageId } : {}),
      },
    );
    deps.log.info({ event: 'quote.priced', messageId: data.messageId, ...outcome });
  };
}

const RedraftPayload = z.object({ tenantId: z.uuid(), traceId: z.string(), memoryId: z.uuid() });

/** A rule a person confirmed: the customer's quotes still waiting are drafted again in its order. */
export function redraftForRuleJob(deps: QuoteJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = RedraftPayload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'pricing_officer'));
    const [mode, rules, tenant, now] = await Promise.all([
      tenantsRepo.crewMode(scope, 'pricing_officer'),
      tenantsRepo.getRules(scope),
      tenantsRepo.getTenant(scope),
      tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
    ]);
    if (mode === 'off' || mode === null) return;
    const outcome = await redraftForRule(
      {
        scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules,
        now,
        timeZone: tenant.timezone,
        jobId: job.id,
        log: deps.log,
      },
      { memoryId: data.memoryId },
    );
    deps.log.info({ event: 'quote.redrafted', memoryId: data.memoryId, count: outcome.redrafted.length });
  };
}
