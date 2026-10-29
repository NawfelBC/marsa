import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { emailTrackingSource, readTracking, scanFreeTime } from '@marsa/crew';
import { crewSystemRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';

// Tracking (FEATURES-WOW §6): `tracking.read` turns one carrier/airline status email or one arrival
// notice / delivery order into milestones (the email source); `tracking.free_time_scan` is the hourly
// free-time watch over every tenant whose Shipment Controller works.

export const TRACKING_READ_JOB = 'tracking.read' satisfies JobName;
export const FREE_TIME_JOB = 'tracking.free_time_scan' satisfies JobName;

const ReadPayload = z.object({
  tenantId: z.uuid(),
  traceId: z.string(),
  messageId: z.uuid().optional(),
  documentId: z.uuid().optional(),
});
const ScanPayload = z.object({ tenantId: z.uuid().nullish(), traceId: z.string().optional() });

export interface TrackingJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  send: (
    job: JobName,
    payload: Record<string, unknown>,
    options: { singletonKey?: string; singletonSeconds?: number; startAfterSeconds?: number },
  ) => Promise<void>;
}

async function context(
  deps: TrackingJobDeps,
  tenantId: string,
  traceId: string,
  role: 'operations_coordinator' | 'shipment_controller',
) {
  const scope = forTenant(deps.db, systemContext(tenantId, traceId, role));
  const [mode, rules, tenant, now] = await Promise.all([
    tenantsRepo.crewMode(scope, role),
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
  ]);
  return { scope, off: mode === 'off', rules, timeZone: tenant.timezone, now };
}

export function trackingReadJob(deps: TrackingJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ReadPayload.parse(job.data);
    const trigger = data.messageId
      ? { messageId: data.messageId }
      : data.documentId
        ? { documentId: data.documentId }
        : null;
    if (!trigger) return;
    const { scope, off, rules, timeZone, now } = await context(
      deps,
      data.tenantId,
      data.traceId,
      'operations_coordinator',
    );
    if (off) return;
    const source = emailTrackingSource({ scope, ai: deps.ai, timeZone, jobId: job.id });
    const outcomes = await readTracking(
      {
        scope,
        notifier: deps.notifier,
        rules,
        now,
        timeZone,
        log: deps.log,
        send: (name, payload) =>
          deps.send(
            name,
            { ...payload, tenantId: data.tenantId, traceId: data.traceId, parentJobId: job.id },
            {},
          ),
      },
      source,
      trigger,
    );
    if (outcomes.length) deps.log.info({ event: 'tracking.read', ...trigger, outcomes });
  };
}

export function freeTimeScanJob(deps: TrackingJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ScanPayload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'shipment_controller');
    await eachTenant(targets, deps.log, FREE_TIME_JOB, async (t) => {
      const { scope, off, rules, timeZone, now } = await context(
        deps,
        t.tenantId,
        data.traceId ?? system.traceId,
        'shipment_controller',
      );
      if (off) return;
      const outcome = await scanFreeTime({
        scope,
        notifier: deps.notifier,
        rules,
        now,
        timeZone,
        log: deps.log,
      });
      if (outcome.alerts || outcome.unknown)
        deps.log.info({ event: 'free_time.scanned', tenantId: t.tenantId, ...outcome });
    });
  };
}
