import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { err, ok } from '@marsa/core/result';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import type { InboundEmail, InternalMessage, MailboxReader, Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import type { JobName } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import { and, eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import {
  batchSummaryJob,
  mailSyncJob,
  messagesRecoverJob,
  syncMailbox,
  type MailDeps,
} from './jobs/mail-sync';

// mail.sync (02 §3.1 step 1, M5 gate): stores each message once however often it is delivered, queues
// the Operations Coordinator, moves the cursor only after the batch, starts over on an expired cursor,
// and reports a broken connection once.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
const clock = fixedClock(new Date('2026-10-27T05:46:00Z'));

const email = (externalId: string, subject = 'KCS-10318 documents'): InboundEmail => ({
  externalId,
  internetMessageId: `<${externalId}@bluewave.in>`,
  threadExternalId: null,
  from: { address: 'sana@bluewave-logistics.in', name: 'Sana Iyer' },
  to: ['ops@kcs.test'],
  cc: [],
  subject,
  bodyText: 'Please find attached.',
  bodyHtml: null,
  receivedAt: clock.now(),
  headers: {},
  attachments: [],
  raw: null,
});

async function setup(status: 'connected' | 'error' = 'connected') {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Sync ${suffix}`, slug: `sync-${suffix}`, refPrefix: 'SYN' })
    .returning({ id: schema.tenants.id });
  const [owner] = await rawDb(db)
    .insert(schema.users)
    .values({ tenantId: t!.id, email: `owner-${suffix}@sync.test`, name: 'Owner', role: 'owner' })
    .returning({ id: schema.users.id });
  const [c] = await rawDb(db)
    .insert(schema.connections)
    .values({
      tenantId: t!.id,
      kind: 'outlook',
      status,
      displayName: 'Microsoft 365',
      config: { directoryId: randomUUID(), verifiedDomains: ['sync.test'] },
    })
    .returning({ id: schema.connections.id });
  const [box] = await rawDb(db)
    .insert(schema.mailboxes)
    .values({
      tenantId: t!.id,
      connectionId: c!.id,
      address: `ops-${suffix}@sync.test`,
      purpose: 'operations',
    })
    .returning({ id: schema.mailboxes.id });
  return { tenantId: t!.id, ownerId: owner!.id, connectionId: c!.id, mailboxId: box!.id };
}

function deps(reader: MailboxReader | null) {
  const sent: Array<{ name: JobName; payload: Record<string, unknown> }> = [];
  const notified: InternalMessage[] = [];
  const notifier: Notifier = { notify: async (m) => (notified.push(m), { emailed: [], notified: [] }) };
  const d: MailDeps = {
    db,
    system: () => asSystem(db),
    storage: new FakeStorage(),
    notifier,
    clock,
    log,
    env: {
      MS_CLIENT_ID: undefined,
      MS_CLIENT_SECRET: undefined,
      GOOGLE_CLIENT_ID: undefined,
      GOOGLE_CLIENT_SECRET: undefined,
      ENCRYPTION_KEY: 'Y2ktb25seS1lbmNyeXB0aW9uLWtleS0zMi1ieXRlcyE=',
      APP_URL: 'http://localhost:3000',
      AUTH_SECRET: 'test-secret-test-secret-test-secret-00',
    },
    graphTokens: null,
    send: async (name, payload) => void sent.push({ name, payload }),
    readerFor: () => reader,
  };
  return { d, sent, notified };
}

/** A reader that always returns the same page: what a webhook delivered three times looks like. */
function staticReader(
  messages: InboundEmail[],
  cursor = 'delta-2',
): MailboxReader & { cursors: Array<string | null> } {
  const cursors: Array<string | null> = [];
  return {
    adapter: 'test',
    cursors,
    listNewMessages: async (c) => (cursors.push(c), ok({ messages, nextCursor: cursor, more: false })),
    getAttachment: async () => err({ kind: 'rejected', message: 'none', retryable: false }),
  };
}

const messagesOf = (tenantId: string) =>
  rawDb(db).select().from(schema.messages).where(eq(schema.messages.tenantId, tenantId));

describe('mail.sync', () => {
  it('a notification delivered three times stores the message once (M5 gate)', async () => {
    const s = await setup();
    const reader = staticReader([email('graph-1'), email('graph-2', 'Booking 254781903')]);
    const { d, sent } = deps(reader);
    for (let i = 0; i < 3; i++) await syncMailbox(d, s.mailboxId, s.tenantId, newTraceId());
    expect(await messagesOf(s.tenantId)).toHaveLength(2);
    // Queued on every run while still `new` (a singleton key dedupes them in the queue): never lost.
    const queued = sent.filter((x) => x.name === 'message.received');
    expect(new Set(queued.map((x) => x.payload.messageId)).size).toBe(2);
    expect(sent.filter((x) => x.name === 'mail.batch_summary')).toHaveLength(1);
    // The cursor moved after the first batch and was used by the next runs.
    expect(reader.cursors).toEqual([null, 'delta-2', 'delta-2']);
    const [box] = await rawDb(db).select().from(schema.mailboxes).where(eq(schema.mailboxes.id, s.mailboxId));
    expect(box).toMatchObject({ syncCursor: 'delta-2', lastError: null });
    expect(box!.lastSyncAt?.getTime()).toBe(clock.now().getTime());
  });

  it('starts over when the provider forgot the cursor, without duplicates', async () => {
    const s = await setup();
    await rawDb(db)
      .update(schema.mailboxes)
      .set({ syncCursor: 'old' })
      .where(eq(schema.mailboxes.id, s.mailboxId));
    const cursors: Array<string | null> = [];
    const reader: MailboxReader = {
      adapter: 'test',
      listNewMessages: async (c) => {
        cursors.push(c);
        return c === 'old'
          ? err({ kind: 'cursor_expired', message: 'expired', retryable: true })
          : ok({ messages: [email('graph-9')], nextCursor: 'fresh', more: false });
      },
      getAttachment: async () => err({ kind: 'rejected', message: 'none', retryable: false }),
    };
    await syncMailbox(deps(reader).d, s.mailboxId, s.tenantId, newTraceId());
    expect(cursors).toEqual(['old', null]);
    expect(await messagesOf(s.tenantId)).toHaveLength(1);
  });

  it('a revoked consent marks the connection broken and tells the owner and the operator once (edge case 14)', async () => {
    const s = await setup();
    const reader: MailboxReader = {
      adapter: 'test',
      listNewMessages: async () =>
        err({ kind: 'not_configured', message: 'AADSTS65001 consent revoked', retryable: false }),
      getAttachment: async () => err({ kind: 'rejected', message: 'none', retryable: false }),
    };
    const { d, notified } = deps(reader);
    await syncMailbox(d, s.mailboxId, s.tenantId, newTraceId());
    const [conn] = await rawDb(db)
      .select()
      .from(schema.connections)
      .where(eq(schema.connections.id, s.connectionId));
    expect(conn).toMatchObject({ status: 'error', lastError: 'AADSTS65001 consent revoked' });
    // The owner and the operator are told apart (a missing operator address never blocks the owner).
    expect(notified.map((n) => n.recipients)).toEqual([[{ userId: s.ownerId }], [{ operatorAlert: true }]]);
    expect(notified[0]).toMatchObject({ tenantId: s.tenantId, link: '/app/settings/connections' });
    // A broken connection is not synced again until someone reconnects.
    await syncMailbox(d, s.mailboxId, s.tenantId, newTraceId());
    expect(notified).toHaveLength(2);
  });

  it('a provider outage is retried and recorded on the mailbox, the cursor untouched', async () => {
    const s = await setup();
    const reader: MailboxReader = {
      adapter: 'test',
      listNewMessages: async () => err({ kind: 'unavailable', message: 'Graph 503', retryable: true }),
      getAttachment: async () => err({ kind: 'rejected', message: 'none', retryable: false }),
    };
    await expect(syncMailbox(deps(reader).d, s.mailboxId, s.tenantId, newTraceId())).rejects.toThrow(
      'Graph 503',
    );
    const [box] = await rawDb(db).select().from(schema.mailboxes).where(eq(schema.mailboxes.id, s.mailboxId));
    expect(box).toMatchObject({ lastError: 'Graph 503', syncCursor: null });
  });

  it('the cron fans out one job per active mailbox of connected connections', async () => {
    const live = await setup();
    const broken = await setup('error');
    const { d, sent } = deps(null);
    await mailSyncJob(d)({
      id: newTraceId(),
      name: 'mail.sync',
      data: {},
      retryCount: 0,
    } as unknown as Job<unknown>);
    const boxes = sent.filter((x) => x.name === 'mail.sync').map((x) => x.payload.mailboxId);
    expect(boxes).toContain(live.mailboxId);
    expect(boxes).not.toContain(broken.mailboxId);
  });

  it('writes one feed entry per batch with emails linked and shipments updated', async () => {
    const s = await setup();
    await syncMailbox(
      deps(staticReader([email('b-1'), email('b-2')])).d,
      s.mailboxId,
      s.tenantId,
      newTraceId(),
    );
    const rows = await messagesOf(s.tenantId);
    const [ship] = await rawDb(db)
      .insert(schema.shipments)
      .values({ tenantId: s.tenantId, ref: 'SYN-10001', mode: 'air', direction: 'export' })
      .returning({ id: schema.shipments.id });
    await rawDb(db)
      .update(schema.messages)
      .set({ shipmentId: ship!.id })
      .where(eq(schema.messages.tenantId, s.tenantId));
    await batchSummaryJob({ db })({
      id: newTraceId(),
      name: 'mail.batch_summary',
      data: { messageIds: rows.map((r) => r.id), tenantId: s.tenantId, traceId: newTraceId() },
      retryCount: 0,
    } as unknown as Job<unknown>);
    const [entry] = await rawDb(db)
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.tenantId, s.tenantId), eq(schema.auditLog.action, 'mail.batch_linked')));
    expect(entry).toMatchObject({
      feed: true,
      actorRoleKey: 'operations_coordinator',
      summary: 'Operations Coordinator linked 2 emails · 1 shipment updated',
    });
  });

  it('a message stored before a crash but never queued is queued by the next sync (edge case 12)', async () => {
    const s = await setup();
    const reader = staticReader([email('crash-1')]);
    const first = deps(reader);
    first.d.send = async (name) => {
      if (name === 'message.received') throw new Error('worker killed');
    };
    await expect(syncMailbox(first.d, s.mailboxId, s.tenantId, newTraceId())).rejects.toThrow(
      'worker killed',
    );
    expect(await messagesOf(s.tenantId)).toHaveLength(1);
    const second = deps(reader);
    await syncMailbox(second.d, s.mailboxId, s.tenantId, newTraceId());
    expect(second.sent.filter((x) => x.name === 'message.received')).toHaveLength(1);
    expect(await messagesOf(s.tenantId)).toHaveLength(1);
  });

  it('the recovery job queues messages left new, never those waiting for the AI', async () => {
    const s = await setup();
    await syncMailbox(deps(staticReader([email('old-1')])).d, s.mailboxId, s.tenantId, newTraceId());
    await rawDb(db)
      .update(schema.messages)
      // Older than anything other tests leave behind: recovery takes the oldest first, 200 at a time.
      .set({ createdAt: new Date('2001-01-01T00:00:00Z') })
      .where(eq(schema.messages.tenantId, s.tenantId));
    const { d, sent } = deps(null);
    await messagesRecoverJob({ ...d, clock: fixedClock(new Date()) })();
    const [m] = await messagesOf(s.tenantId);
    expect(sent.some((x) => x.name === 'message.received' && x.payload.messageId === m!.id)).toBe(true);
  });

  it('a server without the Microsoft app is the operator’s problem: the client is not told to reconnect', async () => {
    const s = await setup();
    const { d, notified } = deps(null);
    d.readerFor = undefined;
    await syncMailbox(d, s.mailboxId, s.tenantId, newTraceId());
    const [conn] = await rawDb(db)
      .select()
      .from(schema.connections)
      .where(eq(schema.connections.id, s.connectionId));
    expect(conn!.status).toBe('connected');
    expect(notified).toEqual([]);
  });
});
