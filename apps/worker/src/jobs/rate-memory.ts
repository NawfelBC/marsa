import { createHash } from 'node:crypto';
import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { isFreeMailDomain } from '@marsa/core/inbound';
import { mayQueueFor } from '@marsa/core/rate-memory';
import { observeRates, processHistoryMessage, coordinatorSettings } from '@marsa/crew';
import {
  filesRepo,
  forTenant,
  inboxRepo,
  mailSyncRepo,
  rateMemoryRepo,
  systemContext,
  tenantsRepo,
  writeAudit,
  type Db,
  type TenantDb,
} from '@marsa/db';
import {
  archiveKind,
  archiveSentSenders,
  createMailboxReader,
  importArchivePage,
  storeHistoryEmail,
  type FileStorage,
  type GraphTokenProvider,
  type InboundEnv,
  type MailboxReader,
  type OwnAddresses,
} from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { HISTORY_PRIORITY, INITIAL_SYNC_DAYS } from './mail-sync';

// Rate memory (M14): past emails in, prices out. `history.import` reads an uploaded export and
// `mail.backfill` a mailbox's Inbox and Sent Items, one bounded page per run, each re-queueing itself until
// done; every email they store goes to `message.received`, which for past mail only classifies it and may
// queue `rates.observe`. Nothing here reaches the crew: no quote, approval, task or notification.

export const HISTORY_IMPORT_JOB = 'history.import' satisfies JobName;
export const BACKFILL_JOB = 'mail.backfill' satisfies JobName;
export const OBSERVE_JOB = 'rates.observe' satisfies JobName;
export const REEXTRACT_JOB = 'rates.reextract' satisfies JobName;
const MESSAGE_JOB = 'message.received' satisfies JobName;

/**
 * Emails read per run: bounded, so one export never holds a worker for long. Each run reads the archive
 * again from storage, so a page is large enough that a 20,000-email export takes about 80 runs.
 */
export const IMPORT_PAGE = 250;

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

export interface RateMemoryJobDeps {
  db: Db;
  ai: AiRuntime;
  storage: FileStorage;
  clock: Clock;
  log: Logger;
  send: Send;
  appNow?: string | undefined;
  env?: InboundEnv;
  graphTokens?: GraphTokenProvider | null;
  /** Tests inject a reader instead of a provider. */
  readerFor?: (mailbox: { address: string; kind: string }) => MailboxReader | null;
}

const Payload = z.object({ tenantId: z.uuid(), traceId: z.string(), importId: z.uuid() });
const MessagePayload = z.object({ tenantId: z.uuid(), traceId: z.string(), messageId: z.uuid() });

const scopeOf = (deps: Pick<RateMemoryJobDeps, 'db'>, tenantId: string, traceId: string) =>
  forTenant(deps.db, systemContext(tenantId, traceId, 'pricing_officer'));

/** The tenant's own addresses and (business) domains: an email from one of them was sent by the tenant. */
async function ownOf(scope: TenantDb): Promise<OwnAddresses> {
  const own = await rateMemoryRepo.ownAddresses(scope);
  const { addresses } = own;
  const free = coordinatorSettings(
    await tenantsRepo.crewSettings(scope, 'operations_coordinator'),
  ).freeMailDomains;
  // B229: the company's domains from its settings count even before any of its people is a user.
  const domains = new Set(
    [...addresses.map((a) => a.split('@')[1] ?? ''), ...own.domains].filter(
      (d) => d && !isFreeMailDomain(d, free),
    ),
  );
  return { addresses: new Set(addresses), domains };
}

async function queueRead(
  deps: Pick<RateMemoryJobDeps, 'send'>,
  messageId: string,
  tenantId: string,
  traceId: string,
) {
  await deps.send(
    MESSAGE_JOB,
    { messageId, tenantId, traceId },
    { singletonKey: `message:${messageId}`, singletonSeconds: 300, priority: HISTORY_PRIORITY },
  );
}

