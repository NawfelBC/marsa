import { newTraceId } from '@marsa/core/trace';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { messagesRepo, pipelineRepo, quotesRepo } from './repos';
import { unwrap } from './scope';
import {
  approvals,
  auditLog,
  connections,
  mailboxes,
  messages,
  organizations,
  quotes,
  rateRequestRecipients,
  rateRequests,
  shipments,
} from './schema';

// The Quotes pipeline's data (02 §2.9): what each open quote's card needs, the period's decided quotes,
// the list's search, a person recording the outcome, and a request typed in by hand.

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T05:46:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
let t: TestTenant;
let customerId: string;
let otherId: string;
let connectionId: string;

async function quote(number: string, over: Partial<typeof quotes.$inferInsert> = {}) {
  const [row] = await unwrap(db)
    .insert(quotes)
    .values({
      tenantId: t.id,
      number,
      customerId,
      mode: 'air',
      direction: 'export',
      originCode: 'AEDXB',
      originName: 'Dubai',
      destinationCode: 'DEFRA',
      destinationName: 'Frankfurt',
      options: [{ id: 'A', totalMinor: 400_000, currency: 'AED' }],
      status: 'sent',
      sentAt: daysAgo(3),
      createdAt: daysAgo(3),
      ...over,
    })
    .returning({ id: quotes.id });
  return row!.id;
}

async function message(over: Partial<typeof messages.$inferInsert>) {
  const [row] = await unwrap(db)
    .insert(messages)
    .values({
      tenantId: t.id,
      connectionId,
      channel: 'email',
      direction: 'inbound',
      externalId: newTraceId(),
      receivedAt: daysAgo(3),
      ...over,
    })
    .returning({ id: messages.id });
  return row!.id;
}

async function approval(quoteId: string, kind: 'send_quote' | 'send_followup', status = 'pending') {
  const [row] = await unwrap(db)
    .insert(approvals)
    .values({
      tenantId: t.id,
      crewRoleKey: kind === 'send_quote' ? 'pricing_officer' : 'sales_coordinator',
      kind,
      title: kind,
      status: status as 'pending',
      payload: {},
      originalPayload: {},
      subjectType: 'quote',
      subjectId: quoteId,
      idempotencyKey: newTraceId(),
      traceId: newTraceId(),
    })
    .returning({ id: approvals.id });
  return row!.id;
}

