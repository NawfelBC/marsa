import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  forTenant,
  inboxRepo,
  liveRepo,
  memoryRepo,
  organizationsRepo,
  quotesRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '@marsa/db/testing';
import { DEMO_LOCAL_CHARGES, Q1194_RATES } from '@marsa/fixtures';
import type { Notifier } from '@marsa/integrations';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { askCustomerAboutQuote, priceLane, priceQuoteRequest, type PricingDeps } from './price-quote';
import { redraftForRule } from './redraft';

// The Pricing Officer end to end (02 §3.6, 09 §1.5, 10-testing #24–26): Hassan Al Majid's request becomes
// Q-1194's draft with the mockup's numbers (AED 6,692 / 5,816 from the seeded rates, D1–D3) and a
// `send_quote` approval; a request without sizes asks the customer; hazardous cargo goes to a person; a
// lane without rates needs rates; an invoice email is not a request. Recorded Gemini answers; set
// MARSA_RECORD=1 (with GEMINI_API_KEY) to record new ones.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 300_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T05:42:01Z'); // 09:42:01 Dubai, Tuesday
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
let almajid: string;
let q1194: { quoteId: string; approvalId: string } | null = null;
const deps = (): PricingDeps => ({
  scope,
  ai: runtime,
  notifier,
  rules: DEFAULT_RULES,
  now,
  timeZone: 'Asia/Dubai',
});

/** A request as the Operations Coordinator leaves it: stored, classified, from the customer. */
async function request(subject: string, body: string, organizationId: string | null = almajid) {
  const stored = await inboxRepo.storeInbound(scope, {
    connectionId,
    mailboxId,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: null,
    threadExternalId: null,
    fromAddress: 'hassan@almajidtrading.ae',
    fromName: 'Hassan Al Majid',
    to: ['quotes@bahar.example'],
    cc: [],
    subject,
    bodyText: body,
    bodyHtmlSanitized: null,
    receivedAt: new Date('2026-10-27T05:41:20Z'),
    headers: {},
    rawStorageKey: null,
  });
  await rawDb(db)
    .update(schema.messages)
    .set({ status: 'processed', classification: 'quote_request', organizationId })
    .where(eq(schema.messages.id, stored.id));
  return stored.id;
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Bahar Freight Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'pricing_officer'));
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
  almajid = (
    await organizationsRepo.createOrganization(scope, { name: 'Al Majid Trading', kind: 'customer' })
  ).id;
  // "Air rates, October v3": the two Q-1194 rows exactly (D3), the AEDXB local charge, 14% with a 10% floor.
  const [sheet] = await rawDb(db)
    .insert(schema.rateSheets)
    .values({ tenantId: t.id, name: 'Air rates, October v3', mode: 'air', currency: 'AED', status: 'active' })
    .returning({ id: schema.rateSheets.id });
  const carriers = [
    {
      name: 'Lufthansa Cargo',
      id: (await organizationsRepo.createOrganization(scope, { name: 'Lufthansa Cargo', kind: 'carrier' }))
        .id,
    },
    {
      name: 'Qatar Airways Cargo',
      id: (
        await organizationsRepo.createOrganization(scope, { name: 'Qatar Airways Cargo', kind: 'carrier' })
      ).id,
    },
  ];
  await rawDb(db)
    .insert(schema.rates)
    .values(
      Q1194_RATES.map((r) => ({
        tenantId: t.id,
        rateSheetId: sheet!.id,
        mode: 'air' as const,
        originCode: r.originCode,
        destinationCode: r.destinationCode,
        viaCode: r.viaCode,
        carrierId: carriers.find(
          (c) => c.name === (r.carrier === 'lufthansa' ? 'Lufthansa Cargo' : 'Qatar Airways Cargo'),
        )!.id,
        service: r.service,
        routing: r.routing,
        transitDays: r.transitDays,
        unit: r.unit,
        breaks: r.breaks,
        minChargeMinor: r.minChargeMinor,
        currency: r.currency,
        surcharges: r.surcharges,
        validFrom: '2026-10-01',
        validTo: '2026-10-31',
      })),
    );
  await rawDb(db)
    .insert(schema.localCharges)
    .values(
      DEMO_LOCAL_CHARGES.filter((c) => c.locationCode === 'AEDXB').map((c) => ({ ...c, tenantId: t.id })),
    );
  await rawDb(db)
    .insert(schema.marginRules)
    .values([
      { tenantId: t.id, scope: 'default' as const, markupValue: 14, floorPercent: 10 },
      { tenantId: t.id, scope: 'customer' as const, customerId: almajid, markupValue: 14, floorPercent: 10 },
    ]);
});

