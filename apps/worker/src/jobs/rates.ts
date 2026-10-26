import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { addBusinessHours, procurementState } from '@marsa/core/freight';
import {
  chaseSlowPartners,
  noRepliesClosed,
  noRepliesYet,
  parseRateReply,
  priceFromPartnerRates,
  requestRates,
} from '@marsa/crew';
import {
  crewSystemRepo,
  forTenant,
  rateRequestsRepo,
  systemContext,
  tenantsRepo,
  type Db,
  type SystemDb,
} from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';
import { policyExecute, type SendJob } from './policy-execute';

// The Procurement Officer's queues (02 §3.7): `rates.request` drafts the partner requests for a quote
// without a rate, `rates.parse_reply` reads a partner's answer, and `rates.deadline_check` (every 15
// minutes) goes ahead with what came in when a deadline passes, or extends it once when nobody answered.

export const RATES_REQUEST_JOB = 'rates.request' satisfies JobName;
export const RATES_REPLY_JOB = 'rates.parse_reply' satisfies JobName;
export const RATES_DEADLINE_JOB = 'rates.deadline_check' satisfies JobName;

export interface RatesJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  /** Attachments of partner replies are read from here. */
  storage?: FileStorage;
  /** Queues the executor for a reminder a policy approved. */
  send?: SendJob;
}

async function setup(
  deps: RatesJobDeps,
  tenantId: string,
  traceId: string,
  role: 'procurement_officer' | 'pricing_officer',
) {
  const scope = forTenant(deps.db, systemContext(tenantId, traceId, role));
  const [mode, rules, tenant, now] = await Promise.all([
    tenantsRepo.crewMode(scope, role),
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
  ]);
  return { scope, off: mode === 'off' || mode === null, rules, now, timeZone: tenant.timezone };
}

const RequestPayload = z.object({ tenantId: z.uuid(), traceId: z.string(), quoteId: z.uuid() });
const ReplyPayload = z.object({ tenantId: z.uuid(), traceId: z.string(), messageId: z.uuid() });

export function ratesRequestJob(deps: RatesJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = RequestPayload.parse(job.data);
    const s = await setup(deps, data.tenantId, data.traceId, 'procurement_officer');
    if (s.off) return;
    const outcome = await requestRates(
      {
        scope: s.scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules: s.rules,
        now: s.now,
        timeZone: s.timeZone,
        jobId: job.id,
        log: deps.log,
      },
      { quoteId: data.quoteId },
    );
    deps.log.info({ event: 'rates.requested', quoteId: data.quoteId, ...outcome });
  };
}

export function ratesReplyJob(deps: RatesJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ReplyPayload.parse(job.data);
    const s = await setup(deps, data.tenantId, data.traceId, 'procurement_officer');
    if (s.off) return;
    const outcome = await parseRateReply(
      {
        scope: s.scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules: s.rules,
        now: s.now,
        timeZone: s.timeZone,
        jobId: job.id,
        log: deps.log,
        ...(deps.storage ? { storage: deps.storage } : {}),
      },
      { messageId: data.messageId },
    );
    deps.log.info({ event: 'rates.reply_parsed', messageId: data.messageId, kind: outcome.kind });
  };
}

const DeadlinePayload = z.object({ tenantId: z.uuid().nullish(), traceId: z.string().optional() });

export function ratesDeadlineJob(deps: RatesJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = DeadlinePayload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'procurement_officer');
    await eachTenant(targets, deps.log, RATES_DEADLINE_JOB, async (t) => {
      const s = await setup(deps, t.tenantId, data.traceId ?? system.traceId, 'procurement_officer');
      if (s.off) return;
      const procurement = {
        scope: s.scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules: s.rules,
        now: s.now,
        timeZone: s.timeZone,
        jobId: job.id,
        log: deps.log,
        ...policyExecute(deps.send, s.scope),
      };
      await chaseSlowPartners(procurement);
      for (const due of await rateRequestsRepo.pastDeadline(s.scope, s.now)) {
        const request = await rateRequestsRepo.requestByRef(s.scope, due.ref);
        if (!request) continue;
        const replied = request.recipients.filter((r) => r.status === 'replied').length;
        const extended = request.lane.extended === true;
        const state = procurementState({ replied, minResponses: 1, deadlinePassed: true, extended });
        if (state === 'proceed' && request.quoteId) {
          const pricing = await setup(deps, t.tenantId, data.traceId ?? system.traceId, 'pricing_officer');
          await priceFromPartnerRates(
            {
              scope: pricing.scope,
              ai: deps.ai,
              notifier: deps.notifier,
              rules: pricing.rules,
              now: pricing.now,
              timeZone: pricing.timeZone,
              jobId: job.id,
              log: deps.log,
            },
            { quoteId: request.quoteId },
          );
          await rateRequestsRepo.updateRequest(s.scope, request.id, { status: 'closed', now: s.now });
        } else if (state === 'extend') {
          const g = s.rules.general;
          const deadlineAt = addBusinessHours(s.now, s.rules.procurement.responseDeadlineBusinessHours, {
            timeZone: s.timeZone,
            workingDays: g.workingDays,
            publicHolidays: g.publicHolidays,
            workdayStart: g.workdayStart,
            workdayEnd: g.workdayEnd,
          });
          await rateRequestsRepo.updateRequest(s.scope, request.id, {
            deadlineAt,
            lane: { ...request.lane, extended: true },
            now: s.now,
          });
          await noRepliesYet(procurement, request, deadlineAt);
        } else if (state === 'hand_to_person') {
          await noRepliesClosed(procurement, request);
        }
      }
    });
  };
}
