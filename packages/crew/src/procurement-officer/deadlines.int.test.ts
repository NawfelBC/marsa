import type { AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { forTenant, quotesRepo, rateRequestsRepo, systemContext, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chaseSlowPartners, noRepliesClosed, noRepliesYet } from './deadlines';
import type { ProcurementDeps } from './request-rates';

// The Procurement Officer between asking and pricing (02 §3.7 steps 4 and 7): one reminder per silent
// partner at the chase point, the sales team told when nobody answered, and a request closed after the
// extension hands the quote to a person.

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T08:00:00Z'); // 12:00 in Dubai
const notified: string[] = [];
const notifier: Notifier = {
  notify: async (m) => {
    notified.push(m.title);
    return { emailed: [], notified: [] };
  },
};
let t: TestTenant;
let scope: TenantDb;
let partners: string[];

const deps = (at = now): ProcurementDeps => ({
  scope,
  ai: {} as AiRuntime,
  notifier,
  rules: DEFAULT_RULES,
  now: at,
  timeZone: 'Asia/Dubai',
});

async function sentRequest(sentHoursAgo: number, deadlineInHours: number) {
  const [q] = await rawDb(db)
    .insert(schema.quotes)
    .values({ tenantId: t.id, number: `Q-${newTraceId().slice(-6)}`, status: 'needs_rates' })
    .returning({ id: schema.quotes.id });
  const request = await rateRequestsRepo.createRateRequest(scope, {
    quoteId: q!.id,
    lane: { origin: 'Jebel Ali', destination: 'Nairobi' },
    cargo: {},
    deadlineAt: new Date(now.getTime() + deadlineInHours * 3_600_000),
    partnerIds: partners,
    now,
  });
  await rawDb(db)
    .update(schema.rateRequests)
    .set({
      status: 'sent',
      lane: {
        origin: 'Jebel Ali',
        destination: 'Nairobi',
        sentAt: new Date(now.getTime() - sentHoursAgo * 3_600_000).toISOString(),
      },
    })
    .where(eq(schema.rateRequests.id, request.id));
  return { ...request, quoteId: q!.id };
}

beforeAll(async () => {
  t = await createTestTenant(db);
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'procurement_officer'));
  await createTestUser(db, t.id, { role: 'manager', department: 'sales' });
  await rawDb(db)
    .insert(schema.tenantCrew)
    .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' })
    .onConflictDoNothing();
  const rows = await rawDb(db)
    .insert(schema.organizations)
    .values(
      ['Nairobi Freight', 'Kilima Logistics'].map((name) => ({
        tenantId: t.id,
        name,
        nameNormalized: name.toLowerCase(),
        kind: 'partner_agent' as const,
        emails: [`rates@${name.split(' ')[0]!.toLowerCase()}.example`],
      })),
    )
    .returning({ id: schema.organizations.id });
  partners = rows.map((r) => r.id);
});

