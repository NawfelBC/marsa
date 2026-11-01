import { Writable } from 'node:stream';
import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { localDay } from '@marsa/core/metrics';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { addDays, localDateString } from '@marsa/core/time';
import {
  approvalsRepo,
  asSystem,
  briefsRepo,
  connect,
  forTenant,
  metrics,
  systemContext,
  type Db,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, type TestTenant } from '@marsa/db/testing';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { createLogger } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { briefJob } from './jobs/brief';

// The M8 gate, first half (11-milestones M8): the brief goes out at the tenant's brief time, local time,
// tested with a fake clock; its numbers equal the Mission Control numbers for the same day; once a day.
// Set MARSA_RECORD=1 (with GEMINI_API_KEY) to record the brief.write answer.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 300_000 });
const FIXTURES = new URL('../../../packages/fixtures/', import.meta.url).pathname;
const TZ = 'Asia/Dubai';
const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});

let current = new Date('2026-10-27T03:25:00Z'); // 07:25 Dubai, Tuesday
const clock: Clock = { now: () => current };
const sent: InternalMessage[] = [];
const notifier: Notifier = {
  notify: async (m) => {
    sent.push(m);
    return { emailed: [], notified: [], whatsapp: [{ userId: 'x', externalId: 'sim:1', messageId: null }] };
  },
};
const runtime: AiRuntime = {
  db,
  providers: new ProviderSet(
    {
      AI_PROVIDER: RECORD ? 'fake' : 'gemini',
      GEMINI_API_KEY: RECORD ? process.env.GEMINI_API_KEY : 'unused-offline',
      AI_MODEL_FAST: process.env.AI_MODEL_FAST,
      AI_MODEL_SMART: process.env.AI_MODEL_SMART,
      AI_OFFLINE_MODE: !RECORD,
      AI_FAKE_MODE: RECORD ? 'record' : 'replay',
      GEMINI_INLINE_MAX_BYTES: 20_000_000,
    },
    {
      fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`),
      recordOnlyMissing: process.env.AI_RECORD_ONLY_MISSING === '1',
    },
  ),
  registry: promptRegistry(),
  pricing: {},
  now: () => current,
  sleep: async () => {},
  spendCache: new SpendCache(0),
};

let t: TestTenant;
const run = () =>
  briefJob({ db, system: () => asSystem(db, newTraceId()), ai: runtime, notifier, clock, log })({
    id: newTraceId(),
    name: 'brief.compose_and_send',
    data: { tenantId: t.id },
  } as unknown as Job<unknown>);

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Bahar Freight Services', package: 'growth' });
  await rawDb(db)
    .update(schema.users)
    .set({ salutation: 'Mr. Khalid', whatsappPhone: '+971501112233' })
    .where(eq(schema.users.id, t.owner.id));
  await rawDb(db)
    .insert(schema.tenantCrew)
    .values({ tenantId: t.id, roleKey: 'chief_of_staff', enabled: true, mode: 'normal' })
    .onConflictDoNothing();
  // Yesterday (Monday 26 October): a shipment moved, a document read, a quote request answered in 12 min.
  const scope = forTenant(db, systemContext(t.id, newTraceId()));
  const yesterday = new Date('2026-10-26T08:00:00Z');
  const [s] = await rawDb(db)
    .insert(schema.shipments)
    .values({ tenantId: t.id, ref: 'KCS-20001', mode: 'sea_fcl', direction: 'import', stage: 'in_transit' })
    .returning({ id: schema.shipments.id });
  await rawDb(db).insert(schema.shipmentEvents).values({
    tenantId: t.id,
    shipmentId: s!.id,
    kind: 'stage_changed',
    title: 'Departed Ningbo',
    toStage: 'in_transit',
    actorType: 'crew',
    occurredAt: yesterday,
  });
  await rawDb(db)
    .insert(schema.quotes)
    .values({
      tenantId: t.id,
      number: 'Q-9001',
      sourceChannel: 'whatsapp',
      createdAt: yesterday,
      status: 'sent',
      requestReceivedAt: yesterday,
      sentAt: new Date(yesterday.getTime() + 720_000),
      firstReplySeconds: 720,
    });
  // One decision for the owner.
  await approvalsRepo.createApproval(
    scope,
    {
      crewRoleKey: 'pricing_officer',
      kind: 'send_email',
      title: 'Quote ready: Air DXB → FRA',
      summary: 'Al Majid Trading · best AED 5,816',
      payload: {
        message: {
          channel: 'email',
          to: [{ email: 'hassan@almajid.example', name: 'Hassan' }],
          subject: 'Quote',
          body: 'Dear Hassan',
        },
      },
      idempotencyKey: newTraceId(),
    },
    { rules: DEFAULT_RULES, now: new Date('2026-10-27T03:00:00Z') },
  );
});

describe('morning brief at the brief time (M8 gate)', () => {
  it('not before 07:30 local time', async () => {
    await run();
    expect(sent).toHaveLength(0);
  });

  it('"Send me a test" before brief time does not take the place of the real brief (pilot readiness)', async () => {
    current = new Date('2026-10-27T03:00:00Z'); // 07:00 Dubai: the owner is setting up
    await briefJob({ db, system: () => asSystem(db, newTraceId()), ai: runtime, notifier, clock, log })({
      id: newTraceId(),
      name: 'brief.compose_and_send',
      data: { tenantId: t.id, testFor: t.owner.id },
    } as unknown as Job<unknown>);
    expect(sent).toHaveLength(1);
    const scope = forTenant(db, systemContext(t.id, newTraceId()));
    // Nothing is stored as today's brief: the 07:30 run still finds none.
    expect(await briefsRepo.briefOn(scope, { userId: t.owner.id, forDate: '2026-10-27' })).toBeNull();
    sent.length = 0;
  });

  it('at 07:30 it goes out once, with the Mission Control numbers of the same day', async () => {
    current = new Date('2026-10-27T03:30:00Z');
    await run();
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message).toMatchObject({ recipients: [{ userId: t.owner.id }], channels: ['whatsapp'] });
    const params = message.whatsapp!.template!.params;
    expect(params.slice(0, 2)).toEqual(['Mr. Khalid', 'Yesterday']);
    // The same metric functions Mission Control shows, for Monday.
    const scope = forTenant(db, systemContext(t.id, newTraceId()));
    const start = localDay(new Date('2026-10-26T08:00:00Z'), TZ).start;
    const monday = { start, end: new Date(start.getTime() + 86_400_000) };
    const quotes = await metrics.quoteRequestStats(scope, monday);
    const checked = await metrics.checkedStats(scope, monday);
    expect(params.slice(2, 11)).toEqual([
      '1',
      '0',
      String(quotes.requests),
      '12 min',
      '0',
      'AED 0',
      String(checked.documents + checked.invoices),
      'AED 0',
      String(checked.moneyFlaggedInvoices),
    ]);
    expect(params[11]).toContain('Al Majid');
    expect(message.whatsapp!.text).toContain('Good morning, Mr. Khalid');
    const brief = await briefsRepo.briefOn(scope, { userId: t.owner.id, forDate: '2026-10-27' });
    expect(brief).toMatchObject({ status: 'sent', textRendered: message.whatsapp!.text });
    expect(localDateString(brief!.periodStart, TZ)).toBe(addDays('2026-10-27', -1));
  });

  it('a later run the same morning sends nothing more', async () => {
    current = new Date('2026-10-27T03:35:00Z');
    await run();
    expect(sent).toHaveLength(1);
  });

  it('a delayed brief is skipped after 11:00', async () => {
    current = new Date('2026-10-28T08:00:00Z'); // Wednesday 12:00 Dubai
    await run();
    expect(sent).toHaveLength(1);
  });
});

describe('once a day, whatever happens (02 §4.5)', () => {
  const runFor = (tenantId: string, n: Notifier) =>
    briefJob({ db, system: () => asSystem(db, newTraceId()), ai: runtime, notifier: n, clock, log })({
      id: newTraceId(),
      name: 'brief.compose_and_send',
      data: { tenantId },
    } as unknown as Job<unknown>);
  const tenantWith = async (activity: boolean) => {
    const tt = await createTestTenant(db, { name: 'Quiet Cargo' });
    await rawDb(db)
      .update(schema.users)
      .set({ salutation: 'Ms. Noor', whatsappPhone: '+971501119999' })
      .where(eq(schema.users.id, tt.owner.id));
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: tt.id, roleKey: 'chief_of_staff', enabled: true, mode: 'normal' });
    if (activity) {
      const [s] = await rawDb(db)
        .insert(schema.shipments)
        .values({ tenantId: tt.id, ref: 'QC-1', mode: 'air', direction: 'export', stage: 'in_transit' })
        .returning({ id: schema.shipments.id });
      await rawDb(db)
        .insert(schema.shipmentEvents)
        .values({
          tenantId: tt.id,
          shipmentId: s!.id,
          kind: 'stage_changed',
          title: 'Departed Dubai',
          toStage: 'in_transit',
          actorType: 'crew',
          occurredAt: new Date('2026-10-26T08:00:00Z'),
        });
    }
    return tt;
  };

  it('two runs at the same moment send one brief', async () => {
    current = new Date('2026-10-27T03:31:00Z');
    const tt = await tenantWith(true);
    const got: InternalMessage[] = [];
    const n: Notifier = {
      notify: async (m) => {
        got.push(m);
        await new Promise((r) => setTimeout(r, 30));
        return { emailed: [], notified: [] };
      },
    };
    await Promise.all([runFor(tt.id, n), runFor(tt.id, n)]);
    expect(got).toHaveLength(1);
    expect(got[0]!.whatsapp?.key).toBe(`brief:${tt.id}:2026-10-27:daily`);
  });

  it('a brief that falls back to email tells the operator (02 §3.5 step 3)', async () => {
    current = new Date('2026-10-27T03:31:00Z');
    const tt = await tenantWith(true);
    const got: InternalMessage[] = [];
    const n: Notifier = {
      notify: async (m) => {
        got.push(m);
        return {
          emailed: [],
          notified: [],
          fallbacks: [{ userId: 'u', reason: 'Template not approved yet' }],
        };
      },
    };
    await runFor(tt.id, n);
    expect(got).toHaveLength(2);
    expect(got[1]).toMatchObject({
      recipients: [{ operatorAlert: true }],
      body: expect.stringContaining('Template not approved yet'),
    });
  });

  it('a send that fails is tried again by the next run, then not again', async () => {
    current = new Date('2026-10-27T03:31:00Z');
    const tt = await tenantWith(true);
    let calls = 0;
    const flaky: Notifier = {
      notify: async () => {
        calls++;
        if (calls === 1) throw new Error('WhatsApp is down');
        return { emailed: [], notified: [] };
      },
    };
    await expect(runFor(tt.id, flaky)).rejects.toThrow('WhatsApp is down');
    await runFor(tt.id, flaky);
    await runFor(tt.id, flaky);
    expect(calls).toBe(2);
  });

  it('a quiet tenant: no brief, and the operator hears about it once that day', async () => {
    current = new Date('2026-10-27T03:31:00Z');
    const tt = await tenantWith(false);
    const got: InternalMessage[] = [];
    const n: Notifier = {
      notify: async (m) => {
        got.push(m);
        return { emailed: [], notified: [] };
      },
    };
    await runFor(tt.id, n);
    current = new Date('2026-10-27T03:36:00Z');
    await runFor(tt.id, n);
    expect(got).toHaveLength(1);
    expect(got[0]!.recipients).toEqual([{ operatorAlert: true }]);
  });
});
