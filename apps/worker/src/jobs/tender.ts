import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { parseTender, priceTender, type TenderDeps } from '@marsa/crew';
import { forTenant, systemContext, tenantsRepo, tendersRepo, type Db } from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// The Tender Analyst's queues (02 §3.12): `tender.parse` (an upload → the suggested mapping) and
// `tender.price` (a confirmed mapping → every lane priced or a gap, and the filled file). Both run in
// the worker, so a 5,000-lane tender never waits on a web request; the page polls the counts.

export const TENDER_PARSE_JOB = 'tender.parse' satisfies JobName;
export const TENDER_PRICE_JOB = 'tender.price' satisfies JobName;

export interface TenderJobDeps {
  db: Db;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  retryLimit: number;
}

const Payload = z.object({ tenantId: z.uuid(), traceId: z.string(), tenderId: z.uuid() });

async function setup(deps: TenderJobDeps, data: z.infer<typeof Payload>, jobId: string) {
  const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'tender_analyst'));
  const [mode, rules, tenant, now] = await Promise.all([
    tenantsRepo.crewMode(scope, 'tender_analyst'),
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
  ]);
  const crew: TenderDeps = {
    scope,
    ai: deps.ai,
    notifier: deps.notifier,
    storage: deps.storage,
    rules,
    now,
    timeZone: tenant.timezone,
    jobId,
    log: deps.log,
  };
  return { off: mode === 'off' || mode === null, crew };
}

/** After the last attempt the tender says so on its page instead of spinning for ever. */
async function failOnLastAttempt(deps: TenderJobDeps, job: Job<unknown>, crew: TenderDeps, error: unknown) {
  if (job.retryCount < deps.retryLimit) return;
  await tendersRepo.moveTender(crew.scope, (job.data as { tenderId: string }).tenderId, {
    from: ['parsing', 'pricing'],
    to: 'failed',
    error: 'The Tender Analyst could not finish: try again in a few minutes',
    now: crew.now,
  });
  deps.log.error({ event: 'tender.failed', err: error });
}

export function tenderParseJob(deps: TenderJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const { off, crew } = await setup(deps, data, job.id);
    if (off) return;
    try {
      const outcome = await parseTender(crew, data.tenderId);
      deps.log.info({ event: 'tender.parsed', tenderId: data.tenderId, ...outcome });
    } catch (error) {
      await failOnLastAttempt(deps, job, crew, error);
      throw error;
    }
  };
}

export function tenderPriceJob(deps: TenderJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const { off, crew } = await setup(deps, data, job.id);
    if (off) return;
    try {
      const outcome = await priceTender(crew, data.tenderId);
      deps.log.info({ event: 'tender.priced', tenderId: data.tenderId, ...outcome });
    } catch (error) {
      await failOnLastAttempt(deps, job, crew, error);
      throw error;
    }
  };
}