describe('slow partners', () => {
  // B253: Tuesday 08:55 Dubai, the company's day 07:00–19:00. A follow-up 4 working hours after the
  // request, once; still silent 4 working hours after it, a person is told and the supplier is "no reply".
  it('a follow-up after 4 working hours, once; still silent after it, a person is told', async () => {
    const request = await sentRequest(0, 6);
    const base = new Date('2026-10-27T04:55:00Z');
    await rawDb(db)
      .update(schema.rateRequests)
      .set({ lane: { origin: 'Jebel Ali', destination: 'Nairobi', sentAt: base.toISOString() } })
      .where(eq(schema.rateRequests.id, request.id));
    const own = <T extends { subjectId: string | null }>(rows: T[]) =>
      rows.filter((r) => r.subjectId === request.id);
    const followUps = async () =>
      own(
        await rawDb(db)
          .select({
            title: schema.approvals.title,
            subjectId: schema.approvals.subjectId,
            payload: schema.approvals.payload,
          })
          .from(schema.approvals)
          .where(and(eq(schema.approvals.tenantId, t.id), eq(schema.approvals.kind, 'send_email'))),
      );
    const at = (hours: number) => deps(new Date(base.getTime() + hours * 3_600_000));
    await chaseSlowPartners(at(2));
    expect(await followUps()).toHaveLength(0);
    await chaseSlowPartners(at(4));
    const drafted = await followUps();
    expect(drafted.map((r) => r.title).sort()).toEqual([
      `Follow up Kilima Logistics on ${request.ref}`,
      `Follow up Nairobi Freight on ${request.ref}`,
    ]);
    const message = drafted[0]!.payload.message as { subject: string; body: string };
    expect(message.subject).toBe(`RE: [${request.ref}] Rate request: Jebel Ali to Nairobi`);
    expect(message.body).not.toMatch(/\bAI\b|Marsa/);
    // The next run, a quarter of an hour on, drafts nothing new.
    await chaseSlowPartners(at(4.25));
    expect(await followUps()).toHaveLength(2);
    // 4 working hours after the follow-up (16:55): a person is told, once.
    await chaseSlowPartners(at(8));
    expect(notified).toContain(`Kilima Logistics, Nairobi Freight have not answered ${request.ref}`);
    const statuses = (await rateRequestsRepo.requestByRef(scope, request.ref))!.recipients.map(
      (r) => r.status,
    );
    expect(statuses).toEqual(['no_reply', 'no_reply']);
    const before = notified.length;
    await chaseSlowPartners(at(9));
    expect(notified.length).toBe(before);
  });

  it('the follow-up waits for the next working day (Thursday evening → Monday when Friday is off)', async () => {
    const request = await sentRequest(0, 6);
    const thu = new Date('2026-10-29T14:00:00Z'); // 18:00 Dubai Thursday
    await rawDb(db)
      .update(schema.rateRequests)
      .set({ lane: { origin: 'Jebel Ali', destination: 'Nairobi', sentAt: thu.toISOString() } })
      .where(eq(schema.rateRequests.id, request.id));
    const satToThu = {
      ...DEFAULT_RULES,
      general: { ...DEFAULT_RULES.general, workingDays: ['sat', 'sun', 'mon', 'tue', 'wed', 'thu'] as const },
    } as unknown as typeof DEFAULT_RULES;
    const run = (iso: string) => chaseSlowPartners({ ...deps(new Date(iso)), rules: satToThu });
    // 1 h on Thursday, the other 3 on Saturday from 07:00: due Saturday 10:00 Dubai (06:00 UTC).
    await run('2026-10-31T05:59:00Z');
    const mine = async () =>
      (
        await rawDb(db)
          .select({ subjectId: schema.approvals.subjectId })
          .from(schema.approvals)
          .where(and(eq(schema.approvals.tenantId, t.id), eq(schema.approvals.kind, 'send_email')))
      ).filter((r) => r.subjectId === request.id);
    expect(await mine()).toHaveLength(0);
    await run('2026-10-31T06:00:00Z');
    expect(await mine()).toHaveLength(2);
  });

  it('a quote already sent to the customer is not chased', async () => {
    const request = await sentRequest(0, 6);
    await rawDb(db)
      .update(schema.quotes)
      .set({ status: 'sent' })
      .where(eq(schema.quotes.id, request.quoteId));
    await chaseSlowPartners(deps(new Date(now.getTime() + 30 * 3_600_000)));
    const rows = await rawDb(db)
      .select({ subjectId: schema.approvals.subjectId })
      .from(schema.approvals)
      .where(eq(schema.approvals.tenantId, t.id));
    expect(rows.some((r) => r.subjectId === request.id)).toBe(false);
  });
});

describe('nobody answered', () => {
  it('extended once with the team told, then closed and the quote handed to a person', async () => {
    const request = await sentRequest(4, -0.1);
    await noRepliesYet(deps(), request, new Date(now.getTime() + 4 * 3_600_000));
    expect(notified).toContain(`No partner has answered ${request.ref} yet`);
    await noRepliesClosed(deps(), request);
    const quote = await quotesRepo.getQuoteDetail(scope, request.quoteId);
    expect(quote).toMatchObject({
      status: 'draft',
      handedToPersonReason: `No partner answered ${request.ref}: price it by hand`,
    });
    expect((await rateRequestsRepo.requestByRef(scope, request.ref))?.status).toBe('closed');
    expect(notified).toContain(`No partner answered ${request.ref}`);
  });
});
