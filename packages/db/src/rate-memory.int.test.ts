import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '../test/factories';
import { writeAudit } from './audit';
import { aiCallsRepo, filesRepo, inboxRepo, messagesRepo, pricingRepo, rateMemoryRepo } from './repos';
import { forTenant, unwrap } from './scope';
import { files, rateSheets } from './schema';
import { eq, sql } from 'drizzle-orm';

// Rate memory storage (M14): an import's progress, observations stored once per dedupe key, the lane
// lookup the Pricing Officer reads, confirm (a rate on the system sheet) and dismiss, history kept out of
// the inbox, the outbox and the outbound limits, and every row isolated per tenant.

const db = testDb();
afterAll(() => db.close());
const TZ = 'Asia/Dubai';
const now = new Date('2026-10-27T06:00:00Z');
let a: TestTenant;
let b: TestTenant;

async function historyMessage(
  t: TestTenant,
  connectionId: string,
  over: Partial<inboxRepo.InboundMessageInput> = {},
) {
  return inboxRepo.storeInbound(t.scope, {
    connectionId,
    mailboxId: null,
    channel: 'email',
    externalId: `ext-${Math.random().toString(36).slice(2)}`,
    internetMessageId: `<${Math.random().toString(36).slice(2)}@sino.example>`,
    threadExternalId: null,
    fromAddress: 'rates@sino.example',
    fromName: 'Sino Bridge',
    to: ['ops@kanzara.example'],
    cc: [],
    subject: 'RE: rates SHA-JEA',
    bodyText: 'USD 2,840 per 40HC, valid to 31 Oct',
    bodyHtmlSanitized: null,
    receivedAt: new Date('2026-10-12T08:00:00Z'),
    headers: {},
    rawStorageKey: null,
    source: 'upload',
    ...over,
  });
}

function observation(
  messageId: string,
  over: Partial<rateMemoryRepo.NewObservation> = {},
): rateMemoryRepo.NewObservation {
  return {
    kind: 'bought',
    mode: 'sea_fcl',
    originCode: 'CNSHA',
    originText: 'Shanghai',
    destinationCode: 'AEJEA',
    destinationText: 'Jebel Ali',
    viaCode: null,
    unit: 'per_40hc',
    priceMinor: 284_000,
    currency: 'USD',
    surcharges: [],
    minChargeMinor: null,
    transitDays: 18,
    validFrom: null,
    validTo: '2026-10-31',
    equipment: '40HC',
    organizationId: null,
    carrierId: null,
    observedAt: new Date('2026-10-12T08:00:00Z'),
    sourceMessageId: messageId,
    sourceFileId: null,
    sourceKind: 'partner_reply',
    evidence: {
      fields: { price: { quote: 'USD 2,840 per 40HC', confidence: 0.95 } },
      partyName: 'Sino Bridge',
    },
    confidence: 0.92,
    dedupeKey: `k-${messageId}`,
    ...over,
  };
}

let connA: string;
let msgA: string;

beforeAll(async () => {
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  connA = await rateMemoryRepo.importConnection(a.scope);
  msgA = (await historyMessage(a, connA)).id;
});

