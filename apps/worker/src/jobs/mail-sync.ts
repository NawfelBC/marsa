import type { Clock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import {
  forTenant,
  inboxRepo,
  mailSyncRepo,
  systemContext,
  usersRepo,
  writeAudit,
  type Db,
  type SystemDb,
} from '@marsa/db';
import {
  createMailboxReader,
  createSubscription,
  graphClientState,
  ingestEmail,
  renewSubscription,
  SUBSCRIPTION_LIFETIME_MS,
  type FileStorage,
  type GraphTokenProvider,
  type InboundEnv,
  type InternalMessage,
  type MailboxReader,
  type Notifier,
} from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// mail.sync (02 §3.1 step 1, 04 §5): every 2 minutes the cron fans out one job per active mailbox, and
// Graph webhooks queue the same job for their mailbox. A run reads what is new since the stored cursor,
// stores each message once with its attachments, queues message.received for new ones, and only then
// moves the cursor. A broken connection (consent revoked, secret expired, edge case 14) turns the
// connection to `error` and tells the owner and the operator once; the cursor stays, so nothing is
// missed after reconnecting.

export const SYNC_JOB = 'mail.sync' satisfies JobName;
export const RENEW_JOB = 'graph.subscriptions_renew' satisfies JobName;
export const BATCH_JOB = 'mail.batch_summary' satisfies JobName;
export const RECOVER_MESSAGES_JOB = 'messages.recover' satisfies JobName;

type Send = (
  job: JobName,
  payload: Record<string, unknown>,
  options?: {
    singletonKey?: string;
    singletonSeconds?: number;
    startAfterSeconds?: number;
    priority?: number;
  },
) => Promise<void>;

export interface MailDeps {
  db: Db;
  system: () => SystemDb;
  storage: FileStorage;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  env: InboundEnv & { APP_URL: string; AUTH_SECRET: string };
  graphTokens: GraphTokenProvider | null;
  send: Send;
  /** Tests inject a reader instead of a provider. */
  readerFor?: (mailbox: { address: string; kind: string }) => MailboxReader | null;
}

const SyncPayload = z.object({
  mailboxId: z.uuid().optional(),
  tenantId: z.uuid().nullish(),
  traceId: z.string().optional(),
});

/** Messages a webhook burst or the cron may ask for at once collapse into one run per minute. */
const SYNC_WINDOW_SECONDS = 60;

export function mailSyncJob(deps: MailDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = SyncPayload.parse(job.data);
    if (!data.mailboxId || !data.tenantId) {
      // The cron syncs every company; a company's own request ("Process now" in Outlook) only its own.
      const mailboxes = (await mailSyncRepo.activeMailboxes(deps.system())).filter(
        (m) => !data.tenantId || m.tenantId === data.tenantId,
      );
      for (const m of mailboxes) {
        await deps.send(
          SYNC_JOB,
          { mailboxId: m.mailboxId, tenantId: m.tenantId, traceId: newTraceId() },
          { singletonKey: `mail.sync:${m.mailboxId}`, singletonSeconds: SYNC_WINDOW_SECONDS },
        );
      }
      return;
    }
    await syncMailbox(deps, data.mailboxId, data.tenantId, data.traceId ?? newTraceId());
  };
}

/** How far back the first sync of a mailbox reads (B52): recent mail, never years of it. */
export const INITIAL_SYNC_DAYS = 7;

export async function syncMailbox(deps: MailDeps, mailboxId: string, tenantId: string, traceId: string) {
  const scope = forTenant(deps.db, systemContext(tenantId, traceId, 'operations_coordinator'));
  const row = await mailSyncRepo.mailboxForSync(scope, mailboxId);
  if (!row || !row.mailbox.isActive || row.connection.status !== 'connected') return;
  // A server without the provider's app credentials is the operator's to fix, not the client's: their
  // connection is not marked broken and they are not told to reconnect (B52).
  const serverReady =
    deps.readerFor !== undefined ||
    (row.connection.kind === 'outlook'
      ? deps.graphTokens !== null
      : Boolean(deps.env.GOOGLE_CLIENT_ID && deps.env.GOOGLE_CLIENT_SECRET));
  if (!serverReady) {
    deps.log.warn({ event: 'mail.server_not_configured', kind: row.connection.kind, mailboxId });
    return;
  }
  const reader =
    deps.readerFor?.({ address: row.mailbox.address, kind: row.connection.kind }) ??
    (() => {
      const r = createMailboxReader({
        connection: row.connection,
        mailbox: row.mailbox,
        env: deps.env,
        traceId,
        graphTokens: deps.graphTokens,
      });
      return r.ok ? r.value : r.error;
    })();
  if (!reader || !('listNewMessages' in reader)) {
    await broken(deps, scope, mailboxId, reader?.message ?? 'This mailbox cannot be read', traceId);
    return;
  }

  try {
    await readPage(deps, scope, row, reader, tenantId, traceId);
  } catch (error) {
    // Visible in Settings › Connections, not only in the logs; the queue retries.
    await mailSyncRepo.markSyncError(scope, mailboxId, {
      message: error instanceof Error ? error.message : String(error),
      connectionBroken: false,
      at: deps.clock.now(),
    });
    throw error;
  }
}

