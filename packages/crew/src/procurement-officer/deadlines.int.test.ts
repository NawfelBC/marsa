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
  it('before the chase point nothing; after it one reminder per silent partner, never two', async () => {
    const early = await sentRequest(1, 3); // a quarter of the way
    const late = await sentRequest(3, 1); // three quarters of the way
    expect(await chaseSlowPartners(deps())).toBe(2);
    const reminders = await rawDb(db)
      .select({
        title: schema.approvals.title,
        subjectId: schema.approvals.subjectId,
        payload: schema.approvals.payload,
      })
      .from(schema.approvals)
      .where(and(eq(schema.approvals.tenantId, t.id), eq(schema.approvals.kind, 'send_email')));
    expect(reminders.every((r) => r.subjectId === late.id)).toBe(true);
    expect(reminders.map((r) => r.title).sort()).toEqual([
      `Remind Kilima Logistics about ${late.ref}`,
      `Remind Nairobi Freight about ${late.ref}`,
    ]);
    const message = reminders[0]!.payload.message as { subject: string };
    expect(message.subject).toBe(`RE: [${late.ref}] Rate request: Jebel Ali to Nairobi`);
    // The next run finds nobody new to remind.
    expect(await chaseSlowPartners(deps(new Date(now.getTime() + 15 * 60_000)))).toBe(0);
    expect(early.id).not.toBe(late.id);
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