describe('imports', () => {
  it('one import connection per tenant, and progress that adds up', async () => {
    expect(await rateMemoryRepo.importConnection(a.scope)).toBe(connA);
    const imp = await rateMemoryRepo.createImport(a.scope, {
      source: 'upload',
      connectionId: connA,
      filename: 'kanzara-cargo-30d.zip',
      days: 90,
      startedBy: a.owner.id,
      now,
    });
    await rateMemoryRepo.recordImportPage(a.scope, imp.id, { read: 50, stored: 48, now });
    await rateMemoryRepo.recordImportPage(a.scope, imp.id, {
      read: 10,
      stored: 9,
      errors: [{ at: now.toISOString(), message: 'broken.eml could not be read', item: 'broken.eml' }],
      cursor: { inbox: null, done: ['inbox'] },
      now,
    });
    await rateMemoryRepo.finishImport(a.scope, imp.id, { status: 'done', now });
    const row = await rateMemoryRepo.getImport(a.scope, imp.id);
    expect(row).toMatchObject({
      status: 'done',
      messagesRead: 60,
      messagesStored: 57,
      cursor: { done: ['inbox'] },
    });
    expect(row!.errors).toHaveLength(1);
    // Another tenant sees nothing of it.
    expect(await rateMemoryRepo.getImport(b.scope, imp.id)).toBeNull();
    expect(await rateMemoryRepo.listImports(b.scope)).toEqual([]);
  });

  it("an operator's upload on the /ops company page stores the file, the import and the audit", async () => {
    // The operator is no user of the company: the file's uploader stays empty (the tenant foreign key).
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = forTenant(db, {
      tenantId: a.id,
      traceId: 'trace-ops-upload',
      actor: { type: 'operator', userId: operator.id, role: 'operator' },
    });
    const fileId = await filesRepo.createUpload(op, {
      storageKey: `tenants/${a.id}/imports/export.zip`,
      filename: 'export.zip',
      mimeType: 'application/zip',
      sizeBytes: 1,
      sha256: 'ops-upload',
    });
    const [file] = await unwrap(db)
      .select({ uploadedBy: files.uploadedBy })
      .from(files)
      .where(eq(files.id, fileId));
    expect(file).toEqual({ uploadedBy: null });
    const imp = await rateMemoryRepo.createImport(op, {
      source: 'upload',
      connectionId: await rateMemoryRepo.importConnection(op),
      fileId,
      filename: 'export.zip',
      days: 90,
      startedBy: null,
      now,
    });
    await writeAudit(op, {
      action: 'import.started',
      summary: 'Past emails imported from export.zip',
      subjectType: 'import',
      subjectId: imp.id,
    });
    expect(await rateMemoryRepo.getImport(a.scope, imp.id)).toMatchObject({ status: expect.any(String) });
  });

  it('lists what is still to read for prices, and the latest read', async () => {
    // A tenant of its own: the isolation test below expects B to have no import.
    const c = await createTestTenant(db);
    const imp = await rateMemoryRepo.createImport(c.scope, {
      source: 'upload',
      connectionId: await rateMemoryRepo.importConnection(c.scope),
      filename: 'progress.zip',
      days: 90,
      startedBy: null,
      now,
    });
    const conn = await rateMemoryRepo.importConnection(c.scope);
    const first = (await historyMessage(c, conn, { importId: imp.id })).id;
    const second = (await historyMessage(c, conn, { importId: imp.id })).id;
    const listed = async () => (await rateMemoryRepo.listImports(c.scope)).find((i) => i.id === imp.id)!;
    expect(await listed()).toMatchObject({ pending: 2, lastReadAt: null });
    await rateMemoryRepo.markRatesRead(c.scope, first, now);
    expect(await listed()).toMatchObject({ pending: 1, lastReadAt: now });
    await rateMemoryRepo.markRatesRead(c.scope, second, new Date(now.getTime() + 60_000));
    expect((await listed()).pending).toBe(0);
    // "Re-run extraction" puts an email back to read.
    await rateMemoryRepo.markRatesRead(c.scope, first, null);
    expect((await listed()).pending).toBe(1);
    // Another tenant can neither mark its email nor see its import.
    await rateMemoryRepo.markRatesRead(a.scope, first, now);
    expect((await listed()).pending).toBe(1);
    expect((await rateMemoryRepo.listImports(a.scope)).some((i) => i.id === imp.id)).toBe(false);
  });

  it('keeps at most 50 errors', async () => {
    const imp = await rateMemoryRepo.createImport(a.scope, {
      source: 'upload',
      connectionId: connA,
      days: 30,
      now,
    });
    const errors = Array.from({ length: 30 }, (_, i) => ({ at: now.toISOString(), message: `e${i}` }));
    await rateMemoryRepo.recordImportPage(a.scope, imp.id, { read: 0, stored: 0, errors, now });
    await rateMemoryRepo.recordImportPage(a.scope, imp.id, { read: 0, stored: 0, errors, now });
    const row = await rateMemoryRepo.getImport(a.scope, imp.id);
    expect(row!.errors).toHaveLength(50);
    expect(row!.errors.at(-1)!.message).toBe('e29');
  });
});

describe('history mail stays out of the live views', () => {
  it('is not in the inbox, the outbox or the outbound limit', async () => {
    const out = await historyMessage(a, connA, { direction: 'outbound', subject: 'Q-1180 your quote' });
    const inbox = await inboxRepo.listInbox(a.scope, { view: 'all', pageSize: 100 });
    expect(inbox.total).toBe(0);
    expect(JSON.stringify(inbox)).not.toContain(msgA);
    expect((await messagesRepo.outbox(a.scope)).map((m) => m.id)).not.toContain(out.id);
    expect(await messagesRepo.outboundEmailsSince(a.scope, new Date(0))).toBe(0);
    expect(await inboxRepo.isOwnMessage(a.scope, null)).toBe(false);
  });
});

