import { newTraceId, traceShortCode } from '@marsa/core/trace';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '../test/factories';
import { recordErrorEvent, recordJobEvent, recordRequest } from './observability';
import { aiCallsRepo, opsConsoleRepo as ops } from './repos';
import { asOperator, asSystem, unwrap } from './scope';
import {
  approvals,
  auditLog,
  connections,
  mailboxes,
  messages,
  quotes,
  shipments,
  tenantCrew,
} from './schema';

// The operator console's reads (07 §4): per-tenant figures, filters, paging and the trace merge.

const db = testDb();
afterAll(() => db.close());
let a: TestTenant;
let b: TestTenant;
let op: ReturnType<typeof asOperator>;
const traceA = newTraceId();
const FP = `fp-ops-${traceA}`;
const RUN = traceA.slice(-6);
const REF = `OPS-${RUN}`;
const QUOTE = `Q-OPS-${RUN}`;
const SENDER = `rashid.${RUN}@GulfHomeware.ae`;
const now = new Date();
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

const aiRecord = (traceId: string, overrides: Partial<aiCallsRepo.AiCallRecord> = {}) => ({
  crewRoleKey: 'operations_coordinator' as const,
  promptKey: 'message.classify',
  promptVersion: 1,
  provider: 'fake',
  model: 'gemini-3.5-flash-lite',
  tier: 'fast' as const,
  input: { parts: [] },
  outputRaw: '{"classification":"quote_request"}',
  outputParsed: { classification: 'quote_request' },
  schemaValid: true,
  repairAttempted: false,
  errorKind: null,
  errorMessage: null,
  tokensIn: 800,
  tokensOut: 150,
  costUsd: 0.001,
  latencyMs: 1000,
  confidence: 0.9,
  traceId,
  jobId: null,
  subjectType: null,
  subjectId: null,
  attempt: 1,
  replayOfId: null,
  ...overrides,
});

