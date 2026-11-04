import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { draftAdvisoryActions, readAdvisory } from '@marsa/crew';
import { advisoriesRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import { JOBS, type JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import type { SendJob } from './policy-execute';

// Disruption Watch (M16, B264): `advisory.read` reads a carrier advisory (an email the Operations
// Coordinator sorted as one, an uploaded PDF, pasted text) and, when it affects anything, queues
// `advisory.draft`: the customer notices and revised quotes, once per advisory, for approval.
export const ADVISORY_READ_JOB = 'advisory.read' satisfies JobName;
export const ADVISORY_DRAFT_JOB = 'advisory.draft' satisfies JobName;

export interface AdvisoryJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  storage?: FileStorage;
  send?: SendJob;
}

const Payload = z.object({ tenantId: z.uuid(), traceId: z.string(), advisoryId: z.uuid() });
// From the Operations Coordinator: the email, whose advisory row is made here (once per email).
const ReadPayload = z.union([
  Payload,
  z.object({ tenantId: z.uuid(), traceId: z.string(), messageId: z.uuid() }),
]);

async function setup(deps: AdvisoryJobDeps, tenantId: string, traceId: string) {
  const scope = forTenant(deps.db, systemContext(tenantId, traceId, 'shipment_controller'));
  const [mode, rules, tenant, now] = await Promise.all([
    tenantsRepo.crewMode(scope, 'shipment_controller'),
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
  ]);
  return { scope, off: mode === 'off' || mode === null, rules, now, timeZone: tenant.timezone };
}

const crewDeps = (deps: AdvisoryJobDeps, s: Awaited<ReturnType<typeof setup>>, jobId: string) => ({
  scope: s.scope,
  ai: deps.ai,
  notifier: deps.notifier,
  rules: s.rules,
  now: s.now,
  timeZone: s.timeZone,
  jobId,
  log: deps.log,
  ...(deps.storage ? { storage: deps.storage } : {}),
});

export function advisoryReadJob(deps: AdvisoryJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ReadPayload.parse(job.data);
    const s = await setup(deps, data.tenantId, data.traceId);
    if (s.off) return;
    const advisoryId =
      'advisoryId' in data
        ? data.advisoryId
        : (
            await advisoriesRepo.createAdvisory(s.scope, {
              source: 'email',
              messageId: data.messageId,
              now: s.now,
            })
          ).id;
    let outcome: Awaited<ReturnType<typeof readAdvisory>>;
    try {
      outcome = await readAdvisory(crewDeps(deps, s, job.id), { advisoryId });
    } catch (error) {
      // The last attempt: the page says it could not be read (and offers to read it again).
      if (((job as { retryCount?: number }).retryCount ?? 0) >= JOBS[ADVISORY_READ_JOB].retryLimit)
        await advisoriesRepo.saveReading(s.scope, advisoryId, {
          status: 'failed',
          error: 'The AI could not be reached: read it again in a moment',
          now: s.now,
        });
      throw error;
    }
    deps.log.info({ event: 'advisory.read', advisoryId, kind: outcome.kind });
    if (outcome.kind === 'read' && outcome.impacts > 0)
      await deps.send?.(
        ADVISORY_DRAFT_JOB,
        { tenantId: data.tenantId, traceId: data.traceId, advisoryId },
        {},
      );
  };
}

export function advisoryDraftJob(deps: AdvisoryJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const s = await setup(deps, data.tenantId, data.traceId);
    if (s.off) return;
    const outcome = await draftAdvisoryActions(crewDeps(deps, s, job.id), { advisoryId: data.advisoryId });
    deps.log.info({ event: 'advisory.drafted', advisoryId: data.advisoryId, ...outcome });
  };
}
