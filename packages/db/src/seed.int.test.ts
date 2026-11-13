import { anchorNow, CANONICAL_ANCHOR } from '@marsa/core/anchor';
import { ALL_DEMO_ORGANIZATIONS, DEMO_TENANT } from '@marsa/fixtures';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL } from '../test/db';
import { createDb } from './client';
import { verifyPassword } from './passwords';
import { quotesRepo, shipmentViewsRepo, tenantsRepo } from './repos';
import * as metrics from './metrics';
import { forTenant } from './scope';
import { fromHandle } from './scope';
import * as s from './schema';
import { seedDemo } from './seed';
import { verifyDemoSeed } from './seed/verify';
import { newTraceId } from '@marsa/core/trace';
import { comingUp, moneyProtected, onTrack, watchDoor } from '@marsa/core/home';
import { localDateString, zonedTime } from '@marsa/core/time';
import { needsAttention } from '@marsa/core/shipments';

const handle = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => handle.close());
// A full demo seed takes 13–16 s on a CI runner and several tests seed two or three times: the suite's 30 s
// would fail them on a slow run, not on a wrong value.
vi.setConfig({ testTimeout: 120_000 });

async function counts(tenantId: string) {
  const tables = {
    users: s.users,
    crew: s.tenantCrew,
    orgs: s.organizations,
    contacts: s.contacts,
    shipments: s.shipments,
    connections: s.connections,
    mailboxes: s.mailboxes,
  };
  const out: Record<string, number> = {};
  for (const [name, table] of Object.entries(tables)) {
    const rows = await handle.db
      .select({ n: sql<number>`count(*)::int` })
      .from(table)
      .where(eq(table.tenantId, tenantId));
    out[name] = rows[0]!.n;
  }
  return out;
}