// ---------- history.import (an uploaded .zip of .eml or .mbox) ----------

export function historyImportJob(deps: RateMemoryJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const scope = scopeOf(deps, data.tenantId, data.traceId);
    const imp = await rateMemoryRepo.getImport(scope, data.importId);
    if (!imp || imp.status !== 'running' || imp.source !== 'upload' || !imp.fileId) return;
    const now = deps.clock.now();
    const file = await filesRepo.getFile(scope, imp.fileId);
    const stored = file ? await deps.storage.get(file.storageKey) : null;
    if (!file || !stored) {
      await rateMemoryRepo.finishImport(scope, imp.id, {
        status: 'failed',
        now,
        error: 'The uploaded file is gone',
      });
      return;
    }
    const kind = archiveKind(file.filename, stored.bytes);
    if (!kind) {
      await rateMemoryRepo.finishImport(scope, imp.id, {
        status: 'failed',
        now,
        error: 'Not a .zip of .eml files or an .mbox',
      });
      return;
    }
    const from = imp.cursor.next ?? 0;
    // Who sent the export's Sent folder is the forwarder: read once, kept with the import. A shadow run
    // comes before the client has users or a mailbox here, so their own addresses would be unknown.
    const senders =
      imp.cursor.sentBy && from > 0 ? imp.cursor.sentBy : [...archiveSentSenders(stored.bytes, kind)];
    const known = await ownOf(scope);
    const own = {
      addresses: new Set([...known.addresses, ...senders]),
      domains: new Set([
        ...known.domains,
        ...senders.map((a) => a.split('@')[1] ?? '').filter((d) => d && !isFreeMailDomain(d)),
      ]),
    };
    const page = await importArchivePage(
      { scope, storage: deps.storage },
      {
        target: { connectionId: imp.connectionId, mailboxId: null, importId: imp.id, source: 'upload' },
        bytes: stored.bytes,
        kind,
        from,
        limit: IMPORT_PAGE,
        own,
      },
    );
    if (!page.ok) {
      await rateMemoryRepo.finishImport(scope, imp.id, { status: 'failed', now, error: page.error.message });
      return;
    }
    for (const s of page.value.stored)
      if (s.status === 'new') await queueRead(deps, s.id, data.tenantId, data.traceId);
    await rateMemoryRepo.recordImportPage(scope, imp.id, {
      read: page.value.read,
      stored: page.value.stored.filter((s) => s.created).length,
      cursor: {
        ...imp.cursor,
        next: page.value.next ?? page.value.total,
        total: page.value.total,
        sentBy: senders,
      },
      errors: page.value.issues.map((i) => ({ at: now.toISOString(), message: i.message, item: i.path })),
      now,
    });
    if (page.value.next === null)
      await rateMemoryRepo.finishImport(scope, imp.id, { status: 'done', now: deps.clock.now() });
    else await deps.send(HISTORY_IMPORT_JOB, data, { singletonKey: `import:${imp.id}` });
  };
}

// ---------- mail.backfill (a connected mailbox: Inbox, then Sent Items) ----------

