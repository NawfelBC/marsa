import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { localDateString, localParts, weekdayOf } from '@marsa/core/time';
import { readPaymentReply, scanOverdue, type CreditDeps } from '@marsa/crew';
import { crewSystemRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import {
  createReceivablesReader,
  type FileStorage,
  type Notifier,
  type OutboundEnv,
} from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';

// The Credit Controller's queues (02 §3.11): `ar.overdue_scan` (hourly; acts at 10:00 local on working
// days, holidays excluded) and `ar.read_reply` (a customer's email about payment, from the Operations
// Coordinator).

export const AR_SCAN_JOB = 'ar.overdue_scan' satisfies JobName;
export const AR_REPLY_JOB = 'ar.read_reply' satisfies JobName;

export interface CreditJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  env: Pick<OutboundEnv, 'ENCRYPTION_KEY'>;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
}

async function setup(
  deps: CreditJobDeps,
  tenantId: string,
  traceId: string,
  jobId: string,
): Promise<{ off: boolean; credit: CreditDeps; workingDay: boolean; hour: number }> {
  const scope = forTenant(deps.db, systemContext(tenantId, traceId, 'credit_controller'));
  const [mode, rules, tenant, now] = await Promise.all([
    tenantsRepo.crewMode(scope, 'credit_controller'),
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
  ]);
  const accounting = await createReceivablesReader({
    scope,
    isDemo: tenant.isDemo,
    env: deps.env,
    storage: deps.storage,
    now: () => now,
  });
  const day = localDateString(now, tenant.timezone);
  return {
    off: mode === 'off' || mode === null,
    workingDay:
      rules.general.workingDays.includes(weekdayOf(day)) && !rules.general.publicHolidays.includes(day),
    hour: localParts(now, tenant.timezone).hour,
    credit: {
      scope,
      ai: deps.ai,
      notifier: deps.notifier,
      storage: deps.storage,
      accounting,
      rules,
      now,
      timeZone: tenant.timezone,
      jobId,
      log: deps.log,
    },
  };
}

const ScanPayload = z.object({
  tenantId: z.uuid().nullish(),
  traceId: z.string().optional(),
  /** "Run now" from the demo controls: no 10:00 or working-day guard. */
  force: z.boolean().optional(),
});

export function arScanJob(deps: CreditJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ScanPayload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'credit_controller');
    await eachTenant(targets, deps.log, AR_SCAN_JOB, async (t) => {
      const s = await setup(deps, t.tenantId, data.traceId ?? system.traceId, job.id);
      if (s.off) return;
      if (!data.force && (!s.workingDay || s.hour !== 10)) return;
      const outcome = await scanOverdue(s.credit);
      deps.log.info({ event: 'ar.scanned', tenantId: t.tenantId, ...outcome });
    });
  };
}

const ReplyPayload = z.object({ tenantId: z.uuid(), traceId: z.string(), messageId: z.uuid() });

export function arReplyJob(deps: CreditJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ReplyPayload.parse(job.data);
    const s = await setup(deps, data.tenantId, data.traceId, job.id);
    // With the Credit Controller off the email stays in the inbox for a person.
    if (s.off) return;
    const outcome = await readPaymentReply(s.credit, data.messageId);
    deps.log.info({ event: 'ar.reply_read', messageId: data.messageId, ...outcome });
  };
}
