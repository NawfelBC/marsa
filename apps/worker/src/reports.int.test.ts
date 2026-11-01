import { Writable } from 'node:stream';
import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect, forTenant, reportsRepo, systemContext, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, type TestTenant } from '@marsa/db/testing';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { createLogger } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { reportsJob } from './jobs/reports';

// The weekly results (02 §2.12): composed on the report day from 06:00 local for the last full ISO week,
// once; figures from the audit rows and checks; the narrative in English and Arabic (D30). Set
// MARSA_RECORD=1 (with GEMINI_API_KEY) to record the narrative.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 300_000 });
const FIXTURES = new URL('../../../packages/fixtures/', import.meta.url).pathname;
const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});

let current = new Date('2026-10-26T01:30:00Z'); // Monday 05:30 Dubai
const clock: Clock = { now: () => current };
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
    { fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`) },
  ),
  registry: promptRegistry(),
  pricing: {},
  now: () => current,
  sleep: async () => {},
  spendCache: new SpendCache(0),
};

let t: TestTenant;
const sent: InternalMessage[] = [];
const notifier: Notifier = {
  notify: async (m) => {
    sent.push(m);
    return { emailed: [], notified: [] };
  },
};
const run = () =>
  reportsJob({
    db,
    system: () => asSystem(db, newTraceId()),
    ai: runtime,
    clock,
    log,
    notifier,
    appUrl: 'https://app.marsa.example',
  })({
    id: newTraceId(),
    name: 'reports.compose',
    data: { tenantId: t.id },
  } as unknown as Job<unknown>);

beforeAll(async () => {
  t = await createTestTenant(db, {
    name: 'Bahar Freight Services',
    settings: {
      baseline: {
        measuredFrom: '2026-09-08',
        measuredTo: '2026-09-19',
        metrics: {
          medianFirstReplySeconds: 12_000,
          answeredSameDayPercent: 61,
          followedUpPercent: 12,
          documentErrorsCaught: 'not_measured',
          invoicesCheckedPercent: 'spot_checks',
        },
      },
    },
  });
  // Week 43 (Mon 19 – Sun 25 October): crew tasks on Monday and Thursday.
  const task = (action: string, role: string, at: string, n: number) =>
    Array.from({ length: n }, () => ({
      tenantId: t.id,
      actorType: 'crew' as const,
      actorRoleKey: role as 'operations_coordinator',
      action,
      summary: 'x',
      traceId: newTraceId(),
      createdAt: new Date(at),
    }));
  await rawDb(db)
    .insert(schema.auditLog)
    .values([
      ...task('message.processed', 'operations_coordinator', '2026-10-19T06:00:00Z', 60),
      ...task('document.extracted', 'documentation_officer', '2026-10-22T06:00:00Z', 20),
      ...task('quote.drafted', 'pricing_officer', '2026-10-22T07:00:00Z', 5),
    ]);
  // An invoice error caught before payment: AED 2,150, corrected in the week.
  await rawDb(db)
    .insert(schema.checks)
    .values({
      tenantId: t.id,
      kind: 'invoice_arithmetic',
      subjectType: 'supplier_invoice',
      subjectId: crypto.randomUUID(),
      result: 'fail',
      severity: 'crit',
      status: 'resolved',
      resolution: 'corrected_document',
      resolvedAt: new Date('2026-10-21T08:00:00Z'),
      message: 'gap',
      details: { amountAtStakeMinor: 215_000 },
    });
});

describe('weekly results (02 §2.12)', () => {
  it('not before 06:00 on the report day', async () => {
    await run();
    expect(
      await reportsRepo.latestReport(forTenant(db, systemContext(t.id, newTraceId())), 'week'),
    ).toBeNull();
  });

  it('from 06:00 Monday: week 43, figures from the audit rows, the narrative in both languages', async () => {
    current = new Date('2026-10-26T02:10:00Z'); // 06:10 Dubai
    await run();
    const scope = forTenant(db, systemContext(t.id, newTraceId()));
    const report = await reportsRepo.getReport(scope, { periodKind: 'week', periodStart: '2026-10-19' });
    expect(report).toMatchObject({ periodEnd: '2026-10-25' });
    const m = report!.metrics as Record<string, unknown>;
    expect(m).toMatchObject({
      label: 'Week 43 · 19 to 25 October',
      tasks: 85,
      errorsCaughtMinor: 215_000,
      perDay: [
        { date: '2026-10-19', tasks: 60 },
        { date: '2026-10-22', tasks: 25 },
      ],
    });
    // No staff-time estimate (FEATURES-WOW §4).
    expect(m).not.toHaveProperty('hoursFreed');
    expect((m.byCrew as Array<{ roleKey: string }>)[0]!.roleKey).toBe('operations_coordinator');
    const narrative = report!.narrative as { en: { headline: string }; ar: { headline: string } };
    expect(narrative.en.headline.length).toBeGreaterThan(10);
    expect(narrative.ar.headline).toMatch(/\p{Script=Arabic}/u);
    // It reaches the owner once, with the link to the page (02 §3.5).
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain('Week 43 · 19 to 25 October');
    // The report's own page: Results would show the week so far, not week 43.
    expect(sent[0]!.body).toContain('https://app.marsa.example/app/reports/2026-W43');
    expect(sent[0]!.body).not.toMatch(/staff time|hours? freed/i);
    // By email: the period as the heading, one paragraph per line, the button instead of the bare link.
    expect(sent[0]!.email).toMatchObject({
      subject: 'Results · Week 43 · 19 to 25 October',
      heading: 'Results · Week 43 · 19 to 25 October',
      paragraphs: ['85 tasks · AED 2,150 in errors caught before payment', expect.any(String)],
      action: { label: 'Open the report', url: '/app/reports/2026-W43' },
    });
    // Yesterday's snapshot is kept (metrics.rollup).
    expect((await reportsRepo.snapshotOn(scope, '2026-10-25'))?.metrics).toMatchObject({ tasks: 0 });
  });

  it('runs later that day write nothing new', async () => {
    current = new Date('2026-10-26T05:10:00Z');
    await run();
    const rows = await rawDb(db).select().from(schema.reports).where(eq(schema.reports.tenantId, t.id));
    expect(rows).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });
});