describe('the Pricing Officer (02 §3.6)', () => {
  it('Q-1194: the mockup numbers from the seeded rates, four checks passed, a send_quote approval', async () => {
    const id = await request(
      'Air freight DXB to Frankfurt',
      'Hi, pls quote air freight DXB to Frankfurt, 3 pallets 120x80x100 cm, total 420 kg, spare parts, ready Thursday. Thanks',
    );
    const started = Date.now();
    const outcome = await priceQuoteRequest(deps(), { messageId: id });
    // The M9 gate: live with Gemini, the draft is ready in under 60 seconds (11-milestones M9).
    if (RECORD) {
      process.stdout.write(`Q-1194 drafted live in ${Math.round((Date.now() - started) / 100) / 10} s\n`);
      expect(Date.now() - started).toBeLessThan(60_000);
    }
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    const quote = await quotesRepo.getQuoteDetail(scope, outcome.quoteId);
    expect(quote).toMatchObject({
      status: 'pending_approval',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      direction: 'export',
      validUntil: '2026-10-31',
    });
    expect(Number(quote!.chargeableWeightKg)).toBe(480);
    expect(
      quote!.options.map((o) => [o.label, o.costMinor, o.totalMinor, o.marginMinor, o.recommended]),
    ).toEqual([
      ['Option A · direct, 1 day', 587_000, 669_200, 82_200, false],
      ['Option B · via Doha, 2 days', 510_200, 581_600, 71_400, true],
    ]);
    const checks = await quotesRepo.checksFor(scope, 'quote', outcome.quoteId);
    expect(checks.filter((c) => c.result === 'pass').map((c) => c.message)).toEqual([
      'Rates still valid on the ready date',
      'Not hazardous; no special handling',
      '3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable',
      'Margin above this customer’s 10% floor',
    ]);
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    expect(approval).toMatchObject({
      kind: 'send_quote',
      amountMinor: 581_600,
      currency: 'AED',
      status: 'pending',
    });
    const message = approval!.payload.message as {
      body: string;
      to: Array<{ email: string }>;
      fromMailboxId: string;
    };
    expect(message.body).toContain('5,816');
    expect(message.body).toContain('6,692');
    expect(message.to[0]!.email).toBe('hassan@almajidtrading.ae');
    expect(message.fromMailboxId).toBe(mailboxId);
    // The trace the Live page and the replay show (FEATURES-WOW §0): labels built by code, in order,
    // each with the evidence it used, ending waiting for this approval.
    const trace = await liveRepo.traceFor(scope, { approvalId: outcome.approvalId });
    expect(trace?.task).toMatchObject({
      roleKey: 'pricing_officer',
      status: 'waiting',
      summary: 'Quote ready · AED 5,816',
    });
    expect(trace?.task.title).toMatch(/^Q-\d+ · .* · Air DXB → FRA$/);
    expect(trace?.steps.map((s) => s.label)).toEqual([
      expect.stringMatching(/^Reading email from /),
      'Found: 3 pallets · 120×80×100 cm · 420 kg · ready Thu',
      'Chargeable weight 480 kg (3 × 120×80×100 cm ÷ 6,000)',
      expect.stringMatching(/ · DXB → FRA · 2 options$/),
      '4 checks passed · margin above floor',
    ]);
    const found = trace!.steps[1]!.refs;
    expect(found.some((r) => r.kind === 'quote' && r.text.includes('420'))).toBe(true);
    expect(trace!.steps[3]!.refs.filter((r) => r.kind === 'rate')).toHaveLength(2);
    // A retried job does not draft it twice.
    expect((await priceQuoteRequest(deps(), { messageId: id })).kind).toBe('exists');
    q1194 = { quoteId: outcome.quoteId, approvalId: outcome.approvalId };
  });

  it('"Put the cheapest option first for Al Majid" confirmed: Q-1194 is drafted again with Option B first', async () => {
    expect(q1194).not.toBeNull();
    const [rule] = await rawDb(db)
      .insert(schema.memoryItems)
      .values({
        tenantId: t.id,
        crewRoleKey: 'pricing_officer',
        promptKey: 'quote.draft_reply',
        kind: 'rule',
        title: 'Put the cheapest option first for Al Majid Trading',
        instruction: 'Put the cheapest option first for Al Majid Trading',
        scope: { organizationId: almajid },
        action: { optionOrder: 'cheapest_first' },
        active: true,
        confirmedAt: now,
      })
      .returning({ id: schema.memoryItems.id });
    const before = await approvalsRepo.getApproval(scope, q1194!.approvalId);
    // The rule is confirmed an hour after the first draft: the redraft runs then.
    const later = new Date(now.getTime() + 3_600_000);
    const out = await redraftForRule({ ...deps(), now: later }, { memoryId: rule!.id });
    expect(out.redrafted).toEqual([q1194!.approvalId]);
    const quote = await quotesRepo.getQuoteDetail(scope, q1194!.quoteId);
    // The options move, their letters and prices stay (D3): B (AED 5,816) first, then A (AED 6,692).
    expect(quote!.options.map((o) => [o.id, o.totalMinor, o.recommended])).toEqual([
      ['B', 581_600, true],
      ['A', 669_200, false],
    ]);
    const after = await approvalsRepo.getApproval(scope, q1194!.approvalId);
    const body = (after!.payload.message as { body: string }).body;
    expect(body).not.toBe((before!.payload.message as { body: string }).body);
    expect(body.indexOf('5,816')).toBeLessThan(body.indexOf('6,692'));
    expect(after).toMatchObject({ status: 'pending', amountMinor: 581_600 });
    expect(after!.evidence.redraftedForRule).toBe('Put the cheapest option first for Al Majid Trading');
    // The redrafted version is the one shown: it can be approved, not refused as "changed since drafted".
    const owner = await createTestUser(db, t.id, { role: 'owner', name: 'Omar Owner' });
    const approved = await approvalsRepo.approveApproval(scope, {
      id: q1194!.approvalId,
      user: { id: owner.id, name: owner.name, role: 'owner', approvalLimitMinor: null },
      rules: DEFAULT_RULES,
      now: new Date(later.getTime() + 60_000),
      timeZone: 'Asia/Dubai',
      checksConfirmed: true,
    });
    expect(approved).toMatchObject({ ok: true });
    // Already in order: nothing to draft again. A rule switched off is not applied.
    expect((await redraftForRule(deps(), { memoryId: rule!.id })).redrafted).toEqual([]);
    await memoryRepo.setRuleActive(scope, { id: rule!.id, active: false, now });
    expect((await redraftForRule(deps(), { memoryId: rule!.id })).redrafted).toEqual([]);
  });

  it('a draft a person edited is never drafted again', async () => {
    const [rule] = await rawDb(db)
      .insert(schema.memoryItems)
      .values({
        tenantId: t.id,
        crewRoleKey: 'pricing_officer',
        promptKey: 'quote.draft_reply',
        kind: 'rule',
        title: 'Show the fastest option first for Al Majid Trading',
        instruction: 'Show the fastest option first for Al Majid Trading',
        scope: { organizationId: almajid },
        action: { optionOrder: 'fastest_first' },
        active: true,
        confirmedAt: now,
      })
      .returning({ id: schema.memoryItems.id });
    const approval = await approvalsRepo.getApproval(scope, q1194!.approvalId);
    await rawDb(db)
      .update(schema.approvals)
      .set({
        payload: {
          ...approval!.payload,
          message: { ...(approval!.payload.message as object), body: 'Edited by Faisal' },
        },
      })
      .where(eq(schema.approvals.id, q1194!.approvalId));
    expect((await redraftForRule(deps(), { memoryId: rule!.id })).redrafted).toEqual([]);
    const after = await approvalsRepo.getApproval(scope, q1194!.approvalId);
    expect((after!.payload.message as { body: string }).body).toBe('Edited by Faisal');
    await memoryRepo.setRuleActive(scope, { id: rule!.id, active: false, now });
  });

  it('"Ask customer" on the waiting Q-1194: a separate question to Hassan, the quote keeps waiting (02 §2.5.2)', async () => {
    const quoteId = (await approvalsRepo.getApproval(scope, q1194!.approvalId))!.payload.quoteId as string;
    const asked = await askCustomerAboutQuote(deps(), { quoteId, question: 'Can the pallets be stacked?' });
    expect(asked).not.toBeNull();
    const question = await approvalsRepo.getApproval(scope, asked!.approvalId);
    expect(question).toMatchObject({
      kind: 'send_email',
      status: 'pending',
      title: expect.stringContaining('about'),
    });
    const message = question!.payload.message as { to: Array<{ email: string }>; body: string };
    expect(message.to[0]!.email).toContain('almajid');
    expect(message.body.toLowerCase()).toContain('stack');
    expect((await quotesRepo.getQuoteDetail(scope, quoteId))!.status).toBe('pending_approval');
    // The same question twice is one draft.
    expect(
      (await askCustomerAboutQuote(deps(), { quoteId, question: 'Can the pallets be stacked?' }))!.approvalId,
    ).toBe(asked!.approvalId);
  });

  it('"Quote Oasis in USD": options priced in USD, the approval checked against AED limits', async () => {
    const oasis = (
      await organizationsRepo.createOrganization(scope, { name: 'Oasis Trading', kind: 'customer' })
    ).id;
    await rawDb(db)
      .insert(schema.memoryItems)
      .values({
        tenantId: t.id,
        crewRoleKey: 'pricing_officer',
        promptKey: 'quote.draft_reply',
        kind: 'rule',
        title: 'Quote Oasis Trading in USD',
        instruction: 'Quote Oasis Trading in USD',
        scope: { organizationId: oasis },
        action: { quoteCurrency: 'USD' },
        active: true,
        confirmedAt: now,
      });
    const id = await request(
      'Air freight DXB to Frankfurt',
      'Hi, pls quote air freight DXB to Frankfurt, 3 pallets 120x80x100 cm, total 420 kg, spare parts, ready Thursday. Thanks',
      oasis,
    );
    const outcome = await priceQuoteRequest(deps(), { messageId: id });
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    const quote = await quotesRepo.getQuoteDetail(scope, outcome.quoteId);
    expect(quote!.currency).toBe('USD');
    expect(quote!.options.every((o) => o.currency === 'USD')).toBe(true);
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    // Limits are in AED: the recommended USD total, at the tenant's rate.
    const recommended = quote!.options.find((o) => o.recommended)!;
    expect(approval!.currency).toBe('AED');
    expect(approval!.amountMinor).toBe(Math.round(((recommended.totalMinor as number) / 100) * 3.6725 * 100));
  });

  it('missing sizes: the customer is asked, no price is invented', async () => {
    const id = await request(
      'Garments to Mumbai',
      'Can you quote air freight Dubai to Mumbai for 350 kg of garments?',
    );
    const outcome = await priceQuoteRequest(deps(), { messageId: id });
    expect(outcome.kind).toBe('asked_customer');
    if (outcome.kind !== 'asked_customer') return;
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    expect(approval?.kind).toBe('send_email');
    expect((await quotesRepo.getQuoteDetail(scope, outcome.quoteId))?.options).toEqual([]);
  });

  it('a door-to-door request priced from the airport-to-airport sheet says what is left out (B231)', async () => {
    const req = {
      mode: 'air' as const,
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      direction: 'export' as const,
      incoterm: null,
      pieces: [{ l: 120, w: 80, h: 100, qty: 3, unit: 'cm' as const }],
      pieceCount: 3,
      grossKg: 420,
      volumeCbm: null,
      containers: [],
      readyDate: '2026-10-29',
    };
    const lane = (serviceScope: string | null) =>
      priceLane(deps(), {
        req,
        customer: null,
        currency: 'AED',
        tenantCurrency: 'AED',
        today: '2026-10-27',
        serviceScope,
      });
    const door = await lane('door_to_door');
    expect(door.kind).toBe('priced');
    if (door.kind !== 'priced') return;
    // The price is the same: the words say what it does not cover. The AEDXB charge is origin handling,
    // not a pickup or a declaration, so both sides are named.
    expect(door.options.map((o) => o.totalMinor)).toEqual([669_200, 581_600]);
    expect(door.doorNotes).toEqual([
      'Pickup and export clearance at origin are not included: this price starts at the origin airport.',
      'Customs clearance and delivery at destination are not included: this price ends at the destination airport.',
    ]);
    // Q-1194's own request (no door asked) says nothing new: its recorded draft is unchanged.
    const plain = await lane('port_to_port');
    expect(plain.kind === 'priced' && plain.doorNotes).toEqual([]);
  });

  it('hazardous cargo goes to a person', async () => {
    const id = await request(
      'Air quote Nairobi',
      'Please quote air DXB to Nairobi: lithium ion batteries UN3480, 2 pallets 100x100x120 cm, 380 kg.',
    );
    const outcome = await priceQuoteRequest(deps(), { messageId: id });
    expect(outcome).toMatchObject({ kind: 'handed_to_person', reason: 'Hazardous cargo' });
    expect(notified.some((n) => n.includes('needs a person: Hazardous cargo'))).toBe(true);
  });

  it('a destination on the "priced by a person" list goes to a person (02 §3.6 step 4)', async () => {
    const id = await request(
      'Air Tbilisi',
      'Air DXB to Tbilisi, 4 cartons 55x45x40, 60 kg, ready on Friday.',
    );
    const rules = { ...DEFAULT_RULES, pricing: { ...DEFAULT_RULES.pricing, manualDestinations: ['GETBS'] } };
    const outcome = await priceQuoteRequest({ ...deps(), rules }, { messageId: id });
    expect(outcome).toMatchObject({ kind: 'handed_to_person', reason: 'Destination priced by a person' });
  });

  it('no rate for the lane: a person prices it unless the Procurement Officer asks partners', async () => {
    const id = await request(
      'Air Tbilisi',
      'Air DXB to Tbilisi, 4 cartons 55x45x40, 60 kg, ready on Friday.',
    );
    // Procurement not hired here: the quote goes to a person ("no rate").
    const off = await priceQuoteRequest(deps(), { messageId: id });
    expect(off).toMatchObject({ kind: 'handed_to_person', reason: 'No rate for this lane' });

    const again = await request(
      'Air Tbilisi',
      'Air DXB to Tbilisi, 4 cartons 55x45x40, 60 kg, ready on Friday.',
    );
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' })
      .onConflictDoUpdate({
        target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
        set: { mode: 'normal' },
      });
    const queued: Array<[string, Record<string, unknown>]> = [];
    const outcome = await priceQuoteRequest(
      { ...deps(), send: async (job, payload) => void queued.push([job, payload]) },
      { messageId: again },
    );
    expect(outcome.kind).toBe('needs_rates');
    expect((await quotesRepo.getQuoteDetail(scope, outcome.quoteId!))?.status).toBe('needs_rates');
    expect(queued).toEqual([['rates.request', { quoteId: outcome.quoteId, why: expect.any(String) }]]);
  });

  it('a lane rate that ends before the ready date: the note says it was not used, and why (02 §3.6 edge case 5)', async () => {
    // Tbilisi gets one rate that ends Thu 29 Oct; this cargo is ready on Friday. Procurement is hired (above).
    const [sheet] = await rawDb(db)
      .select({ id: schema.rateSheets.id, carrierId: schema.rates.carrierId })
      .from(schema.rateSheets)
      .innerJoin(schema.rates, eq(schema.rates.rateSheetId, schema.rateSheets.id))
      .where(eq(schema.rateSheets.tenantId, t.id))
      .limit(1);
    const r = Q1194_RATES[0]!;
    await rawDb(db).insert(schema.rates).values({
      tenantId: t.id,
      rateSheetId: sheet!.id,
      mode: 'air',
      originCode: r.originCode,
      destinationCode: 'GETBS',
      viaCode: null,
      carrierId: sheet!.carrierId,
      service: r.service,
      routing: r.routing,
      transitDays: r.transitDays,
      unit: r.unit,
      breaks: r.breaks,
      minChargeMinor: r.minChargeMinor,
      currency: r.currency,
      surcharges: r.surcharges,
      validFrom: '2026-10-01',
      validTo: '2026-10-29',
    });
    const id = await request(
      'Air Tbilisi',
      'Air DXB to Tbilisi, 4 cartons 55x45x40, 60 kg, ready on Friday.',
    );
    const outcome = await priceQuoteRequest({ ...deps(), send: async () => {} }, { messageId: id });
    const why = "this lane's rate expires Thu 29 Oct, before the cargo is ready on Fri 30 Oct";
    expect(outcome).toMatchObject({ kind: 'needs_rates', note: `No rate for the ready date: ${why}` });
    const [feed] = await rawDb(db)
      .select({ summary: schema.auditLog.summary })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.subjectId, outcome.quoteId!));
    expect(feed?.summary).toMatch(
      new RegExp(`^Pricing Officer found no rate it could use for Q-\\d+: ${why}$`),
    );
  });

  it('an invoice is not a quote request', async () => {
    const id = await request(
      'Invoice October',
      'Please find attached our invoice for October. Kindly arrange payment within 30 days.',
      null,
    );
    expect((await priceQuoteRequest(deps(), { messageId: id })).kind).toBe('not_a_request');
  });

  it('the same lane asked again within 7 days: the reply names the earlier quote, still valid (edge case 9)', async () => {
    expect(q1194).not.toBeNull();
    const first = await quotesRepo.getQuoteDetail(scope, q1194!.quoteId);
    // An earlier quote for the lane, sent two days ago at today's prices.
    await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-0999',
        customerId: almajid,
        mode: 'air',
        originCode: 'AEDXB',
        destinationCode: 'DEFRA',
        options: first!.options,
        status: 'sent',
        sentAt: new Date(now.getTime() - 2 * 86_400_000),
        validUntil: '2026-10-31',
        sourceChannel: 'email',
      });
    const id = await request(
      'Air freight DXB to Frankfurt',
      'Hi, pls quote air freight DXB to Frankfurt, 3 pallets 120x80x100 cm, total 420 kg, spare parts, ready Thursday. Thanks',
    );
    const outcome = await priceQuoteRequest(deps(), { messageId: id });
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    expect(approval!.evidence.repeatOf).toMatchObject({ number: 'Q-0999', samePrice: true });
    expect((approval!.payload.message as { body: string }).body).toContain(
      'This is the same as our quote Q-0999 of 25 Oct, still valid until 31 Oct.',
    );
  });

  it('two routes in one email: the first is priced, the other becomes its own quote for a person (edge case 7)', async () => {
    const id = await request(
      'Air freight DXB to Frankfurt and DXB to Riyadh',
      'Hi, pls quote air freight DXB to Frankfurt and DXB to Riyadh, 3 pallets 120x80x100 cm, total 420 kg each, spare parts, ready Thursday. Thanks',
    );
    const outcome = await priceQuoteRequest(deps(), { messageId: id });
    const quotes = await quotesRepo.quotesForMessage(scope, id);
    expect(quotes).toHaveLength(2);
    const other = await quotesRepo.getQuoteDetail(scope, quotes[1]!.id);
    expect(other).toMatchObject({
      status: 'draft',
      originCode: 'AEDXB',
      destinationCode: 'SARUH',
      handedToPersonReason: 'Another route in the same request: DXB → RUH',
    });
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind === 'drafted') {
      const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
      expect(approval!.evidence.otherRoutes).toEqual([`DXB → RUH (${quotes[1]!.number})`]);
      // The customer is told in the reply itself (pilot readiness: the add-in and WhatsApp show only it).
      expect((approval!.payload.message as { body: string }).body).toContain(
        'Your request also asks about DXB → RUH: we will send that price separately.',
      );
    }
    // A retried job makes no more quotes.
    await priceQuoteRequest(deps(), { messageId: id });
    expect(await quotesRepo.quotesForMessage(scope, id)).toHaveLength(2);
  });

  it('the other route still gets its quote when the first one goes to a person (review #5)', async () => {
    const id = await request(
      'Air freight DXB to Frankfurt and DXB to Riyadh',
      'Hi, pls quote air freight DXB to Frankfurt and DXB to Riyadh, 3 pallets 120x80x100 cm, total 420 kg each, spare parts, ready Thursday. Thanks',
    );
    const rules = { ...DEFAULT_RULES, pricing: { ...DEFAULT_RULES.pricing, manualDestinations: ['DEFRA'] } };
    const outcome = await priceQuoteRequest({ ...deps(), rules }, { messageId: id });
    expect(outcome).toMatchObject({ kind: 'handed_to_person', reason: 'Destination priced by a person' });
    const quotes = await quotesRepo.quotesForMessage(scope, id);
    expect(quotes).toHaveLength(2);
    expect(await quotesRepo.getQuoteDetail(scope, quotes[1]!.id)).toMatchObject({ destinationCode: 'SARUH' });
  });
});