export function mailBackfillJob(deps: RateMemoryJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const scope = scopeOf(deps, data.tenantId, data.traceId);
    const imp = await rateMemoryRepo.getImport(scope, data.importId);
    if (!imp || imp.status !== 'running' || !imp.mailboxId) return;
    const row = await mailSyncRepo.mailboxForSync(scope, imp.mailboxId);
    const now = deps.clock.now();
    if (!row || row.connection.status !== 'connected') {
      await rateMemoryRepo.finishImport(scope, imp.id, {
        status: 'failed',
        now,
        error: 'The mailbox is not connected',
      });
      return;
    }
    const reader =
      deps.readerFor?.({ address: row.mailbox.address, kind: row.connection.kind }) ??
      (deps.env
        ? (() => {
            const r = createMailboxReader({
              connection: row.connection,
              mailbox: row.mailbox,
              env: deps.env!,
              traceId: data.traceId,
              graphTokens: deps.graphTokens ?? null,
            });
            return r.ok ? r.value : null;
          })()
        : null);
    if (!reader?.listHistory) {
      // Gmail and Outlook both list history; a reader that cannot points to the upload path.
      await rateMemoryRepo.finishImport(scope, imp.id, {
        status: 'failed',
        now,
        error: 'This mailbox cannot list past emails. Use "Import past emails" with an export file',
      });
      return;
    }
    const cursor = imp.cursor;
    const done = new Set(cursor.done ?? []);
    const folder = (['inbox', 'sent'] as const).find((f) => !done.has(f));
    if (!folder) {
      await rateMemoryRepo.finishImport(scope, imp.id, { status: 'done', now });
      return;
    }
    // The window is fixed when the import starts: a provider's next page belongs to its first query.
    const since = new Date(imp.startedAt.getTime() - imp.days * 86_400_000);
    // The live sync owns the Inbox from its first window on: history stops where it starts, so a recent
    // request is never stored as history and missed by the crew. Sent Items is never synced live.
    const liveFrom = new Date(row.mailbox.createdAt.getTime() - INITIAL_SYNC_DAYS * 86_400_000);
    const page = await reader.listHistory(folder, cursor[folder] ?? null, {
      since,
      ...(folder === 'inbox' ? { before: liveFrom } : {}),
    });
    if (!page.ok) {
      if (page.error.retryable) throw new Error(page.error.message);
      await rateMemoryRepo.finishImport(scope, imp.id, { status: 'failed', now, error: page.error.message });
      return;
    }
    const own = await ownOf(scope);
    let stored = 0;
    for (const email of page.value.messages) {
      const s = await storeHistoryEmail(
        { scope, storage: deps.storage, reader },
        { connectionId: row.connection.id, mailboxId: row.mailbox.id, importId: imp.id, source: 'history' },
        email,
        folder,
        own,
      );
      if (s.created) stored++;
      if (s.status === 'new') await queueRead(deps, s.id, data.tenantId, data.traceId);
    }
    const next = {
      ...cursor,
      [folder]: page.value.more ? page.value.nextCursor : null,
      done: page.value.more ? [...done] : [...done, folder],
    };
    await rateMemoryRepo.recordImportPage(scope, imp.id, {
      read: page.value.messages.length,
      stored,
      cursor: next,
      now,
    });
    await deps.send(BACKFILL_JOB, data, { singletonKey: `import:${imp.id}` });
  };
}

// ---------- message.received for past mail, and rates.observe ----------

/** The history branch of `message.received`: classify, then perhaps `rates.observe`; never the coordinator. */
export async function readHistoryMessage(
  deps: Pick<RateMemoryJobDeps, 'ai' | 'log' | 'send' | 'clock'>,
  scope: TenantDb,
  input: { messageId: string; tenantId: string; traceId: string; jobId?: string },
): Promise<void> {
  const outcome = await processHistoryMessage(
    { scope, ai: deps.ai, log: deps.log, ...(input.jobId ? { jobId: input.jobId } : {}) },
    input.messageId,
  );
  const rules = await tenantsRepo.getRules(scope);
  let queued = false;
  if (outcome.kind === 'read' && outcome.observe && rules.pricing.rateMemory.enabled) {
    const m = await inboxRepo.getForProcessing(scope, input.messageId);
    // Belt and braces: past mail may queue nothing but the reading for rate memory.
    if (m && mayQueueFor(m.source, OBSERVE_JOB)) {
      await deps.send(OBSERVE_JOB, {
        messageId: input.messageId,
        tenantId: input.tenantId,
        traceId: input.traceId,
      });
      queued = true;
    }
  }
  // Nothing more to read in it: the import's progress counts it now (rates.observe marks the others).
  if (outcome.kind !== 'skipped' && !queued)
    await rateMemoryRepo.markRatesRead(scope, input.messageId, deps.clock.now());
  deps.log.info({ event: 'history.read', messageId: input.messageId, ...outcome });
}