async function readPage(
  deps: MailDeps,
  scope: ReturnType<typeof forTenant>,
  row: NonNullable<Awaited<ReturnType<typeof mailSyncRepo.mailboxForSync>>>,
  reader: MailboxReader,
  tenantId: string,
  traceId: string,
) {
  const mailboxId = row.mailbox.id;
  const now = deps.clock.now();
  // First sync: the last few days. An expired cursor: since the last successful sync, a day of margin.
  const window = (lastSyncAt: Date | null) =>
    new Date(
      (lastSyncAt?.getTime() ?? now.getTime() - INITIAL_SYNC_DAYS * 86_400_000) -
        (lastSyncAt ? 86_400_000 : 0),
    );
  let page = await reader.listNewMessages(row.mailbox.syncCursor, {
    since: row.mailbox.syncCursor ? undefined : window(null),
  });
  if (!page.ok && page.error.kind === 'cursor_expired') {
    // Start over for the window: the provider forgot our position; stored messages are not stored again.
    await mailSyncRepo.resetCursor(scope, mailboxId);
    page = await reader.listNewMessages(null, { since: window(row.mailbox.lastSyncAt) });
  }
  if (!page.ok) {
    if (page.error.kind === 'not_configured') {
      await broken(deps, scope, mailboxId, page.error.message, traceId);
      return;
    }
    // Retryable: the queue tries again; the cron would anyway in 2 minutes.
    throw new Error(page.error.message);
  }

  const created: string[] = [];
  for (const email of page.value.messages) {
    // Already stored (a resync, a second notification): no download, but still processed if it is new.
    const known = await inboxRepo.existingMessage(scope, row.connection.id, email.externalId);
    const stored = known
      ? { id: known.id, created: false, duplicate: known.ignoredReason === 'duplicate', status: known.status }
      : await ingestEmail(
          { scope, storage: deps.storage, reader },
          { connectionId: row.connection.id, mailboxId },
          email,
        );
    if (stored.created && !stored.duplicate) created.push(stored.id);
    // Every stored message still `new` is queued, not only those stored now: a sync interrupted between
    // storing and queueing leaves none behind (10-testing §5 edge case 12).
    if (stored.status === 'new') await queueProcessing(deps, stored.id, tenantId, traceId);
  }
  // The cursor moves only after every message of the page is stored (step 1).
  await mailSyncRepo.saveSyncResult(scope, mailboxId, {
    cursor: page.value.nextCursor,
    at: deps.clock.now(),
  });
  if (created.length > 0) {
    await deps.send(BATCH_JOB, { messageIds: created, tenantId, traceId }, { startAfterSeconds: 90 });
  }
  if (page.value.more) await deps.send(SYNC_JOB, { mailboxId, tenantId, traceId });
  deps.log.info({ event: 'mail.synced', mailboxId, stored: created.length, more: page.value.more });
}

/** One queued processing per message at a time (a 5-minute singleton window). */
export async function queueProcessing(
  deps: Pick<MailDeps, 'send'>,
  messageId: string,
  tenantId: string,
  traceId: string,
  priority?: number,
) {
  await deps.send(
    MESSAGE_RECEIVED,
    { messageId, tenantId, traceId },
    {
      singletonKey: `message:${messageId}`,
      singletonSeconds: 300,
      ...(priority !== undefined ? { priority } : {}),
    },
  );
}

/**
 * Past emails share message.received with live mail, read one at a time oldest first: below live mail's
 * priority (0) a 90-day import never holds a company's new quote request behind thousands of old ones.
 */
export const HISTORY_PRIORITY = -10;

// ---------- messages.recover (every 10 minutes) ----------

/** Messages still `new` this long after being stored are queued again (B52). */
const STUCK_NEW_MS = 10 * 60_000;

export function messagesRecoverJob(deps: Pick<MailDeps, 'system' | 'clock' | 'send' | 'log'>) {
  return async (): Promise<void> => {
    const stuck = await mailSyncRepo.newMessagesToRetry(
      deps.system(),
      new Date(deps.clock.now().getTime() - STUCK_NEW_MS),
    );
    // A past email waits behind live mail here too (HISTORY_PRIORITY), as when its import queued it.
    for (const m of stuck)
      await queueProcessing(deps, m.id, m.tenantId, newTraceId(), m.history ? HISTORY_PRIORITY : undefined);
    if (stuck.length > 0) deps.log.warn({ event: 'messages.recover.requeued', count: stuck.length });
  };
}

const MESSAGE_RECEIVED = 'message.received' satisfies JobName;