describe('demo seed v2', () => {
  it('creates the demo tenant, users, crew, organizations and shipments; re-running gives the same result', async () => {
    const first = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const firstCounts = await counts(first.tenantId);
    const second = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    expect(second.tenantId).toBe(first.tenantId);
    expect(second.operatorId).toBe(first.operatorId);
    expect(await counts(second.tenantId)).toEqual(firstCounts);
    expect(firstCounts).toMatchObject({
      users: 6,
      crew: 13,
      shipments: 237,
      orgs: ALL_DEMO_ORGANIZATIONS.length,
      mailboxes: 3,
      // M14 added the `mail_import` connection of the past-emails import.
      connections: 6,
    });
  });

  it('hires nine crew members in normal mode and leaves the four Full roles off', async () => {
    const result = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const crew = await handle.db
      .select()
      .from(s.tenantCrew)
      .where(eq(s.tenantCrew.tenantId, result.tenantId));
    expect(crew.filter((c) => c.enabled && c.mode === 'normal')).toHaveLength(9);
    expect(
      crew
        .filter((c) => !c.enabled)
        .map((c) => c.roleKey)
        .sort(),
    ).toEqual(['cost_controller', 'credit_controller', 'knowledge_officer', 'tender_analyst']);
  });

  it('stores valid settings and anchors dates to the demo day (KCS-10318 arrives Thu 29 Oct)', async () => {
    const result = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const [tenant] = await handle.db.select().from(s.tenants).where(eq(s.tenants.id, result.tenantId));
    expect(tenant).toMatchObject({
      slug: DEMO_TENANT.slug,
      package: 'growth',
      isDemo: true,
      refPrefix: 'KCS',
    });
    const scope = forTenant(fromHandle(handle), {
      tenantId: result.tenantId,
      traceId: newTraceId(),
      actor: { type: 'system', userId: null, role: null },
    });
    const rules = await tenantsRepo.getRules(scope);
    expect(rules.operator.qualityReviewDay).toBe('thu');
    expect(rules.brief.recipients).toEqual([result.users.khalid]);
    // Scoped: other tests' tenants use the same refs.
    const [kcs] = await handle.db
      .select()
      .from(s.shipments)
      .where(and(eq(s.shipments.tenantId, result.tenantId), eq(s.shipments.ref, 'KCS-10318')));
    expect(kcs!.eta!.toISOString()).toBe('2026-10-29T02:00:00.000Z');
    expect(kcs!.containers[0]!.number).toBe('MSCU6612083');
  });

  it('KCS-10342: the engine compares its documents into 12 fields, 11 match, the weight fails (09 §1.6)', async () => {
    const result = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const [kcs] = await handle.db
      .select({ id: s.shipments.id })
      .from(s.shipments)
      .where(and(eq(s.shipments.tenantId, result.tenantId), eq(s.shipments.ref, 'KCS-10342')));
    const rows = await handle.db
      .select()
      .from(s.checks)
      .where(and(eq(s.checks.tenantId, result.tenantId), eq(s.checks.subjectId, kcs!.id)));
    expect(rows).toHaveLength(12);
    expect(rows.filter((r) => r.result === 'pass')).toHaveLength(11);
    const weight = rows.find((r) => r.field === 'gross_weight')!;
    expect(weight).toMatchObject({ result: 'fail', status: 'open', message: 'Digits swapped on B/L' });
    expect(weight.details).toMatchObject({
      docType: 'bill_of_lading',
      majority: 18_040,
      digitsSwapped: true,
    });
    const [approval] = await handle.db
      .select()
      .from(s.approvals)
      .where(eq(s.approvals.id, weight.approvalId!));
    expect(approval).toMatchObject({ kind: 'resolve_mismatch', status: 'pending', subjectType: 'document' });
    expect(approval!.payload.checkIds).toEqual([weight.id]);
  });

  it('a reset keeps the demo users signed in and the AI mode the operator chose', async () => {
    const first = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    await handle.db.update(s.users).set({ sessionVersion: 3 }).where(eq(s.users.id, first.users.faisal!));
    await handle.db
      .update(s.tenants)
      .set({ aiConfig: { monthlyBudgetUsd: 150, offline: true } })
      .where(eq(s.tenants.id, first.tenantId));
    const second = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    // Same ids and session versions: the laptop and the phone stay signed in, impersonation stays valid.
    expect(second.users).toEqual(first.users);
    const [faisal] = await handle.db.select().from(s.users).where(eq(s.users.id, second.users.faisal!));
    expect(faisal!.sessionVersion).toBe(3);
    const [tenant] = await handle.db.select().from(s.tenants).where(eq(s.tenants.id, second.tenantId));
    expect(tenant!.aiConfig).toEqual({ monthlyBudgetUsd: 150, offline: true });

    await handle.db
      .update(s.tenants)
      .set({ aiConfig: { monthlyBudgetUsd: 150, offline: false } })
      .where(eq(s.tenants.id, first.tenantId));
    await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const [live] = await handle.db.select().from(s.tenants).where(eq(s.tenants.id, second.tenantId));
    expect(live!.aiConfig).toEqual({ monthlyBudgetUsd: 150 });
  });

  it('gives every demo user (and the operator) the demo password', async () => {
    const result = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const [faisal] = await handle.db.select().from(s.users).where(eq(s.users.id, result.users.faisal!));
    const [operator] = await handle.db.select().from(s.users).where(eq(s.users.id, result.operatorId));
    expect(await verifyPassword(faisal!.passwordHash, 'demo-password-123')).toBe(true);
    expect(await verifyPassword(operator!.passwordHash, 'demo-password-123')).toBe(true);
    expect(operator!.role).toBe('operator');
  });

  it('renames the operator to DEMO_OPERATOR_EMAIL instead of adding a second one (B191)', async () => {
    const operatorEmail = (id: string) =>
      handle.db
        .select({ email: s.users.email })
        .from(s.users)
        .where(eq(s.users.id, id))
        .then((rows) => rows[0]?.email);
    const before = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    try {
      const renamed = await seedDemo(handle.db, {
        anchor: CANONICAL_ANCHOR,
        password: 'demo-password-123',
        operatorEmail: 'Nawfel@usemarsa.example',
      });
      expect(renamed.operatorId).toBe(before.operatorId);
      expect(await operatorEmail(before.operatorId)).toBe('nawfel@usemarsa.example');
      const again = await seedDemo(handle.db, {
        anchor: CANONICAL_ANCHOR,
        password: 'demo-password-123',
        operatorEmail: 'nawfel@usemarsa.example',
      });
      expect(again.operatorId).toBe(before.operatorId);
      const operators = await handle.db
        .select({ id: s.users.id })
        .from(s.users)
        .where(sql`lower(${s.users.email}) in ('nawfel@marsa.local', 'nawfel@usemarsa.example')`);
      expect(operators).toHaveLength(1);
    } finally {
      // Back to the default address: the other tests and E2E sign in as nawfel@marsa.local.
      await handle.db
        .update(s.users)
        .set({ email: 'nawfel@marsa.local' })
        .where(eq(s.users.id, before.operatorId));
    }
  });

  it('the tenant reset covers every tenant-owned table', async () => {
    const withTenant = await handle.db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'tenant_id' order by table_name`,
    );
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./seed/reset.ts', import.meta.url), 'utf8');
    const covered = new Set(
      [...source.matchAll(/s\.(\w+)/g)].map((m) => m[1]!.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)),
    );
    const missing = withTenant.rows.map((r) => r.table_name).filter((t) => !covered.has(t));
    expect(missing).toEqual([]);
  });
});

describe('shipment views on the demo', () => {
  it('the week views list exactly the shipments the week counts count', async () => {
    const result = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const scope = forTenant(fromHandle(handle), {
      tenantId: result.tenantId,
      traceId: newTraceId(),
      actor: { type: 'system', userId: null, role: null },
    });
    const now = anchorNow(CANONICAL_ANCHOR);
    const timeZone = DEMO_TENANT.timezone;
    const k = await shipmentViewsRepo.kpis(scope, { now, timeZone });
    const arriving = await shipmentViewsRepo.listRows(scope, { filter: { week: 'arriving' }, now, timeZone });
    const departing = await shipmentViewsRepo.listRows(scope, {
      filter: { week: 'departing' },
      now,
      timeZone,
    });
    expect(arriving.total).toBe(k.arriving.total);
    expect(departing.total).toBe(k.departing);
    expect(arriving.total).toBeGreaterThan(0);
  });

  it('every view tab counts exactly the list it opens, with and without a mode or search', async () => {
    const result = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const scope = forTenant(fromHandle(handle), {
      tenantId: result.tenantId,
      traceId: newTraceId(),
      actor: { type: 'system', userId: null, role: null },
    });
    const now = anchorNow(CANONICAL_ANCHOR);
    const timeZone = DEMO_TENANT.timezone;
    for (const base of [{}, { mode: 'air' as const }, { mode: 'sea' as const, q: 'KCS-10' }]) {
      const c = await shipmentViewsRepo.viewCounts(scope, { filter: base, now, timeZone });
      const total = async (view: shipmentViewsRepo.ShipmentFilter) =>
        (await shipmentViewsRepo.listRows(scope, { filter: { ...base, ...view }, now, timeZone })).total;
      expect(c.active).toBe(await total({}));
      expect(c.attention).toBe(await total({ attention: true }));
      expect(c.arriving).toBe(await total({ week: 'arriving' }));
      expect(c.departing).toBe(await total({ week: 'departing' }));
    }
    // Unfiltered, the tabs agree with the sidebar and the week counts.
    const all = await shipmentViewsRepo.viewCounts(scope, { now, timeZone });
    const k = await shipmentViewsRepo.kpis(scope, { now, timeZone });
    expect(all.active).toBe(k.active);
    expect(all.arriving).toBe(k.arriving.total);
    expect(all.attention).toBeGreaterThan(0);
  });

  it("Home's Watch door agrees with the Needs attention tab, and the seed draws the design (FEATURES-WOW §7)", async () => {
    const result = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const scope = forTenant(fromHandle(handle), {
      tenantId: result.tenantId,
      traceId: newTraceId(),
      actor: { type: 'system', userId: null, role: null },
    });
    const now = anchorNow(CANONICAL_ANCHOR);
    const timeZone = DEMO_TENANT.timezone;
    // Home's computation, as its loader does it: the rows of every active shipment, the tab's own rule.
    const rows = await shipmentViewsRepo.allRows(scope, { now, timeZone });
    const track = onTrack(rows.map((r) => r.state));
    const tab = await shipmentViewsRepo.listRows(scope, {
      filter: { attention: true },
      pageSize: 1000,
      now,
      timeZone,
    });
    const counts = await shipmentViewsRepo.viewCounts(scope, { now, timeZone });
    expect(track.attention).toBe(counts.attention);
    expect(track.attention).toBe(tab.total);
    expect(track.active).toBe(counts.active);
    expect(
      rows
        .filter((r) => needsAttention(r.state))
        .map((r) => r.ref)
        .sort(),
    ).toEqual(tab.rows.map((r) => r.ref).sort());
    // The demo's canonical state (09 §Home): "4 of 142 · 138 on track", Ningbo → Jebel Ali the most urgent.
    expect(watchDoor(track)).toMatchObject({ value: '4', unit: 'of 142', sub: '138 on track' });
    expect(tab.rows.map((r) => r.ref).sort()).toEqual(['KCS-10291', 'KCS-10318', 'KCS-10342', 'KCS-10377']);
    expect(tab.rows[0]).toMatchObject({
      ref: 'KCS-10318',
      originName: 'Ningbo',
      destinationName: 'Jebel Ali',
    });
    // Home takes the first row that needs attention in the list's own order: the tab's first row.
    expect(rows.find((r) => needsAttention(r.state))?.ref).toBe(tab.rows[0]!.ref);

    // Protected: AED 3,120 today, AED 18,640 this month, each the sum of its linked catches.
    const monthStart = zonedTime(`${localDateString(now, timeZone).slice(0, 7)}-01`, '00:00', timeZone);
    const money = moneyProtected(
      await metrics.moneyCatches(scope, { start: monthStart, end: now }),
      now,
      timeZone,
    );
    expect([money.today, money.month]).toEqual([312_000, 1_864_000]);
    expect(money.items.every((i) => /^\/app\/(invoices|shipments)\//.test(i.href))).toBe(true);

    // Coming up: the design's four lines, in its order.
    const quotes = await quotesRepo.latestQuoteByShipment(
      scope,
      rows.filter((r) => r.keyDate.kind === 'ready').map((r) => r.id),
    );
    const coming = comingUp(
      rows.map((r) => {
        const q = quotes.get(r.id);
        return { ...r, quote: q ? { number: q.number, href: `/app/quotes/${q.id}` } : null };
      }),
      now,
      timeZone,
    );
    expect(coming.map((c) => `${c.subject} ${c.text} · ${c.when}`)).toEqual([
      'KCS-10318 arrives Jebel Ali · Thu 29',
      'MAEU8731518 free time ends · in 2 days',
      'KCS-10342 sails to Mundra · Fri 30',
      'Q-1194 Al Majid cargo ready · Thu 29',
    ]);
    expect(coming.map((c) => c.tone)).toEqual(['crit', 'warn', 'info', 'info']);
  });
});

describe('demo clock (09 §1.3)', () => {
  it('records how far the seeded "today" is from the moment of seeding', async () => {
    const result = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const scope = forTenant(fromHandle(handle), {
      tenantId: result.tenantId,
      traceId: newTraceId(),
      actor: { type: 'system', userId: null, role: null },
    });
    const offset = await tenantsRepo.demoClockOffsetMs(scope);
    const expected = anchorNow(CANONICAL_ANCHOR).getTime() - Date.now();
    expect(Math.abs(offset! - expected)).toBeLessThan(60_000);
  });
});

describe('seed:verify (09 §1.6)', () => {
  it('reproduces every canonical value of the M2 screens at the canonical anchor', async () => {
    await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const { differences } = await verifyDemoSeed(handle);
    expect(differences).toEqual([]);
  });

  it('on another day every value matches except those tied to a calendar period (09 §1.3, §5)', async () => {
    const anchor = { ...CANONICAL_ANCHOR, date: '2026-11-26' };
    await seedDemo(handle.db, { anchor, password: 'demo-password-123' });
    const { differences, dateDependent } = await verifyDemoSeed(handle);
    expect(differences).toEqual([]);
    expect(dateDependent.map((d) => d.item)).toContain('invoices checked this month');
    // The canonical anchor again, for the suites after this one.
    await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
  });

  // Today's tasks keep their clock time, so the night's work never slides past 07:00 (a 14:24 reset
  // used to count more than 571, a 04:19 one none).
  it('reset in the afternoon: still 571 tasks since 07:00 and every value matches', async () => {
    const anchor = { ...CANONICAL_ANCHOR, time: '14:24' };
    await seedDemo(handle.db, { anchor, password: 'demo-password-123' });
    const { differences } = await verifyDemoSeed(handle);
    expect(differences).toEqual([]);
    await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
  });

  it('reset before 09:46: no task is in the future, and the morning count is listed as time-dependent', async () => {
    const anchor = { ...CANONICAL_ANCHOR, time: '08:00' };
    const result = await seedDemo(handle.db, { anchor, password: 'demo-password-123' });
    const [late] = await handle.db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.auditLog)
      .where(
        and(
          eq(s.auditLog.tenantId, result.tenantId),
          eq(s.auditLog.actorType, 'crew'),
          sql`${s.auditLog.createdAt} > ${anchorNow(anchor)}`,
        ),
      );
    expect(late!.n).toBe(0);
    const { differences, dateDependent } = await verifyDemoSeed(handle);
    expect(differences).toEqual([]);
    expect(dateDependent.map((d) => d.item)).toContain('tasks since workday start');
    await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
  });

  // A reset just after midnight (the default working-day anchor at 00:34) cannot place this morning's
  // work or a quote sent "2 h ago" before midnight: the feed order and "Sent 34 min ago" follow "now".
  it('reset just after midnight: the feed and relative times are listed as time-dependent', async () => {
    const anchor = { ...CANONICAL_ANCHOR, time: '00:34' };
    await seedDemo(handle.db, { anchor, password: 'demo-password-123' });
    const { differences, dateDependent } = await verifyDemoSeed(handle);
    expect(differences).toEqual([]);
    expect(dateDependent.map((d) => d.item)).toEqual(
      expect.arrayContaining(['live crew activity', 'quotes: Zenith card']),
    );
    await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
  });
});

describe('live demo inbox through a reset (B280)', () => {
  it('a reset removes guest emails and keeps the alias, its open window and its extra senders', async () => {
    const first = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    const [fwd] = await handle.db
      .select()
      .from(s.connections)
      .where(and(eq(s.connections.tenantId, first.tenantId), eq(s.connections.kind, 'forwarding')));
    const alias = (fwd!.config as { address: string }).address;
    const until = new Date(Date.now() + 3_600_000);
    await handle.db
      .insert(s.demoInboxes)
      .values({
        alias,
        openUntil: until,
        extraDomains: ['gulfline.test'],
        extraAddresses: ['sara@gmail.com'],
      })
      .onConflictDoUpdate({
        target: s.demoInboxes.alias,
        set: { openUntil: until, extraDomains: ['gulfline.test'], extraAddresses: ['sara@gmail.com'] },
      });
    const [guest] = await handle.db
      .insert(s.messages)
      .values({
        tenantId: first.tenantId,
        connectionId: fwd!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: `fwd:guest-${newTraceId()}`,
        fromAddress: 'layla.haddad@gmail.com',
        subject: 'Quote please',
        status: 'new',
      })
      .returning({ id: s.messages.id });

    const second = await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: 'demo-password-123' });
    expect(await handle.db.select().from(s.messages).where(eq(s.messages.id, guest!.id))).toEqual([]);
    const conns = await handle.db
      .select()
      .from(s.connections)
      .where(and(eq(s.connections.tenantId, second.tenantId), eq(s.connections.kind, 'forwarding')));
    expect(conns.map((c) => [c.status, (c.config as { address: string }).address])).toEqual([
      ['connected', alias],
    ]);
    const [kept] = await handle.db.select().from(s.demoInboxes).where(eq(s.demoInboxes.alias, alias));
    expect(kept).toMatchObject({
      openUntil: until,
      extraDomains: ['gulfline.test'],
      extraAddresses: ['sara@gmail.com'],
    });
    await handle.db.delete(s.demoInboxes).where(eq(s.demoInboxes.alias, alias));
  });
});