beforeAll(async () => {
  t = await createTestTenant(db);
  const orgs = await unwrap(db)
    .insert(organizations)
    .values([
      { tenantId: t.id, name: 'Gulf Steel Works LLC', nameNormalized: 'gulf steel works', kind: 'customer' },
      { tenantId: t.id, name: 'Sino Bridge', nameNormalized: 'sino bridge', kind: 'partner_agent' },
    ])
    .returning({ id: organizations.id });
  customerId = orgs[0]!.id;
  otherId = orgs[1]!.id;
  const [c] = await unwrap(db)
    .insert(connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Demo' })
    .returning({ id: connections.id });
  connectionId = c!.id;
});

describe('open quotes and their cards', () => {
  it('a drafted follow-up, the customer’s reply in the thread, partner rates, the pending decision', async () => {
    const followed = await quote('Q-3001');
    const followup = await approval(followed, 'send_followup');

    const request = await message({ threadId: 'thread-3002', organizationId: customerId });
    const replied = await quote('Q-3002', { requestMessageId: request });
    // Before the quote went out, from someone else, and the customer's answer after it.
    await message({ threadId: 'thread-3002', organizationId: customerId, receivedAt: daysAgo(4) });
    await message({ threadId: 'thread-3002', organizationId: otherId, receivedAt: daysAgo(1) });
    await message({
      threadId: 'thread-3002',
      organizationId: customerId,
      receivedAt: daysAgo(1),
      summary: 'Customer asked for 2nd option',
    });

    const pricing = await quote('Q-3003', { status: 'pending_approval', sentAt: null, options: [] });
    const draft = await approval(pricing, 'send_quote');
    const [rr] = await unwrap(db)
      .insert(rateRequests)
      .values({ tenantId: t.id, ref: 'RR-9001', quoteId: pricing, lane: {}, status: 'partially_answered' })
      .returning({ id: rateRequests.id });
    const partners = await unwrap(db)
      .insert(organizations)
      .values(
        ['A', 'B', 'C', 'D'].map((x) => ({
          tenantId: t.id,
          name: `Partner ${x}`,
          nameNormalized: `partner ${x.toLowerCase()}`,
          kind: 'partner_agent' as const,
        })),
      )
      .returning({ id: organizations.id });
    await unwrap(db)
      .insert(rateRequestRecipients)
      .values(
        partners.map((p, i) => ({
          tenantId: t.id,
          rateRequestId: rr!.id,
          partnerId: p.id,
          status: i < 3 ? ('replied' as const) : ('pending' as const),
        })),
      );
    await quote('Q-3004', { status: 'won', outcomeAt: daysAgo(1) });

    const period = { start: daysAgo(10), end: now };
    const open = (
      await Promise.all(
        (['waiting', 'sent', 'followed_up'] as const).map((view) =>
          pipelineRepo.listQuotes(t.scope, { view, period, filter: {}, page: 1, pageSize: 500 }),
        ),
      )
    ).flatMap((p) => p.rows);
    const by = (n: string) => open.find((q) => q.number === n)!;
    expect(by('Q-3001')).toMatchObject({
      followupDrafted: true,
      pendingApprovalId: followup,
      customerReply: null,
    });
    expect(by('Q-3002').customerReply).toEqual({ at: daysAgo(1), summary: 'Customer asked for 2nd option' });
    expect(by('Q-3003')).toMatchObject({ partnerRates: { replied: 3, asked: 4 }, pendingApprovalId: draft });
    expect(open.some((q) => q.number === 'Q-3004')).toBe(false);
    expect(replied).toBeTruthy();
  });
});

describe('the period figures and the list', () => {
  it('decided quotes in the period, the won ones latest first, and the search', async () => {
    const period = { start: daysAgo(10), end: now };
    await quote('Q-3101', { status: 'won', outcomeAt: daysAgo(2), firstReplySeconds: 600 });
    await quote('Q-3102', {
      status: 'lost',
      outcomeAt: daysAgo(2),
      outcomeReason: 'price',
      firstReplySeconds: 9000,
    });
    await quote('Q-3103', { status: 'expired', outcomeAt: daysAgo(30) });
    const figures = await pipelineRepo.periodFigures(t.scope, period);
    expect(figures.decided).toEqual(
      expect.arrayContaining([
        { status: 'won', firstReplySeconds: 600 },
        { status: 'lost', firstReplySeconds: 9000 },
      ]),
    );
    expect(figures.decided.some((d) => d.status === 'expired')).toBe(false);
    expect(figures.lostReasons).toContain('price');
    const list = (
      view: pipelineRepo.QuoteView,
      filter: pipelineRepo.QuoteFilter = {},
      pageSize = 50,
      page = 1,
    ) => pipelineRepo.listQuotes(t.scope, { view, period, filter, page, pageSize });
    const won = await list('won', {}, 1);
    expect(won.total).toBeGreaterThanOrEqual(2);
    expect(won.rows).toHaveLength(1);
    expect(won.pageCount).toBe(won.total);
    // A page past the end shows the last one.
    expect((await list('won', {}, 1, 999)).page).toBe(won.total);

    expect((await list('lost')).rows.map((r) => r.number)).toEqual(['Q-3102']);
    // The period's won and lost only; expired and cancelled have their own view.
    expect((await list('won')).rows.map((r) => r.number)).not.toContain('Q-3103');
    expect((await list('expired')).rows.map((r) => r.number)).toContain('Q-3103');
    expect((await list('all', { search: 'q-3101' })).total).toBe(1);
    expect((await list('all', { search: 'gulf steel' }, 1)).rows).toHaveLength(1);
    // LIKE wildcards are searched for literally.
    expect((await list('all', { search: '%' })).total).toBe(0);
    // Mode and customer narrow every view.
    const air = await list('all', { mode: 'air' }, 500);
    expect(air.total).toBeGreaterThan(0);
    expect(air.rows.every((r) => r.mode === 'air')).toBe(true);
    expect((await list('all', { mode: 'road' }, 500)).rows.every((r) => r.mode === 'road')).toBe(true);
    expect((await list('all', { customerId }, 500)).total).toBeGreaterThan(0);
    expect(
      (await list('all', { customerId: otherId }, 500)).rows.every((r) => r.customerId === otherId),
    ).toBe(true);

    // Each tab counts exactly the list it opens, under the same filter.
    for (const filter of [{}, { mode: 'air' as const }, { search: 'q-31' }]) {
      const counts = await pipelineRepo.viewCounts(t.scope, { period, filter });
      for (const view of ['all', 'waiting', 'sent', 'followed_up', 'won', 'lost', 'expired'] as const)
        expect([view, counts[view]]).toEqual([view, (await list(view, filter, 500)).total]);
    }
    expect((await pipelineRepo.customerOptions(t.scope)).map((c) => c.id)).toContain(customerId);
  });
});

describe('recording the outcome', () => {
  it('won links the shipment and withdraws the drafted follow-up; a second decision is refused', async () => {
    const id = await quote('Q-3201');
    const followup = await approval(id, 'send_followup');
    const won = await quotesRepo.recordOutcome(t.scope, id, {
      outcome: 'won',
      reason: 'price',
      selectedOptionIndex: 0,
      shipmentId: null,
      now,
    });
    expect(won).toEqual({ ok: true, shipmentId: null, openedRef: null });
    const [row] = await unwrap(db).select().from(quotes).where(eq(quotes.id, id));
    expect(row).toMatchObject({ status: 'won', outcomeReason: null, selectedOptionIndex: 0, outcomeAt: now });
    const [f] = await unwrap(db).select().from(approvals).where(eq(approvals.id, followup));
    expect(f).toMatchObject({ status: 'cancelled', decisionNote: 'Quote marked won' });
    const audit = await unwrap(db).select().from(auditLog).where(eq(auditLog.subjectId, id));
    expect(audit.map((a) => a.action)).toContain('quote.marked_won');

    expect(
      await quotesRepo.recordOutcome(t.scope, id, {
        outcome: 'lost',
        reason: 'price',
        selectedOptionIndex: null,
        shipmentId: null,
        now,
      }),
    ).toEqual({ ok: false, reason: 'already_decided' });
    expect(
      await quotesRepo.recordOutcome(t.scope, '00000000-0000-4000-8000-000000000000', {
        outcome: 'lost',
        reason: 'price',
        selectedOptionIndex: null,
        shipmentId: null,
        now,
      }),
    ).toEqual({ ok: false, reason: 'not_found' });
  });

  it('two "Mark won" at once open one booking, linked to the quote', async () => {
    const id = await quote('Q-3204');
    const won = () =>
      quotesRepo.recordOutcome(t.scope, id, {
        outcome: 'won',
        reason: null,
        selectedOptionIndex: 0,
        shipmentId: null,
        newShipment: { mode: 'air', direction: 'export', stage: 'booked', customerId, bookedAt: now },
        now,
      });
    const results = await Promise.all([won(), won()]);
    const opened = results.filter((r) => r.ok && r.openedRef);
    expect(opened).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'already_decided' }]);
    const booked = await unwrap(db).select().from(shipments).where(eq(shipments.quoteId, id));
    expect(booked).toHaveLength(1);
    const [row] = await unwrap(db).select().from(quotes).where(eq(quotes.id, id));
    expect(row!.shipmentId).toBe(booked[0]!.id);
  });

  it('a draft waiting for approval is decided in Approvals, not here', async () => {
    const id = await quote('Q-3203', { status: 'pending_approval', sentAt: null });
    expect(
      await quotesRepo.recordOutcome(t.scope, id, {
        outcome: 'won',
        reason: null,
        selectedOptionIndex: 0,
        shipmentId: null,
        now,
      }),
    ).toEqual({ ok: false, reason: 'in_progress' });
  });

  it('a quote that expired can still be decided (the customer came back late)', async () => {
    const id = await quote('Q-3202', { status: 'expired', outcomeAt: daysAgo(1) });
    const lost = await quotesRepo.recordOutcome(t.scope, id, {
      outcome: 'lost',
      reason: 'transit_time',
      selectedOptionIndex: null,
      shipmentId: null,
      now,
    });
    expect(lost.ok).toBe(true);
    const [row] = await unwrap(db).select().from(quotes).where(eq(quotes.id, id));
    expect(row).toMatchObject({ status: 'lost', outcomeReason: 'transit_time' });
  });
});