beforeAll(async () => {
  a = await createTestTenant(db, { name: 'Ops Alpha' });
  b = await createTestTenant(db, { name: 'Ops Beta' });
  const operator = await createTestUser(db, null, { role: 'operator' });
  op = asOperator(db, { userId: operator.id, role: 'operator' });
  const system = asSystem(db);
  // Tenant A: two calls (one failed) in one trace, a failed job, an error, a request, an audit row.
  await aiCallsRepo.recordAiCall(a.scope, aiRecord(traceA, { latencyMs: 400 }));
  await aiCallsRepo.recordAiCall(
    a.scope,
    aiRecord(traceA, {
      errorKind: 'rate_limited',
      errorMessage: 'Rate limited by Gemini',
      schemaValid: false,
      outputRaw: null,
      costUsd: null,
      latencyMs: 3000,
    }),
  );
  await recordJobEvent(system, {
    tenantId: a.id,
    jobName: 'message.received',
    jobId: 'job-1',
    parentJobId: null,
    status: 'failed',
    attempt: 3,
    durationMs: 120,
    error: 'Graph unreachable',
    traceId: traceA,
  });
  await recordRequest(system, {
    tenantId: a.id,
    userId: a.owner.id,
    traceId: traceA,
    method: 'POST',
    path: '/app/shipments/new',
    status: 303,
    durationMs: 80,
  });
  for (const tenantId of [a.id, a.id, b.id]) {
    await recordErrorEvent(system, {
      fingerprint: FP,
      tenantId,
      traceId: tenantId === a.id ? traceA : newTraceId(),
      service: 'worker',
      kind: 'job',
      message: 'TypeError: boom',
      context: { job: 'message.received' },
    });
  }
  await unwrap(db).insert(auditLog).values({
    tenantId: a.id,
    actorType: 'user',
    actorUserId: a.owner.id,
    action: 'shipment.created',
    summary: 'Owner created shipment OPS-1',
    traceId: traceA,
    details: {},
  });
  await unwrap(db)
    .insert(approvals)
    .values({
      tenantId: a.id,
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: 'Send quote Q-OPS',
      payload: {},
      originalPayload: {},
      idempotencyKey: newTraceId(),
      traceId: traceA,
      createdAt: ago(60),
    });
  const [connection] = await unwrap(db)
    .insert(connections)
    .values({
      tenantId: a.id,
      kind: 'outlook',
      status: 'error',
      displayName: 'Ops mailbox',
      lastError: 'Token revoked',
    })
    .returning({ id: connections.id });
  await unwrap(db)
    .insert(messages)
    .values({
      tenantId: a.id,
      connectionId: connection!.id,
      channel: 'email',
      direction: 'inbound',
      externalId: `ext-${newTraceId()}`,
      fromAddress: SENDER,
      subject: 'RFQ ops',
      status: 'needs_review',
    });
  await unwrap(db)
    .insert(shipments)
    .values({ tenantId: a.id, ref: REF, mode: 'sea_fcl', direction: 'import' });
  await unwrap(db).insert(quotes).values({ tenantId: a.id, number: QUOTE, sourceChannel: 'email' });
  // Two crew members on and one switched off: the overview counts the two.
  await unwrap(db)
    .insert(tenantCrew)
    .values([
      { tenantId: a.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' },
      { tenantId: a.id, roleKey: 'operations_coordinator', enabled: true, mode: 'normal' },
      { tenantId: a.id, roleKey: 'documentation_officer', enabled: true, mode: 'off' },
    ])
    .onConflictDoNothing();
  // Tenant B: one successful call, and a call held by the budget guard (not an AI error).
  await aiCallsRepo.recordAiCall(b.scope, aiRecord(newTraceId(), { costUsd: 0.5 }));
  await aiCallsRepo.recordAiCall(
    b.scope,
    aiRecord(newTraceId(), { errorKind: 'budget_hold', errorMessage: 'Waiting for budget', costUsd: null }),
  );
});

describe('overview', () => {
  it('counts each tenant separately', async () => {
    const rows = await ops.overview(op, new Date(now.getTime() + 1000));
    const alpha = rows.find((r) => r.id === a.id)!;
    const beta = rows.find((r) => r.id === b.id)!;
    expect(alpha).toMatchObject({
      failedJobs24h: 1,
      topFailedJob: 'message.received',
      ai15m: { calls: 2, errors: 1 },
      ai24h: { calls: 2, errors: 1 },
      pendingApprovals: 1,
      needsReview: { messages: 1, documents: 0 },
      activeMailboxes: 0,
      connections: [
        { kind: 'outlook', status: 'error', displayName: 'Ops mailbox', lastError: 'Token revoked' },
      ],
    });
    expect(alpha.spendMonthUsd).toBeCloseTo(0.001);
    expect(alpha.oldestPendingAt?.getTime()).toBe(ago(60).getTime());
    expect(beta).toMatchObject({ failedJobs24h: 0, ai24h: { calls: 2, errors: 0 }, pendingApprovals: 0 });
    expect(beta.spendMonthUsd).toBeCloseTo(0.5);
    // Today's spend starts at the operator's day; a day that starts after the calls counts none.
    expect(beta.spendTodayUsd).toBeCloseTo(0.5);
    const later = await ops.overview(op, new Date(now.getTime() + 1000), new Date(now.getTime() + 500));
    expect(later.find((r) => r.id === b.id)!.spendTodayUsd).toBe(0);
    expect(alpha.package).toBe('growth');
    expect(alpha.crewHired).toBe(2);
    expect(beta.crewHired).toBe(0);
  });

  it('counts only the mailboxes mail sync reads, not demo mailboxes', async () => {
    const t = await createTestTenant(db);
    const mailbox = async (kind: 'demo_email' | 'outlook', address: string) => {
      const [c] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: t.id, kind, status: 'connected', displayName: kind })
        .returning({ id: connections.id });
      await unwrap(db).insert(mailboxes).values({ tenantId: t.id, connectionId: c!.id, address });
    };
    const boxes = async () =>
      (await ops.overview(op, new Date(now.getTime() + 1000))).find((r) => r.id === t.id)!.activeMailboxes;
    await mailbox('demo_email', 'ops@demo.test');
    expect(await boxes()).toBe(0);
    await mailbox('outlook', 'ops@client.test');
    expect(await boxes()).toBe(1);
  });

  it('lists recent problems for one tenant or all', async () => {
    const ofA = await ops.recentProblems(op, { tenantId: a.id });
    expect(new Set(ofA.map((p) => p.kind))).toEqual(new Set(['job', 'ai', 'error']));
    expect(ofA.every((p) => p.tenantId === a.id && p.tenantName === 'Ops Alpha')).toBe(true);
    expect(ofA.find((p) => p.kind === 'ai')?.detail).toBe('rate_limited: Rate limited by Gemini');
    const all = await ops.recentProblems(op, { limit: 500 });
    expect(all.some((p) => p.tenantId === b.id)).toBe(true);
    expect(all.length).toBeLessThanOrEqual(200);
  });
});