describe('observations', () => {
  it('stores each dedupe key once and finds the lane', async () => {
    expect(await rateMemoryRepo.insertObservations(a.scope, [observation(msgA)])).toBe(1);
    expect(await rateMemoryRepo.insertObservations(a.scope, [observation(msgA)])).toBe(0);
    const lane = await rateMemoryRepo.observationsForLane(a.scope, {
      mode: 'sea_fcl',
      origins: ['CNSHA'],
      destinations: ['AEJEA'],
      since: new Date('2026-08-01T00:00:00Z'),
      timeZone: TZ,
    });
    expect(lane).toHaveLength(1);
    expect(lane[0]).toMatchObject({
      priceMinor: 284_000,
      currency: 'USD',
      observedOn: '2026-10-12',
      organizationName: 'Sino Bridge',
      sourceSubject: 'RE: rates SHA-JEA',
    });
    // Too old for the window: not returned.
    expect(
      await rateMemoryRepo.observationsForLane(a.scope, {
        mode: 'sea_fcl',
        origins: ['CNSHA'],
        destinations: ['AEJEA'],
        since: new Date('2026-10-20T00:00:00Z'),
        timeZone: TZ,
      }),
    ).toEqual([]);
  });

  it('searches by place and partner, newest first', async () => {
    const found = await rateMemoryRepo.listObservations(a.scope, { search: 'shanghai sino', timeZone: TZ });
    expect(found.total).toBe(1);
    expect((await rateMemoryRepo.listObservations(a.scope, { search: 'nairobi', timeZone: TZ })).total).toBe(
      0,
    );
  });

  it('confirm writes a rate on the system sheet once; dismiss hides one still observed', async () => {
    const [o] = (await rateMemoryRepo.listObservations(a.scope, { timeZone: TZ })).rows;
    const first = await rateMemoryRepo.confirmObservation(a.scope, {
      id: o!.id,
      userId: a.owner.id,
      now,
      validFrom: '2026-10-12',
      validTo: '2026-10-31',
    });
    expect(first).toMatchObject({ ok: true, alreadyConfirmed: false });
    const again = await rateMemoryRepo.confirmObservation(a.scope, {
      id: o!.id,
      userId: a.owner.id,
      now,
      validFrom: '2026-10-12',
      validTo: '2026-10-31',
    });
    expect(again).toEqual({ ok: true, rateId: first.ok ? first.rateId : '', alreadyConfirmed: true });
    const rows = await pricingRepo.ratesForLane(a.scope, {
      mode: 'sea_fcl',
      origins: ['CNSHA'],
      destinations: ['AEJEA'],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sheetName: 'Rate memory (confirmed)',
      currency: 'USD',
      validTo: '2026-10-31',
    });
    const sheets = await unwrap(db).select().from(rateSheets).where(eq(rateSheets.tenantId, a.id));
    expect(sheets).toHaveLength(1);
    expect(sheets[0]).toMatchObject({ systemKey: 'rate_memory:sea_fcl', status: 'active', rowCount: 1 });
    // A confirmed price is not dismissed by a later "wrong rate".
    expect(await rateMemoryRepo.dismissObservation(a.scope, o!.id)).toBe(false);

    await rateMemoryRepo.insertObservations(a.scope, [
      observation(msgA, { dedupeKey: 'k2', priceMinor: 300_000 }),
    ]);
    const second = (await rateMemoryRepo.listObservations(a.scope, { status: 'observed', timeZone: TZ }))
      .rows[0]!;
    expect(await rateMemoryRepo.dismissObservation(a.scope, second.id)).toBe(true);
    expect(
      await rateMemoryRepo.confirmObservation(a.scope, {
        id: second.id,
        userId: null,
        now,
        validFrom: '2026-10-12',
        validTo: '2026-10-31',
      }),
    ).toEqual({ ok: false, reason: 'dismissed' });
    const lane = await rateMemoryRepo.observationsForLane(a.scope, {
      mode: 'sea_fcl',
      origins: ['CNSHA'],
      destinations: ['AEJEA'],
      since: new Date('2026-08-01T00:00:00Z'),
      timeZone: TZ,
    });
    expect(lane.map((r) => r.id)).not.toContain(second.id);
    expect(await rateMemoryRepo.memoryStats(a.scope)).toMatchObject({
      observed: 2,
      confirmed: 1,
      dismissed: 1,
    });
  });

  it('is isolated per tenant', async () => {
    const [o] = (await rateMemoryRepo.listObservations(a.scope, { timeZone: TZ })).rows;
    expect((await rateMemoryRepo.listObservations(b.scope, { timeZone: TZ })).total).toBe(0);
    expect(await rateMemoryRepo.getObservation(b.scope, o!.id, TZ)).toBeNull();
    expect(await rateMemoryRepo.dismissObservation(b.scope, o!.id)).toBe(false);
    expect(
      await rateMemoryRepo.confirmObservation(b.scope, {
        id: o!.id,
        userId: null,
        now,
        validFrom: '2026-10-12',
        validTo: '2026-10-31',
      }),
    ).toEqual({ ok: false, reason: 'not_found' });
    expect(
      await rateMemoryRepo.observationsForLane(b.scope, {
        mode: 'sea_fcl',
        origins: ['CNSHA'],
        destinations: ['AEJEA'],
        since: new Date(0),
        timeZone: TZ,
      }),
    ).toEqual([]);
    expect(await rateMemoryRepo.memoryStats(b.scope)).toMatchObject({ observed: 0, lastImportAt: null });
    expect(await rateMemoryRepo.historyMessageIds(b.scope, {})).toEqual([]);
  });
});