export function ratesObserveJob(deps: RateMemoryJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = MessagePayload.parse(job.data);
    const scope = scopeOf(deps, data.tenantId, data.traceId);
    const [rules, tenant] = await Promise.all([tenantsRepo.getRules(scope), tenantsRepo.getTenant(scope)]);
    if (!rules.pricing.rateMemory.enabled) {
      await rateMemoryRepo.markRatesRead(scope, data.messageId, deps.clock.now());
      return;
    }
    // A passing AI outage throws, so the job retries and the email stays unread until it succeeds.
    const outcome = await observeRates(
      { scope, ai: deps.ai, storage: deps.storage, timeZone: tenant.timezone, jobId: job.id, log: deps.log },
      data.messageId,
    );
    await rateMemoryRepo.markRatesRead(scope, data.messageId, deps.clock.now());
    deps.log.info({ event: 'rates.observe', messageId: data.messageId, ...outcome });
  };
}

const ReextractPayload = z.object({ tenantId: z.uuid(), traceId: z.string(), importId: z.uuid().nullish() });

/** "Re-run extraction" (/ops): every past email of an import is read again; confirmed prices stay. */
export function ratesReextractJob(deps: RateMemoryJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ReextractPayload.parse(job.data);
    const scope = scopeOf(deps, data.tenantId, data.traceId);
    const ids = await rateMemoryRepo.historyMessageIds(scope, { importId: data.importId ?? null });
    for (const id of ids) {
      await rateMemoryRepo.clearObservedFor(scope, id);
      await rateMemoryRepo.markRatesRead(scope, id, null);
      await deps.send(OBSERVE_JOB, { messageId: id, tenantId: data.tenantId, traceId: data.traceId });
    }
    deps.log.info({ event: 'rates.reextract', count: ids.length, importId: data.importId ?? null });
  };
}

// ---------- shadow.run (/ops "Shadow run") ----------

export const SHADOW_JOB = 'shadow.run' satisfies JobName;
const ShadowPayload = z.object({ tenantId: z.uuid(), traceId: z.string(), importId: z.uuid().nullish() });

/**
 * The shadow-run report for the tenant's past emails (an import, or all of them): every past quote request
 * priced in a dry run, the PDF stored as a generated file for the operator to download. Nothing is sent.
 */
export function shadowRunJob(deps: RateMemoryJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ShadowPayload.parse(job.data);
    const scope = scopeOf(deps, data.tenantId, data.traceId);
    const { shadowReport } = await import('../shadow-run');
    const result = await shadowReport(
      { db: deps.db, ai: deps.ai, storage: deps.storage, clock: deps.clock, log: deps.log },
      scope,
      { importId: data.importId ?? null, signal: job.signal },
    );
    const sha = createHash('sha256').update(result.pdf).digest('hex');
    const day = deps.clock.now().toISOString().slice(0, 10);
    const storageKey = `generated/${data.tenantId}/shadow/${day}-${sha.slice(0, 12)}.pdf`;
    await deps.storage.put(storageKey, result.pdf, 'application/pdf');
    const fileId = await filesRepo.createGenerated(scope, {
      storageKey,
      filename: `Shadow run ${day}.pdf`,
      mimeType: 'application/pdf',
      sizeBytes: result.pdf.byteLength,
      sha256: sha,
    });
    await writeAudit(scope, {
      action: 'shadow.reported',
      summary: `Shadow run report: ${result.summary.lines[0]}`,
      subjectType: 'file',
      subjectId: fileId,
      details: {
        importId: data.importId ?? null,
        requests: result.summary.requests,
        priced: result.summary.priced,
      },
    });
    deps.log.info({ event: 'shadow.reported', fileId, requests: result.summary.requests });
  };
}