describe('a request typed in by hand', () => {
  it('needs a mailbox, is stored once per form, and is never replied to in a provider thread', async () => {
    const input = {
      requestKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      organizationId: customerId,
      contactId: null,
      fromName: 'Omar',
      fromAddress: 'omar@gulfsteel.example',
      subject: 'Rate request: Jebel Ali to Dammam',
      bodyText: 'Road freight from Jebel Ali to Dammam.',
      now,
    };
    expect(await quotesRepo.createManualRequest(t.scope, input)).toBeNull();
    await unwrap(db)
      .insert(mailboxes)
      .values([
        { tenantId: t.id, connectionId, address: 'ops@test.example', purpose: 'operations' },
        { tenantId: t.id, connectionId, address: 'quotes@test.example', purpose: 'quotes' },
      ]);
    const first = await quotesRepo.createManualRequest(t.scope, input);
    const again = await quotesRepo.createManualRequest(t.scope, input);
    expect(first?.created).toBe(true);
    expect(again).toEqual({ messageId: first!.messageId, created: false });
    const [m] = await unwrap(db).select().from(messages).where(eq(messages.id, first!.messageId));
    const [box] = await unwrap(db).select().from(mailboxes).where(eq(mailboxes.id, m!.mailboxId!));
    expect(box!.purpose).toBe('quotes');
    expect(m).toMatchObject({
      status: 'processed',
      classification: 'quote_request',
      organizationId: customerId,
    });
    expect(await messagesRepo.externalIdOf(t.scope, first!.messageId)).toBeNull();

    const id = await quote('Q-3301', { requestMessageId: first!.messageId, sourceChannel: 'manual' });
    const activity = await quotesRepo.quoteActivity(t.scope, id, first!.messageId);
    expect(activity.conversation.map((c) => c.bodyText)).toEqual(['Road freight from Jebel Ali to Dammam.']);
    expect(activity.decisions).toEqual([]);
  });
});