describe('review fixes', () => {
  it('a sold price is never confirmed into a rate (it carries a margin)', async () => {
    const msg = (await historyMessage(a, connA, { direction: 'outbound' })).id;
    await rateMemoryRepo.insertObservations(a.scope, [
      observation(msg, { kind: 'sold', dedupeKey: `sold-${msg}`, priceMinor: 325_000 }),
    ]);
    const { rows } = await rateMemoryRepo.listObservations(a.scope, { timeZone: TZ, kind: 'sold' });
    const sold = rows.find((r) => r.priceMinor === 325_000)!;
    expect(
      await rateMemoryRepo.confirmObservation(a.scope, {
        id: sold.id,
        userId: null,
        now,
        validFrom: '2026-10-01',
        validTo: '2026-10-31',
      }),
    ).toEqual({ ok: false, reason: 'sold' });
  });

  it('a live email is not set aside because a past copy of it was imported first', async () => {
    const internetMessageId = `<same-${Math.random().toString(36).slice(2)}@cust.example>`;
    await historyMessage(a, connA, { internetMessageId });
    const live = await historyMessage(a, connA, {
      internetMessageId,
      source: 'live',
      externalId: `live-${Math.random()}`,
    });
    expect(live).toMatchObject({ created: true, duplicate: false, status: 'new' });
  });
});

