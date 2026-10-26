import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, forTenant, quotesRepo, salesRepo, systemContext, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { reviewCheckin, scanQuietCustomers } from './dormant';
import { draftFollowups, type SalesDeps } from './followups';
import { handleQuoteReply } from './replies';

// The Sales Coordinator end to end (02 §3.8): a quote nobody answered gets a follow-up after two business
// days and never twice, one answered gets none, an expired one is closed; the customer's "go ahead with
// option B" books it; "can you do better" goes to the team; a regular customer gone quiet gets a check-in
// suggestion that becomes an approval only on "Review check-in". Recorded Gemini answers; set
// MARSA_RECORD=1 (with GEMINI_API_KEY) to record new ones.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 300_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T06:00:00Z'); // Tuesday 10:00 Dubai
const DAY = 86_400_000;
const notified: string[] = [];
const notifier: Notifier = {
  notify: async (m) => {
    notified.push(m.title);
    return { emailed: [], notified: [] };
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
    { fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`) },
  ),
  registry: promptRegistry(),
  pricing: {},
  now: () => now,
  sleep: async () => {},
  spendCache: new SpendCache(0),
};

let t: TestTenant;
let scope: TenantDb;
let connectionId: string;
let mailboxId: string;
let bluewave: string;
let contactId: string;
const deps = (at = now): SalesDeps => ({
  scope,
  ai: runtime,
  notifier,
  rules: DEFAULT_RULES,
  now: at,
  timeZone: 'Asia/Dubai',
});

async function message(over: Partial<typeof schema.messages.$inferInsert>) {
  const [row] = await rawDb(db)
    .insert(schema.messages)
    .values({
      tenantId: t.id,
      connectionId,
      mailboxId,
      channel: 'email',
      direction: 'inbound',
      externalId: newTraceId(),
      fromAddress: 'shipping@bluewave.example',
      fromName: 'Priya Nair',
      organizationId: bluewave,
      status: 'processed',
      ...over,
    })
    .returning({ id: schema.messages.id });
  return row!.id;
}

async function sentQuote(number: string, sentDaysAgo: number, validUntil: string, threadId: string) {
  const requestId = await message({
    threadId,
    subject: 'Rate request: Jebel Ali to Riyadh',
    bodyText: 'Please quote a truck Jebel Ali to Riyadh, 12 pallets.',
    receivedAt: new Date(now.getTime() - (sentDaysAgo * DAY + 3_600_000)),
  });
  const [q] = await rawDb(db)
    .insert(schema.quotes)
    .values({
      tenantId: t.id,
      number,
      customerId: bluewave,
      contactId,
      requestMessageId: requestId,
      mode: 'road',
      direction: 'export',
      originCode: 'AEJEA',
      originName: 'Jebel Ali',
      destinationCode: 'SARUH',
      destinationName: 'Riyadh',
      options: [
        {
          id: 'A',
          label: 'Option A · direct, 3 days',
          totalMinor: 610_000,
          currency: 'AED',
          recommended: true,
        },
        { id: 'B', label: 'Option B · via Dammam, 4 days', totalMinor: 575_000, currency: 'AED' },
      ],
      status: 'sent',
      sentAt: new Date(now.getTime() - sentDaysAgo * DAY),
      validUntil,
      sourceChannel: 'email',
    })
    .returning({ id: schema.quotes.id });
  return { id: q!.id, requestId };
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Khaleej Cargo Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'sales_coordinator'));
  await createTestUser(db, t.id, { role: 'manager', department: 'sales' });
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
  const [box] = await rawDb(db)
    .insert(schema.mailboxes)
    .values({ tenantId: t.id, connectionId, address: 'quotes@khaleej.example', purpose: 'quotes' })
    .returning({ id: schema.mailboxes.id });
  mailboxId = box!.id;
  const [org] = await rawDb(db)
    .insert(schema.organizations)
    .values({
      tenantId: t.id,
      name: 'Bluewave Textiles',
      nameNormalized: 'bluewave textiles',
      kind: 'customer',
      roles: ['customer'],
    })
    .returning({ id: schema.organizations.id });
  bluewave = org!.id;
  const [c] = await rawDb(db)
    .insert(schema.contacts)
    .values({
      tenantId: t.id,
      organizationId: bluewave,
      name: 'Ms. Nair',
      email: 'shipping@bluewave.example',
      isPrimary: true,
    })
    .returning({ id: schema.contacts.id });
  contactId = c!.id;
});

describe('follow-ups (02 §3.8 steps 1–4)', () => {
  it('two business days without an answer: one follow-up, in the thread, never twice; an answered quote gets none; an expired one closes', async () => {
    const quiet = await sentQuote('Q-5001', 3, '2026-10-30', 'thread-5001'); // Saturday
    const answered = await sentQuote('Q-5002', 3, '2026-10-30', 'thread-5002');
    await message({
      threadId: 'thread-5002',
      subject: 'RE: Q-5002',
      bodyText: 'Checking with our buyer.',
      receivedAt: new Date(now.getTime() - DAY),
    });
    const old = await sentQuote('Q-5003', 9, '2026-10-26', 'thread-5003');

    const first = await draftFollowups(deps());
    expect(first).toEqual({ drafted: 1, expired: ['Q-5003'] });
    const pending = (await approvalsRepo.pendingQueue(scope)).filter((a) => a.kind === 'send_followup');
    expect(pending).toHaveLength(1);
    const approval = await approvalsRepo.getApproval(scope, pending[0]!.id);
    expect(approval).toMatchObject({
      subjectType: 'quote',
      subjectId: quiet.id,
      title: 'Follow-up drafted, no reply in 2 days',
    });
    const msg = approval!.payload.message as {
      to: Array<{ email: string }>;
      inReplyToMessageId: string;
      subject: string;
      body: string;
    };
    expect(msg.to[0]!.email).toBe('shipping@bluewave.example');
    expect(msg.inReplyToMessageId).toBe(quiet.requestId);
    expect(`${msg.subject}\n${msg.body}`).toContain('Q-5001');
    expect((await draftFollowups(deps(new Date(now.getTime() + 3_600_000)))).drafted).toBe(0);
    const [expired] = await rawDb(db)
      .select({ status: schema.quotes.status })
      .from(schema.quotes)
      .where(eq(schema.quotes.id, old.id));
    expect(expired!.status).toBe('expired');
    expect(answered.id).not.toBe(quiet.id);
  });
});

describe('the customer answers (02 §3.8 replies)', () => {
  it('"go ahead with option B": won with B, a booking opens, the follow-up waiting is withdrawn', async () => {
    const q = await sentQuote('Q-5101', 3, '2026-10-30', 'thread-5101');
    await draftFollowups(deps());
    const reply = await message({
      threadId: 'thread-5101',
      subject: 'RE: Rate request: Jebel Ali to Riyadh',
      bodyText: 'Hello, thank you. Please go ahead with option B via Dammam. Pickup Thursday.\nPriya',
      receivedAt: now,
    });
    const outcome = await handleQuoteReply(deps(), { messageId: reply });
    expect(outcome).toMatchObject({ kind: 'won', applied: true });
    const quote = await quotesRepo.getQuoteDetail(scope, q.id);
    expect(quote).toMatchObject({ status: 'won', selectedOptionIndex: 1 });
    expect(quote!.shipmentRef).toMatch(/-\d{5}$/);
    const followups = await rawDb(db)
      .select({ status: schema.approvals.status })
      .from(schema.approvals)
      .where(and(eq(schema.approvals.subjectId, q.id), eq(schema.approvals.kind, 'send_followup')));
    expect(followups.map((f) => f.status)).toEqual(['cancelled']);
    expect(notified.some((n) => n.startsWith('Q-5101 won'))).toBe(true);
  });

  it('"can you do better?" goes to the team; a message that answers no quote is left alone', async () => {
    const q = await sentQuote('Q-5102', 2, '2026-10-30', 'thread-5102');
    const reply = await message({
      threadId: 'thread-5102',
      subject: 'RE: Q-5102',
      bodyText: 'Can you do better on the price? Our budget is lower this month.',
      receivedAt: now,
    });
    expect(await handleQuoteReply(deps(), { messageId: reply })).toEqual({ kind: 'revision', quoteId: q.id });
    expect(notified).toContain('Bluewave Textiles asks for a better price or another option on Q-5102');
    const unrelated = await message({
      threadId: 'thread-other',
      subject: 'Invoice',
      bodyText: "Please send last month's statement.",
      receivedAt: now,
    });
    expect(await handleQuoteReply(deps(), { messageId: unrelated })).toEqual({ kind: 'not_a_reply' });
  });
});

describe('customers gone quiet (02 §3.8, D8)', () => {
  it('a regular customer who stopped 58 days ago gets one check-in suggestion; "Review check-in" makes the approval', async () => {
    const [alFajr] = await rawDb(db)
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Al Fajr Building Materials',
        nameNormalized: 'al fajr building materials',
        kind: 'customer',
        roles: ['customer'],
      })
      .returning({ id: schema.organizations.id });
    await rawDb(db).insert(schema.contacts).values({
      tenantId: t.id,
      organizationId: alFajr!.id,
      name: 'Mr. Saeed',
      email: 'logistics@alfajr.example',
      isPrimary: true,
    });
    await rawDb(db)
      .insert(schema.shipments)
      .values(
        Array.from({ length: 36 }, (_, i) => ({
          tenantId: t.id,
          ref: `TQ-${9000 + i}`,
          mode: 'sea_fcl' as const,
          direction: 'export' as const,
          stage: 'closed' as const,
          customerId: alFajr!.id,
          originName: 'Jebel Ali',
          destinationName: 'Dar es Salaam',
          containers: [{ number: `MSCU${String(1000000 + i)}`, type: '40HC' }],
          bookedAt: new Date(now.getTime() - (58 + i * 5) * DAY),
        })),
      );
    expect(await scanQuietCustomers(deps())).toEqual({ suggested: 1 });
    expect(await scanQuietCustomers(deps())).toEqual({ suggested: 0 });
    const [open] = await salesRepo.openCheckins(scope);
    expect(open).toMatchObject({
      name: 'Al Fajr Building Materials',
      usually: '6 containers / month',
      daysSinceLast: 58,
      lostVolume: 'high',
      usualLane: 'Jebel Ali → Dar es Salaam',
      status: 'suggested',
    });
    expect(open!.draft.to).toBe('logistics@alfajr.example');
    expect((await approvalsRepo.pendingQueue(scope)).some((a) => a.title.startsWith('Check-in'))).toBe(false);

    const reviewed = await reviewCheckin({ ...deps(), mailboxId }, open!.id);
    expect(reviewed.ok).toBe(true);
    if (!reviewed.ok) return;
    const approval = await approvalsRepo.getApproval(scope, reviewed.approvalId);
    expect(approval).toMatchObject({
      kind: 'send_followup',
      title: 'Check-in: Al Fajr Building Materials',
      status: 'pending',
    });
    expect(approval!.payload.quoteId).toBeNull();
    expect(await salesRepo.openCheckins(scope)).toEqual([]);
    // A second click opens the same approval.
    expect(await reviewCheckin({ ...deps(), mailboxId }, open!.id)).toEqual({
      ok: true,
      approvalId: reviewed.approvalId,
    });
  });
});
