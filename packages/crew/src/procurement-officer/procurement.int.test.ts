import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  forTenant,
  inboxRepo,
  organizationsRepo,
  quotesRepo,
  rateRequestsRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { priceQuoteRequest } from '../pricing-officer/price-quote';
import { parseRateReply } from './parse-reply';
import { requestRates, type ProcurementDeps } from './request-rates';

// The M9 gate, last part (11-milestones M9, 02 §3.7): a request on a lane without rates triggers the
// Procurement Officer, partners are asked in one approval with the `[RR-<n>]` reference (D28), their
// replies are read, and once three of four answered the quote is completed from the best rate. Recorded
// Gemini answers; set MARSA_RECORD=1 (with GEMINI_API_KEY) to record new ones.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 600_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
let now = new Date('2026-10-27T04:55:00Z'); // 08:55 Dubai, Tuesday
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
    { fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`), recordOnlyMissing: true },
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
let horizon: string;
const partners: Array<{ id: string; name: string; email: string }> = [];
const deps = (): ProcurementDeps => ({
  scope,
  ai: runtime,
  notifier,
  rules: DEFAULT_RULES,
  now,
  timeZone: 'Asia/Dubai',
});

async function inbound(input: {
  from: string;
  name: string;
  subject: string;
  body: string;
  organizationId: string | null;
  classification: 'quote_request' | 'rate_reply';
}) {
  const stored = await inboxRepo.storeInbound(scope, {
    connectionId,
    mailboxId,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: null,
    threadExternalId: null,
    fromAddress: input.from,
    fromName: input.name,
    to: ['quotes@bahar.example'],
    cc: [],
    subject: input.subject,
    bodyText: input.body,
    bodyHtmlSanitized: null,
    receivedAt: now,
    headers: {},
    rawStorageKey: null,
  });
  await rawDb(db)
    .update(schema.messages)
    .set({ status: 'processed', classification: input.classification, organizationId: input.organizationId })
    .where(eq(schema.messages.id, stored.id));
  return stored.id;
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Bahar Freight Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'procurement_officer'));
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
  const [box] = await rawDb(db)
    .insert(schema.mailboxes)
    .values({ tenantId: t.id, connectionId, address: 'quotes@bahar.example', purpose: 'quotes' })
    .returning({ id: schema.mailboxes.id });
  mailboxId = box!.id;
  horizon = (await organizationsRepo.createOrganization(scope, { name: 'Horizon Foods', kind: 'customer' }))
    .id;
  for (const [name, email] of [
    ['Nairobi Freight Partners', 'rates@nairobifreight.example'],
    ['Kilima Logistics', 'rates@kilima.example'],
    ['Rift Valley Forwarders', 'rates@riftvalley.example'],
    ['Mombasa Link Cargo', 'rates@mombasalink.example'],
  ] as const) {
    const org = await organizationsRepo.createOrganization(scope, {
      name,
      kind: 'partner_agent',
      country: 'KE',
      emails: [email],
      tags: ['east_africa'],
    });
    partners.push({ id: org.id, name, email });
  }
  await rawDb(db)
    .insert(schema.marginRules)
    .values({ tenantId: t.id, scope: 'default', markupValue: 14, floorPercent: 10 });
  await rawDb(db)
    .insert(schema.tenantCrew)
    .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' })
    .onConflictDoNothing();
});

describe('the Procurement Officer (02 §3.7)', () => {
  it('no rate to Nairobi door: partners asked, three replies read, the quote completed from the best', async () => {
    const requestId = await inbound({
      from: 'supply@horizonfoods.ae',
      name: 'Daniel Costa',
      subject: 'Sea freight Jebel Ali to Nairobi, door delivery',
      body: 'Dear team, please quote 1 x 40HC from Jebel Ali to our warehouse in Nairobi (door delivery), foodstuff, 18,000 kg, ready 2 November. Regards, Daniel',
      organizationId: horizon,
      classification: 'quote_request',
    });
    const queued: string[] = [];
    const priced = await priceQuoteRequest(
      {
        ...deps(),
        scope: forTenant(db, systemContext(t.id, newTraceId(), 'pricing_officer')),
        send: async (job) => void queued.push(job),
      },
      { messageId: requestId },
    );
    expect(priced.kind).toBe('needs_rates');
    expect(queued).toEqual(['rates.request']);
    const quoteId = priced.quoteId!;

    const asked = await requestRates(deps(), { quoteId });
    expect(asked.kind).toBe('drafted');
    if (asked.kind !== 'drafted') return;
    expect(asked.partners).toBe(4);
    const approval = await approvalsRepo.getApproval(scope, asked.approvalId);
    expect(approval?.kind).toBe('send_rate_requests');
    const drafts = approval!.payload.requests as Array<{
      message: { subject: string; body: string; to: Array<{ email: string }> };
    }>;
    expect(drafts.every((d) => d.message.subject.includes(`[${asked.ref}]`))).toBe(true);
    expect(drafts.map((d) => d.message.to[0]!.email).sort()).toEqual(partners.map((p) => p.email).sort());
    // Approved and sent at 08:55 (the executor's effect).
    await rawDb(db)
      .update(schema.rateRequests)
      .set({ status: 'sent' })
      .where(eq(schema.rateRequests.id, asked.rateRequestId));
    expect((await requestRates(deps(), { quoteId })).kind).toBe('already_requested');

    const replies: Array<[number, string]> = [
      [
        0,
        `Dear Reema,\nOur all-in rate for clearance and delivery to Nairobi is USD 2,840.00 per 40HC, valid until 30 November 2026. Transit 3 days from discharge.\nRegards`,
      ],
      [
        1,
        `Hello,\nClearance USD 450\nTrucking Mombasa-Nairobi USD 2,600\nPort charges USD 380\nValidity: 30 Nov 2026. Transit 4 days.`,
      ],
      [2, `All-in USD 3,050 per 40HC to Nairobi, transit 5 days, valid until 30 November 2026.`],
    ];
    let last: Awaited<ReturnType<typeof parseRateReply>> | null = null;
    for (const [i, body] of replies) {
      now = new Date(now.getTime() + 40 * 60_000);
      const id = await inbound({
        from: partners[i]!.email,
        name: partners[i]!.name,
        subject: `RE: [${asked.ref}] Rate request: Jebel Ali to Nairobi`,
        body,
        organizationId: partners[i]!.id,
        classification: 'rate_reply',
      });
      last = await parseRateReply(deps(), { messageId: id });
      expect(last.kind).toBe('recorded');
    }
    if (last?.kind !== 'recorded') return;
    expect(last.replied).toBe(3);
    expect(last.priced?.kind).toBe('drafted');
    const quote = await quotesRepo.getQuoteDetail(scope, quoteId);
    expect(quote?.status).toBe('pending_approval');
    // Best first: USD 2,840 (AED 10,429.90), then USD 3,050; the USD 3,430 breakdown is third and left out.
    expect(quote!.options.map((o) => [o.carrier, o.costMinor])).toEqual([
      ['Nairobi Freight Partners', 1_042_990],
      ['Rift Valley Forwarders', 1_120_113],
    ]);
    const request = await rateRequestsRepo.requestForQuote(scope, quoteId);
    expect(request?.status).toBe('partially_answered');
    const quoteApproval = await approvalsRepo.getApproval(
      scope,
      (last.priced as { approvalId: string }).approvalId,
    );
    expect(quoteApproval?.evidence).toMatchObject({
      ratesIn: 3,
      ratesRequested: 4,
      // The recommended offer all-in in the company currency (B252): USD 2,840 → AED 10,429.90.
      bestPartnerRate: { amountMinor: 1_042_990, currency: 'AED', partner: 'Nairobi Freight Partners' },
    });

    // The fourth partner answers while the draft waits ("Wait"): the draft is made again with all four
    // replies and the cheaper rate (09 scenario 6).
    now = new Date(now.getTime() + 40 * 60_000);
    const fourth = await inbound({
      from: partners[3]!.email,
      name: partners[3]!.name,
      subject: `RE: [${asked.ref}] Rate request: Jebel Ali to Nairobi`,
      body: 'Dear Reema,\nAll-in USD 2,700 per 40HC delivered to Nairobi, transit 4 days, valid until 30 November 2026.\nBest regards',
      organizationId: partners[3]!.id,
      classification: 'rate_reply',
    });
    const redone = await parseRateReply(deps(), { messageId: fourth });
    expect(redone).toMatchObject({ kind: 'recorded', replied: 4, priced: { kind: 'drafted' } });
    if (redone.kind !== 'recorded' || redone.priced?.kind !== 'drafted') return;
    expect((await approvalsRepo.getApproval(scope, quoteApproval!.id))?.status).toBe('cancelled');
    expect((await approvalsRepo.getApproval(scope, redone.priced.approvalId))?.evidence).toMatchObject({
      ratesIn: 4,
      ratesRequested: 4,
      bestPartnerRate: { amountMinor: 991_575, currency: 'AED', partner: 'Mombasa Link Cargo' },
    });
    expect((await quotesRepo.getQuoteDetail(scope, quoteId))?.options[0]?.carrier).toBe('Mombasa Link Cargo');
    // The inbox says where the reply went: the request it answers and the quote it prices.
    const work = await inboxRepo.messageWork(scope, [
      { id: fourth, channel: 'email', fromAddress: partners[3]!.email, receivedAt: now },
    ]);
    expect(work.get(fourth)?.rates).toEqual({
      requestRef: asked.ref,
      quoteNumber: quote!.number,
      late: false,
    });
  });

  it('a partner who only asks a question stays asked, and the team hears the question', async () => {
    const request = await rateRequestsRepo.createRateRequest(scope, {
      quoteId: null,
      lane: { origin: 'Mombasa', destination: 'Kampala' },
      cargo: {},
      deadlineAt: new Date(now.getTime() + 3_600_000),
      partnerIds: [partners[1]!.id],
      now,
    });
    await rawDb(db)
      .update(schema.rateRequests)
      .set({ status: 'sent' })
      .where(eq(schema.rateRequests.id, request.id));
    const id = await inbound({
      from: partners[1]!.email,
      name: partners[1]!.name,
      subject: `RE: [${request.ref}] Rate request: Mombasa to Kampala`,
      body: 'Hello, before we can quote: what is the commodity, and is the cargo stackable? Thanks, Grace',
      organizationId: partners[1]!.id,
      classification: 'rate_reply',
    });
    const outcome = await parseRateReply(deps(), { messageId: id });
    expect(outcome.kind).toBe('question');
    const after = await rateRequestsRepo.requestByRef(scope, request.ref);
    expect(after?.recipients.map((r) => r.status)).toEqual(['pending']);
    expect(notified).toContain(`Kilima Logistics has a question about ${request.ref}`);
  });

  it('an out-of-office reply is ignored and the deadline stands', async () => {
    const request = await rateRequestsRepo.createRateRequest(scope, {
      quoteId: null,
      lane: { origin: 'Mombasa', destination: 'Kampala' },
      cargo: {},
      deadlineAt: new Date(now.getTime() + 3_600_000),
      partnerIds: [partners[3]!.id],
      now,
    });
    await rawDb(db)
      .update(schema.rateRequests)
      .set({ status: 'sent' })
      .where(eq(schema.rateRequests.id, request.id));
    const id = await inbound({
      from: partners[3]!.email,
      name: partners[3]!.name,
      subject: `Automatic reply: [${request.ref}] Rate request`,
      body: 'I am out of the office until 3 November with limited access to email.',
      organizationId: partners[3]!.id,
      classification: 'rate_reply',
    });
    expect((await parseRateReply(deps(), { messageId: id })).kind).toBe('out_of_office');
  });

  it.skipIf(RECORD && process.env.MARSA_RECORD_OFFLINE !== '1')(
    'offline with no recording (a ready day never recorded), the written requests go out',
    async () => {
      const before = now;
      now = new Date('2026-10-27T10:13:00Z');
      // The earlier test's replies went into rate memory (B256): this lane must have no price at all.
      await rawDb(db).delete(schema.rateObservations).where(eq(schema.rateObservations.tenantId, t.id));
      try {
        const requestId = await inbound({
          from: 'supply@horizonfoods.ae',
          name: 'Daniel Costa',
          subject: 'Sea freight Jebel Ali to Nairobi, door delivery',
          body: 'Dear team, please quote 1 x 40HC from Jebel Ali to our warehouse in Nairobi (door delivery), foodstuff, 18,000 kg, ready 2 November. Regards, Daniel',
          organizationId: horizon,
          classification: 'quote_request',
        });
        const priced = await priceQuoteRequest(
          {
            ...deps(),
            scope: forTenant(db, systemContext(t.id, newTraceId(), 'pricing_officer')),
            send: async () => {},
          },
          { messageId: requestId },
        );
        expect(priced.kind).toBe('needs_rates');
        // A ready day no recording has, so the drafts miss: the deadline and the reference never cause a
        // miss (B269), and the customer's email must still match its recorded extraction.
        const [quote] = await rawDb(db)
          .select({ cargo: schema.quotes.cargo })
          .from(schema.quotes)
          .where(eq(schema.quotes.id, priced.quoteId!));
        await rawDb(db)
          .update(schema.quotes)
          .set({ cargo: { ...quote!.cargo, readyDate: '2026-11-19' } })
          .where(eq(schema.quotes.id, priced.quoteId!));
        const traceId = newTraceId();
        const asked = await requestRates(
          { ...deps(), scope: forTenant(db, systemContext(t.id, traceId, 'procurement_officer')) },
          { quoteId: priced.quoteId! },
        );
        expect(asked.kind).toBe('drafted');
        if (asked.kind !== 'drafted') return;
        const approval = await approvalsRepo.getApproval(scope, asked.approvalId);
        const drafts = approval!.payload.requests as Array<{ message: { subject: string; body: string } }>;
        expect(drafts).toHaveLength(4);
        for (const d of drafts) {
          expect(d.message.subject).toContain(`[${asked.ref}]`);
          expect(d.message.body).toContain('Please quote Jebel Ali to Nairobi');
          expect(d.message.body).toContain('Please reply by');
        }
        // The miss is still on record, so /ops shows the call as not recorded.
        const calls = await rawDb(db)
          .select()
          .from(schema.aiCalls)
          .where(eq(schema.aiCalls.traceId, traceId));
        expect(calls.length).toBeGreaterThan(0);
        expect(calls.every((c) => c.errorMessage?.startsWith('No recording for rates.draft_request'))).toBe(
          true,
        );
      } finally {
        now = before;
      }
    },
  );
});