describe('pilot readiness: what the shadow run and the dry run may read', () => {
  it('soldInThread leaves out dismissed and low-confidence prices', async () => {
    const threadId = `<thread-${Math.random().toString(36).slice(2)}@a.test>`;
    const reply = async () =>
      (
        await historyMessage(a, connA, {
          direction: 'outbound',
          threadId,
          receivedAt: new Date('2026-10-13T08:00:00Z'),
          subject: 'RE: rate SHA-JEA',
        })
      ).id;
    const [good, dismissed, unsure] = [await reply(), await reply(), await reply()];
    const sold = (id: string, priceMinor: number, confidence: number) =>
      observation(id, { kind: 'sold', priceMinor, confidence, sourceKind: 'sent_quote_email' });
    await rateMemoryRepo.insertObservations(a.scope, [
      sold(good, 330_000, 0.95),
      sold(dismissed, 250_000, 0.95),
      sold(unsure, 25_000, 0.4),
    ]);
    const all = await rateMemoryRepo.listObservations(a.scope, { timeZone: TZ, limit: 500 });
    const toDismiss = all.rows.find((o) => o.sourceMessageId === dismissed)!;
    expect(await rateMemoryRepo.dismissObservation(a.scope, toDismiss.id)).toBe(true);
    const found = await rateMemoryRepo.soldInThread(a.scope, {
      threadId,
      after: new Date('2026-10-12T00:00:00Z'),
      timeZone: TZ,
      minConfidence: 0.85,
    });
    expect(found.map((o) => o.priceMinor)).toEqual([330_000]);
  });

  it('observationsForLane with `before` looks back from that moment, not from now', async () => {
    // A busy lane: 205 prices after the request day must not hide the one seen before it (200-row cap).
    const lane = {
      mode: 'air' as const,
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      unit: 'per_kg' as const,
    };
    const early = await historyMessage(a, connA, { receivedAt: new Date('2026-09-01T08:00:00Z') });
    const later = await historyMessage(a, connA, { receivedAt: new Date('2026-10-01T08:00:00Z') });
    await rateMemoryRepo.insertObservations(a.scope, [
      observation(early.id, {
        ...lane,
        equipment: null,
        priceMinor: 900,
        observedAt: new Date('2026-09-01T08:00:00Z'),
        dedupeKey: 'busy-early',
      }),
      ...Array.from({ length: 205 }, (_, i) =>
        observation(later.id, {
          ...lane,
          equipment: null,
          priceMinor: 1000 + i,
          observedAt: new Date(Date.parse('2026-10-01T08:00:00Z') + i * 60_000),
          dedupeKey: `busy-${i}`,
        }),
      ),
    ]);
    const asOf = await rateMemoryRepo.observationsForLane(a.scope, {
      mode: 'air',
      origins: ['AEDXB'],
      destinations: ['DEFRA'],
      since: new Date('2026-08-01T00:00:00Z'),
      before: new Date('2026-09-15T00:00:00Z'),
      timeZone: TZ,
    });
    expect(asOf.map((o) => o.priceMinor)).toEqual([900]);
  });
});

describe('shadowRunState', () => {
  it("follows the company's latest shadow.run job through the queue, and only its own", async () => {
    const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
    const boss = new PgBoss({ connectionString: url, supervise: false, schedule: false });
    await boss.start();
    try {
      await boss.createQueue('shadow.run').catch(() => undefined);
      const c = await createTestTenant(db);
      const d = await createTestTenant(db);
      expect(await rateMemoryRepo.shadowRunState(c.scope)).toBeNull();
      const id = (await boss.send('shadow.run', { tenantId: c.id, traceId: 't' }))!;
      const set = (state: string, extra = sql``) =>
        unwrap(db).execute(
          sql`update pgboss.job set state = ${state}::pgboss.job_state ${extra} where id = ${id}`,
        );
      expect(await rateMemoryRepo.shadowRunState(c.scope)).toMatchObject({ state: 'queued' });
      expect(await rateMemoryRepo.shadowRunState(d.scope)).toBeNull();
      await set('active', sql`, started_on = now() - interval '20 minutes'`);
      const silent = await rateMemoryRepo.shadowRunState(c.scope);
      // No AI call yet: its activity is when it started.
      expect(silent).toMatchObject({ state: 'running' });
      expect(silent?.state === 'running' && silent.since.getTime() === silent.lastActivityAt.getTime()).toBe(
        true,
      );
      // Its latest AI call on the job's trace is its activity.
      await aiCallsRepo.recordAiCall(c.scope, {
        crewRoleKey: 'pricing_officer',
        promptKey: 'quote.extract_request',
        promptVersion: 1,
        provider: 'fake',
        model: 'fake',
        tier: 'fast',
        input: {},
        outputRaw: '{}',
        outputParsed: {},
        schemaValid: true,
        repairAttempted: false,
        errorKind: null,
        errorMessage: null,
        tokensIn: 1,
        tokensOut: 1,
        costUsd: 0,
        latencyMs: 1,
        confidence: null,
        traceId: 't',
        jobId: null,
        subjectType: null,
        subjectId: null,
        attempt: 1,
        replayOfId: null,
      });
      const busy = await rateMemoryRepo.shadowRunState(c.scope);
      expect(busy?.state === 'running' && busy.lastActivityAt > busy.since).toBe(true);
      await set('failed', sql`, completed_on = now(), output = '{"message":"model timed out"}'::jsonb`);
      expect(await rateMemoryRepo.shadowRunState(c.scope)).toMatchObject({
        state: 'failed',
        message: 'model timed out',
      });
      await set('completed', sql`, completed_on = now()`);
      expect(await rateMemoryRepo.shadowRunState(c.scope)).toBeNull();
    } finally {
      await boss.stop({ graceful: false, timeout: 2000 });
    }
  });
});