describe('AI calls explorer', () => {
  it('filters, aggregates and pages', async () => {
    const filter = { tenantId: a.id };
    const agg = await ops.aiCallAggregates(op, filter);
    expect(agg).toMatchObject({ count: 2, errors: 1, p50LatencyMs: 1700 });
    expect(agg.totalCostUsd).toBeCloseTo(0.001);
    expect((await ops.aiCallAggregates(op, { ...filter, errorKind: 'any' })).count).toBe(1);
    expect((await ops.aiCallAggregates(op, { ...filter, schemaInvalidOnly: true })).count).toBe(1);
    expect((await ops.aiCallAggregates(op, { ...filter, minLatencyMs: 2000 })).count).toBe(1);
    expect((await ops.aiCallAggregates(op, { ...filter, text: 'quote_REQUEST' })).count).toBe(1);
    expect((await ops.aiCallAggregates(op, { ...filter, text: '100%_' })).count).toBe(0);
    const first = await ops.listAiCalls(op, filter, { limit: 1 });
    expect(first.rows).toHaveLength(1);
    expect(first.nextCursor).not.toBeNull();
    const second = await ops.listAiCalls(op, filter, { limit: 1, cursor: first.nextCursor });
    expect(second.rows).toHaveLength(1);
    expect(second.rows[0]!.id).not.toBe(first.rows[0]!.id);
    expect(second.nextCursor).toBeNull();
    // A forged cursor is ignored, not an error.
    expect((await ops.listAiCalls(op, filter, { cursor: 'not-a-cursor' })).rows).toHaveLength(2);
    const detail = await ops.getAiCallForOps(op, first.rows[0]!.id);
    expect(detail).toMatchObject({ tenantName: 'Ops Alpha', promptKey: 'message.classify' });
  });
});

describe('trace view and search', () => {
  it('merges the request, jobs, AI calls, audit, errors and approvals of a trace', async () => {
    const trace = await ops.traceRecords(op, traceA);
    expect(trace.requests).toHaveLength(1);
    expect(trace.requests[0]!.userId).toBe(a.owner.id);
    expect(trace.jobs.map((j) => j.status)).toEqual(['failed']);
    expect(trace.aiCalls).toHaveLength(2);
    expect(trace.audit.map((r) => r.summary)).toEqual(['Owner created shipment OPS-1']);
    expect(trace.errors).toHaveLength(2);
    expect(trace.approvals.map((r) => r.title)).toEqual(['Send quote Q-OPS']);
    expect(trace.tenantIds).toEqual([a.id]);
  });

  it('finds a trace by its short code and pins its AI inputs', async () => {
    const suffix = traceShortCode(traceA).replace(/^MR-/, '').replace('-', '');
    expect(await ops.tracesBySuffix(op, suffix, now)).toEqual([traceA]);
    expect(await ops.setTracePinned(op, traceA, true)).toBe(2);
  });

  it('finds shipments, quotes and email addresses whatever the case', async () => {
    expect((await ops.searchObjects(op, REF.toLowerCase())).map((h) => [h.kind, h.tenantId])).toEqual([
      ['shipment', a.id],
    ]);
    expect((await ops.searchObjects(op, QUOTE.toLowerCase())).map((h) => h.kind)).toEqual(['quote']);
    expect((await ops.searchObjects(op, SENDER.toLowerCase())).map((h) => h.kind)).toEqual(['message']);
    expect((await ops.searchObjects(op, a.owner.email.toUpperCase())).map((h) => h.kind)).toEqual(['user']);
    expect(await ops.searchObjects(op, '   ')).toEqual([]);
  });
});