async function broken(
  deps: MailDeps,
  scope: ReturnType<typeof forTenant>,
  mailboxId: string,
  message: string,
  traceId: string,
) {
  const { newlyBroken, connectionName } = await mailSyncRepo.markSyncError(scope, mailboxId, {
    message,
    connectionBroken: true,
    at: deps.clock.now(),
  });
  deps.log.error({ event: 'mail.connection_broken', mailboxId, reason: message });
  if (!newlyBroken) return;
  const owners = (await usersRepo.listUsers(scope)).filter((u) => u.role === 'owner' && u.isActive);
  const title = `${connectionName ?? 'Your mailbox'} needs to be reconnected`;
  const body = `Marsa cannot read your mail: ${message}. Nothing is lost: reading resumes where it stopped once you reconnect.`;
  // Sent apart: a server without an operator alert address must not keep the owner uninformed.
  const sends: Array<{ recipients: InternalMessage['recipients']; tenantId: string | null }> = [
    { recipients: owners.map((u) => ({ userId: u.id })), tenantId: scope.tenantId },
    { recipients: [{ operatorAlert: true as const }], tenantId: scope.tenantId },
  ];
  for (const send of sends) {
    if (send.recipients.length === 0) continue;
    try {
      await deps.notifier.notify({
        tenantId: send.tenantId,
        recipients: send.recipients,
        channels: ['in_app', 'email'],
        kind: 'system',
        title,
        body,
        link: '/app/settings/connections',
        traceId,
      });
    } catch (err) {
      deps.log.warn({ event: 'mail.notify_failed', err });
    }
  }
}

// ---------- graph.subscriptions_renew (every 12 hours) ----------

/** Subscriptions expiring within this window are extended; missing ones are created. */
const RENEW_WINDOW_MS = 36 * 3_600_000;

export function subscriptionsRenewJob(deps: MailDeps) {
  return async (): Promise<void> => {
    const notificationUrl = new URL('/api/webhooks/graph', deps.env.APP_URL).toString();
    // Graph only calls public HTTPS endpoints: in development the 2-minute poll does the work.
    if (!notificationUrl.startsWith('https://')) {
      deps.log.info({ event: 'graph.subscriptions_skipped', reason: 'APP_URL is not https' });
      return;
    }
    const now = deps.clock.now();
    const due = await mailSyncRepo.mailboxesToRenew(deps.system(), new Date(now.getTime() + RENEW_WINDOW_MS));
    for (const m of due) {
      const traceId = newTraceId();
      const scope = forTenant(deps.db, systemContext(m.tenantId, traceId));
      const row = await mailSyncRepo.mailboxForSync(scope, m.mailboxId);
      const directoryId = row?.connection.config.directoryId;
      if (!row || typeof directoryId !== 'string' || !deps.graphTokens) continue;
      const tokens = deps.graphTokens;
      const config = { getAccessToken: () => tokens.token(directoryId), traceId };
      const expiresAt = new Date(now.getTime() + SUBSCRIPTION_LIFETIME_MS);
      if (m.subscriptionId) {
        const renewed = await renewSubscription(config, m.subscriptionId, expiresAt);
        if (renewed.ok && 'expiresAt' in renewed.value) {
          await mailSyncRepo.saveSubscription(scope, m.mailboxId, {
            subscriptionId: m.subscriptionId,
            expiresAt: renewed.value.expiresAt,
          });
          continue;
        }
        if (!renewed.ok) {
          deps.log.warn({
            event: 'graph.subscription_renew_failed',
            mailboxId: m.mailboxId,
            reason: renewed.error.message,
          });
          continue;
        }
      }
      const created = await createSubscription(config, {
        mailbox: row.mailbox.address,
        notificationUrl,
        clientState: graphClientState(deps.env.AUTH_SECRET, m.mailboxId),
        expiresAt,
      });
      if (created.ok) {
        await mailSyncRepo.saveSubscription(scope, m.mailboxId, {
          subscriptionId: created.value.id,
          expiresAt: created.value.expiresAt,
        });
      } else {
        deps.log.warn({
          event: 'graph.subscription_create_failed',
          mailboxId: m.mailboxId,
          reason: created.error.message,
        });
      }
    }
  };
}

// ---------- mail.batch_summary ----------

const BatchPayload = z.object({
  messageIds: z.array(z.uuid()).min(1),
  tenantId: z.uuid(),
  traceId: z.string(),
});

/**
 * One activity-feed entry per sync batch (02 §3.1 UI): "Operations Coordinator linked 14 emails · 6
 * shipments updated", written a little after the batch so the messages have been processed.
 */
export function batchSummaryJob(deps: Pick<MailDeps, 'db'>) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = BatchPayload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'operations_coordinator'));
    const outcome = await inboxRepo.batchOutcome(scope, data.messageIds);
    if (outcome.linked === 0) return;
    const emails = `${outcome.linked} email${outcome.linked === 1 ? '' : 's'}`;
    const ships = `${outcome.shipments} shipment${outcome.shipments === 1 ? '' : 's'} updated`;
    await writeAudit(scope, {
      action: 'mail.batch_linked',
      summary: `Operations Coordinator linked ${emails} · ${ships}`,
      details: { messageIds: data.messageIds, ...outcome },
      feed: true,
    });
  };
}
