import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { AiUnavailable, processMessage, type Downstream } from '@marsa/crew';
import { forTenant, inboxRepo, mailSyncRepo, systemContext, tenantsRepo, type Db } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import { isJobName, type JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { mayQueueFor, reachesCrew } from '@marsa/core/rate-memory';
import { readHistoryMessage } from './rate-memory';

// message.received (02 §3.1): the Operations Coordinator processes one stored message. An AI outage
// leaves the message `new` and the queue retries (5 times over about 30 minutes, edge case 13); after
// the last attempt the message shows "Waiting for AI" and the job is failed in /ops with a Retry.
// Follow-up work goes to queues that exist (document reading, pricing and invoices arrive in M6–M8).

export const MESSAGE_JOB = 'message.received' satisfies JobName;

const Payload = z.object({ messageId: z.uuid(), tenantId: z.uuid(), traceId: z.string() });

export interface MessageJobDeps {
  db: Db;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  retryLimit: number;
  appNow?: string | undefined;
  /** Queues follow-up work in the same trace. */
  send: (
    job: JobName,
    payload: Record<string, unknown>,
    parent: { tenantId: string; traceId: string; jobId: string },
  ) => Promise<void>;
}

export const WAITING_FOR_AI = 'Waiting for AI: the provider was unavailable, retry from /ops/jobs';

export function messageReceivedJob(deps: MessageJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'operations_coordinator'));
    // A past email (M14 history import) is read for rate memory only, whatever the coordinator's mode.
    const message = await inboxRepo.getForProcessing(scope, data.messageId);
    if (message && !reachesCrew(message.source)) {
      try {
        await readHistoryMessage(
          {
            ai: deps.ai,
            log: deps.log,
            clock: deps.clock,
            send: (name, payload) =>
              deps.send(name, payload, { tenantId: data.tenantId, traceId: data.traceId, jobId: job.id }),
          },
          forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'pricing_officer')),
          { ...data, jobId: job.id },
        );
      } catch (error) {
        // The last attempt leaves the reason on the message, so messages.recover does not retry it forever.
        if (job.retryCount >= deps.retryLimit)
          await inboxRepo.applyProcessing(
            scope,
            data.messageId,
            {
              status: 'new',
              processingError:
                error instanceof Error && /unavailable|timeout|rate/i.test(error.message)
                  ? WAITING_FOR_AI
                  : `Processing failed: ${error instanceof Error ? error.message : String(error)}`.slice(
                      0,
                      500,
                    ),
            },
            undefined,
            { onlyIfNew: true },
          );
        throw error;
      }
      return;
    }
    if ((await tenantsRepo.crewMode(scope, 'operations_coordinator')) === 'off') {
      // Visible, and picked up again by messages.recover once the coordinator is on (B52).
      await inboxRepo.applyProcessing(
        scope,
        data.messageId,
        { status: 'new', processingError: mailSyncRepo.CREW_OFF_NOTE },
        undefined,
        { onlyIfNew: true },
      );
      deps.log.info({ event: 'message.skipped', reason: 'crew_off', messageId: data.messageId });
      return;
    }
    const [rules, now] = await Promise.all([
      tenantsRepo.getRules(scope),
      tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
    ]);
    let downstream: Downstream[] = [];
    try {
      const outcome = await processMessage(
        { scope, ai: deps.ai, notifier: deps.notifier, rules, now, jobId: job.id, log: deps.log },
        data.messageId,
      );
      if (outcome.kind === 'processed') downstream = outcome.downstream;
    } catch (error) {
      if (job.retryCount >= deps.retryLimit) {
        // The last attempt: the message shows why it waits, in the inbox and on Mission Control.
        const reason =
          error instanceof AiUnavailable
            ? WAITING_FOR_AI
            : `Processing failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
        await inboxRepo.applyProcessing(
          scope,
          data.messageId,
          { status: 'new', processingError: reason },
          undefined,
          {
            onlyIfNew: true,
          },
        );
      }
      throw error;
    }
    for (const d of downstream) {
      if (!isJobName(d.job) || !mayQueueFor(message?.source, d.job)) continue;
      await deps.send(d.job, d.payload, { tenantId: data.tenantId, traceId: data.traceId, jobId: job.id });
    }
  };
}