describe('errors, audit and requests', () => {
  it('groups errors by fingerprint across tenants, with triage status', async () => {
    const groups = await ops.listErrorGroups(op, { now: new Date(now.getTime() + 1000) });
    const group = groups.find((g) => g.fingerprint === FP)!;
    expect(group).toMatchObject({
      total: 3,
      count24h: 3,
      tenants: 2,
      status: 'open',
      places: ['message.received'],
    });
    const onlyA = await ops.listErrorGroups(op, { now, tenantId: a.id });
    expect(onlyA.find((g) => g.fingerprint === FP)?.total).toBe(2);
    await ops.setErrorGroup(op, FP, { status: 'resolved', note: 'Fixed in 1.2' });
    await ops.setErrorGroup(op, FP, { status: 'ignored', note: null });
    const ignored = await ops.listErrorGroups(op, { now, status: 'ignored' });
    expect(ignored.find((g) => g.fingerprint === FP)).toMatchObject({
      status: 'ignored',
      note: null,
    });
    expect((await ops.listErrorGroups(op, { now, status: 'open' })).some((g) => g.fingerprint === FP)).toBe(
      false,
    );
    expect(await ops.errorEventsOf(op, FP)).toHaveLength(3);
  });

  it('searches the audit log by tenant, action prefix and text', async () => {
    const byPrefix = await ops.searchAuditForOps(op, { tenantId: a.id, action: 'shipment.' });
    expect(byPrefix.rows.map((r) => r.summary)).toEqual(['Owner created shipment OPS-1']);
    expect(byPrefix.rows[0]!.actorName).toBeTruthy();
    expect((await ops.searchAuditForOps(op, { tenantId: b.id, text: 'OPS-1' })).rows).toEqual([]);
    expect((await ops.searchAuditForOps(op, { tenantId: a.id, action: 'shipment' })).rows).toEqual([]);
  });

  it('pages through rows that share one microsecond timestamp without skipping any', async () => {
    const t = await createTestTenant(db);
    // One statement: every row gets the same now(), with microseconds a millisecond cursor cannot hold.
    await unwrap(db).execute(sql`
      insert into audit_log (tenant_id, actor_type, action, summary, trace_id, created_at)
      select ${t.id}, 'system', 'test.paging', 'row ' || g, ${newTraceId()}, now() - interval '0.000123 seconds'
      from generate_series(1, 5) g`);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const page = await ops.searchAuditForOps(op, { tenantId: t.id }, { limit: 2, cursor });
      seen.push(...page.rows.map((r) => r.summary));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(seen.sort()).toEqual(['row 1', 'row 2', 'row 3', 'row 4', 'row 5']);
  });

  it('filters the request log by status class and path', async () => {
    expect((await ops.listRequests(op, { tenantId: a.id, statusClass: 3 })).rows).toHaveLength(1);
    expect((await ops.listRequests(op, { tenantId: a.id, statusClass: 5 })).rows).toHaveLength(0);
    expect(
      (await ops.listRequests(op, { path: 'shipments/NEW', tenantId: a.id })).rows[0]?.userName,
    ).toBeTruthy();
  });

  it('reports approval quality per tenant and crew role', async () => {
    const rows = await ops.approvalQuality(op, {
      from: ago(60 * 24),
      to: new Date(now.getTime() + 60_000),
      tenantId: a.id,
    });
    expect(rows).toEqual([]);
  });

  it('the quality signals: needs review, links, latency to first draft, per tenant (07 §4.6)', async () => {
    const t = await createTestTenant(db);
    const [conn] = await unwrap(db)
      .insert(connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: connections.id });
    const received = ago(60);
    const msgs = await unwrap(db)
      .insert(messages)
      .values(
        (['processed', 'processed', 'needs_review'] as const).map((status, i) => ({
          tenantId: t.id,
          connectionId: conn!.id,
          channel: 'email' as const,
          direction: 'inbound' as const,
          externalId: newTraceId(),
          classification: 'quote_request' as const,
          status,
          linkMethod: i === 0 ? ('manual' as const) : ('reference_match' as const),
          receivedAt: received,
        })),
      )
      .returning({ id: messages.id });
    const [q] = await unwrap(db)
      .insert(quotes)
      .values({
        tenantId: t.id,
        number: 'Q-7001',
        requestMessageId: msgs[0]!.id,
        requestReceivedAt: received,
        sourceChannel: 'email',
      })
      .returning({ id: quotes.id });
    await unwrap(db)
      .insert(approvals)
      .values({
        tenantId: t.id,
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Quote ready',
        payload: { quoteId: q!.id },
        originalPayload: {},
        idempotencyKey: newTraceId(),
        traceId: newTraceId(),
        // Drafted 4 minutes after the request arrived.
        createdAt: new Date(received.getTime() + 240_000),
      });
    const s = await ops.qualitySignals(op, {
      from: ago(60 * 24),
      to: new Date(now.getTime() + 60_000),
      tenantId: t.id,
    });
    expect(s.needsReview).toEqual([{ classification: 'quote_request', processed: 3, needs_review: 1 }]);
    expect(s.linking.find((l) => l.link_method === 'manual')?.linked).toBe(1);
    expect(s.latency).toEqual([{ crew_role_key: 'pricing_officer', drafts: 1, median_seconds: 240 }]);
    // Another tenant's figures are not in this tenant's view.
    const other = await ops.qualitySignals(op, {
      from: ago(60 * 24),
      to: new Date(now.getTime() + 60_000),
      tenantId: a.id,
    });
    expect(other.latency.find((l) => l.drafts === 1 && l.median_seconds === 240)).toBeUndefined();
  });
});
