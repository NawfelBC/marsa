import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { priceQuoteRequest } from '@marsa/crew';
import { forTenant, systemContext, tenantsRepo, type Db } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// The Pricing Officer's queue (02 §3.6): `quote.price` turns a quote request the Operations Coordinator
// classified into a priced draft reply waiting for a person. An AI outage retries; the quote is made once.

export const PRICE_JOB = 'quote.price' satisfies JobName;

const Payload = z.object({ tenantId: z.uuid(), traceId: z.string(), messageId: z.uuid() });

export interface QuoteJobDeps {
  db: Db;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  send?: (name: JobName, payload: Record<string, unknown>) => Promise<unknown>;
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
        ...(deps.send
          ? {
              send: async (name: 'rates.request', payload: Record<string, unknown>) =>
                void (await deps.send!(name, payload)),
            }
          : {}),
      },
      { messageId: data.messageId },
    );
    deps.log.info({ event: 'quote.priced', messageId: data.messageId, ...outcome });
  };
}
