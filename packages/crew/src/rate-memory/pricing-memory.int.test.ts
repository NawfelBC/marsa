import { LlmError, promptRegistry, SpendCache, type AiRuntime, type LlmProvider } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  forTenant,
  inboxRepo,
  organizationsRepo,
  pricingRepo,
  rateMemoryRepo,
  readOnlyTransaction,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { priceQuoteRequest, type PricingDeps } from '../pricing-officer/price-quote';

// The Pricing Officer with rate memory (02 §3.6b): a lane with no rate sheet is priced from a partner's
// remembered price (code computes everything), the approval says so and refuses to go without "I confirm
// this rate", confirming writes a rate on "Rate memory (confirmed)", "Wrong rate" dismisses it, a lane
// with a sheet rate only shows memory as context, and the dry run writes nothing at all.

const db = testDb();
afterAll(() => db.close());
const TZ = 'Asia/Dubai';
const now = new Date('2026-10-27T06:00:00Z'); // Tuesday 10:00 in Dubai
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };

const BODY = 'Dear team, please quote 1 x 40HC Shanghai to Jebel Ali, ready 29 October 2026. Regards, Hassan';

function extraction(text: string, over: { origin?: string; destination?: string } = {}) {
  const F = (value: unknown) => ({ value, confidence: 0.97, source: { quote: text, page: null } });
  const N = { value: null, confidence: 0, source: { quote: null, page: null } };
  return {
    isQuoteRequest: true,
    mode: F('sea_fcl'),
    origin: F(over.origin ?? 'Shanghai'),
    destination: F(over.destination ?? 'Jebel Ali'),
    serviceScope: F('port_to_port'),
    incoterm: N,
    pieces: N,
    packageType: N,
    dimensions: [],
    grossWeight: N,
    grossWeightUnit: N,
    grossWeightIsPerPiece: false,
    volumeCbm: N,
    containers: [{ type: F('40HC'), count: F(1) }],
    commodity: N,
    isHazardous: F('no'),
    unNumber: N,
    temperatureControlled: F('no'),
    readyDate: F('2026-10-29'),
    missingInfo: [],
    language: 'en',
    notes: null,
  };
}

const provider = {
  id: 'scripted',
  supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
  generateStructured: async (req: { meta?: { promptKey: string; input: Record<string, unknown> } }) => {
    const key = req.meta!.promptKey;
    // The reply falls back to code's own wording: the test is about the price, not the prose.
    if (key !== 'quote.extract_request') throw new LlmError('safety_block', 'scripted', false);
    const data = extraction(String(req.meta!.input.bodyText));
    return {
      data,
      rawText: JSON.stringify(data),
      usage: { inputTokens: 10, outputTokens: 5 },
      model: 'fake:scripted',
      finishReason: 'STOP',
      latencyMs: 1,
    };
  },
  generateText: async () => {
    throw new Error('unused');
  },
  embed: async () => {
    throw new Error('unused');
  },
} as unknown as LlmProvider;
const ai: AiRuntime = {
  db,
  providers: { resolve: (tier) => ({ provider, model: 'fake:scripted', tier }) },
  registry: promptRegistry(),
  pricing: {},
  now: () => now,
  sleep: async () => undefined,
  spendCache: new SpendCache(0),
};

let t: TestTenant;
let scope: TenantDb;
let connectionId: string;
let customerId: string;
let partnerId: string;
const rules = {
  ...DEFAULT_RULES,
  invoices: { ...DEFAULT_RULES.invoices, fx: { base: 'AED', rates: { USD: 3.6725 }, updatedAt: null } },
};
const deps = (): PricingDeps => ({ scope, ai, notifier, rules, now, timeZone: TZ });

async function message(input: {
  source?: 'live' | 'upload';
  at?: Date;
  subject?: string;
  body?: string;
  from?: string;
}) {
  const stored = await inboxRepo.storeInbound(scope, {
    connectionId,
    mailboxId: null,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: `<${newTraceId()}@test>`,
    threadExternalId: null,
    fromAddress: input.from ?? 'hassan@alnoor.example',
    fromName: 'Hassan',
    to: ['quotes@kanzara.example'],
    cc: [],
    subject: input.subject ?? 'Rate request 1x40HC Shanghai - Jebel Ali',
    bodyText: input.body ?? BODY,
    bodyHtmlSanitized: null,
    receivedAt: input.at ?? now,
    headers: {},
    rawStorageKey: null,
    source: input.source ?? 'live',
  });
  await rawDb(db)
    .update(schema.messages)
    .set({
      status: 'processed',
      classification: input.from ? 'rate_reply' : 'quote_request',
      organizationId: input.from ? partnerId : customerId,
    })
    .where(eq(schema.messages.id, stored.id));
  return stored.id;
}

/** Sino Bridge's USD 2,840 per 40HC, emailed 12 days ago, valid to 31 Oct. */
async function remember(over: Partial<rateMemoryRepo.NewObservation> = {}) {
  const source = await message({
    source: 'upload',
    at: new Date('2026-10-15T04:00:00Z'),
    from: 'rates@sino.example',
    subject: 'RE: rates Shanghai - Jebel Ali',
    body: 'USD 2,840 per 40HC valid to 31 Oct',
  });
  await rateMemoryRepo.insertObservations(scope, [
    {
      kind: 'bought',
      mode: 'sea_fcl',
      originCode: 'CNSHA',
      originText: 'Shanghai',
      destinationCode: 'AEJEA',
      destinationText: 'Jebel Ali',
      viaCode: null,
      unit: 'per_40hc',
      priceMinor: 284_000,
      currency: 'USD',
      surcharges: [],
      minChargeMinor: null,
      transitDays: 18,
      validFrom: null,
      validTo: '2026-10-31',
      equipment: '40HC',
      organizationId: partnerId,
      carrierId: null,
      observedAt: new Date('2026-10-15T04:00:00Z'),
      sourceMessageId: source,
      sourceFileId: null,
      sourceKind: 'partner_reply',
      evidence: { fields: { price: { quote: 'USD 2,840 per 40HC', confidence: 0.95 } } },
      confidence: 0.92,
      dedupeKey: newTraceId(),
      ...over,
    },
  ]);
  const { rows } = await rateMemoryRepo.listObservations(scope, { timeZone: TZ, status: 'observed' });
  return rows[0]!.id;
}

const owner = () => ({
  id: t.owner.id,
  name: 'Test Owner',
  role: 'owner' as const,
  approvalLimitMinor: null,
});

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Kanzara Cargo' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'pricing_officer'));
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
  customerId = (
    await organizationsRepo.createOrganization(scope, { name: 'Al Noor Trading', kind: 'customer' })
  ).id;
  partnerId = (
    await organizationsRepo.createOrganization(scope, {
      name: 'Sino Bridge',
      kind: 'partner_agent',
      emails: ['rates@sino.example'],
    })
  ).id;
  // The procurement officer is on: without memory the lane would go to partners.
  await rawDb(db)
    .insert(schema.tenantCrew)
    .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' } as never)
    .onConflictDoNothing();
});

describe('a lane with no rate sheet and a remembered partner price', () => {
  let observationId: string;
  let approvalId: string;

  it('drafts from memory instead of asking partners, priced in code', async () => {
    observationId = await remember();
    const sent: string[] = [];
    const out = await priceQuoteRequest(
      { ...deps(), send: async (job) => void sent.push(job) },
      { messageId: await message({}) },
    );
    expect(out.kind).toBe('drafted');
    expect(sent).toEqual([]);
    approvalId = out.kind === 'drafted' ? out.approvalId : '';
    const a = await approvalsRepo.getApproval(scope, approvalId);
    expect(a!.payload.rateMemory).toEqual({ observationId });
    expect(a!.evidence.rateMemory).toMatchObject({
      observationId,
      banner:
        'Price from rate memory: Sino Bridge, 15 Oct, valid to 31 Oct. Confirm it is still valid before sending',
      price: 'USD 2,840/40HC',
    });
    const [q] = await rawDb(db)
      .select()
      .from(schema.quotes)
      .where(eq(schema.quotes.id, String(a!.payload.quoteId)));
    const options = q!.options as Array<{
      source?: string;
      observationId?: string;
      costMinor: number;
      totalMinor: number;
    }>;
    expect(options.every((o) => o.source === 'rate_memory' && o.observationId === observationId)).toBe(true);
    // USD 2,840 × 3.6725 = AED 10,429.90 cost; 14% default markup, rounded: code's numbers, not the AI's.
    expect(options[0]!.costMinor).toBe(1_042_990);
    expect(options[0]!.totalMinor).toBe(1_189_000);
  });

  it('refuses approval without "I confirm this rate"', async () => {
    const refused = await approvalsRepo.approveApproval(scope, {
      id: approvalId,
      user: owner(),
      rules,
      now,
      timeZone: TZ,
      checksConfirmed: true,
    });
    expect(refused).toMatchObject({ ok: false, code: 'confirm_rate' });
    const o = await rateMemoryRepo.getObservation(scope, observationId, TZ);
    expect(o!.status).toBe('observed');
  });

  it('approving with the confirmation writes a rate on "Rate memory (confirmed)"', async () => {
    const ok = await approvalsRepo.approveApproval(scope, {
      id: approvalId,
      user: owner(),
      rules,
      now,
      timeZone: TZ,
      checksConfirmed: true,
      rateConfirmed: true,
    });
    expect(ok.ok).toBe(true);
    const o = await rateMemoryRepo.getObservation(scope, observationId, TZ);
    expect(o).toMatchObject({ status: 'confirmed' });
    const rates = await pricingRepo.ratesForLane(scope, {
      mode: 'sea_fcl',
      origins: ['CNSHA'],
      destinations: ['AEJEA'],
    });
    expect(rates).toHaveLength(1);
    expect(rates[0]).toMatchObject({
      sheetName: 'Rate memory (confirmed)',
      currency: 'USD',
      validFrom: '2026-10-15',
      validTo: '2026-10-31',
      breaks: [{ minQty: 0, priceMinor: 284_000 }],
    });
  });

  it('the confirmed rate now prices the lane, and memory is only context', async () => {
    const out = await priceQuoteRequest(deps(), { messageId: await message({}) });
    expect(out.kind).toBe('drafted');
    const a = await approvalsRepo.getApproval(scope, out.kind === 'drafted' ? out.approvalId : '');
    expect(a!.payload.rateMemory).toBeUndefined();
    expect(a!.evidence.rateMemory).toBeUndefined();
    expect(a!.evidence.memoryContext).toEqual([
      'Last partner rate on this lane: Sino Bridge USD 2,840/40HC, emailed 15 Oct, valid to 31 Oct',
    ]);
  });
});

describe('"Wrong rate"', () => {
  it('dismisses the remembered price, which is never used again', async () => {
    const t2 = await createTestTenant(db, { name: 'Second Forwarder' });
    const s2 = forTenant(db, systemContext(t2.id, newTraceId(), 'pricing_officer'));
    const keep = { scope, connectionId, customerId, partnerId };
    scope = s2;
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t2.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: schema.connections.id });
    connectionId = conn!.id;
    customerId = (
      await organizationsRepo.createOrganization(s2, { name: 'Al Noor Trading', kind: 'customer' })
    ).id;
    partnerId = (
      await organizationsRepo.createOrganization(s2, { name: 'Sino Bridge', kind: 'partner_agent' })
    ).id;
    const id = await remember();
    const out = await priceQuoteRequest(deps(), { messageId: await message({}) });
    const approvalId = out.kind === 'drafted' ? out.approvalId : '';
    const rejected = await approvalsRepo.rejectApproval(s2, {
      id: approvalId,
      user: { id: t2.owner.id, name: 'Test Owner', role: 'owner', approvalLimitMinor: null },
      reason: 'wrong_rate',
      note: '',
      rules,
      now,
      timeZone: TZ,
    });
    expect(rejected.ok).toBe(true);
    expect((await rateMemoryRepo.getObservation(s2, id, TZ))!.status).toBe('dismissed');
    // The next request on the lane has nothing to price from: it goes to a person (no procurement here).
    const next = await priceQuoteRequest(deps(), { messageId: await message({}) });
    expect(next.kind).toBe('handed_to_person');
    ({ scope, connectionId, customerId, partnerId } = keep);
  });
});

describe('the remembered price changes while the draft waits', () => {
  it('re-reading keeps a price a draft was made from; dismissing it stops the approval', async () => {
    const t4 = await createTestTenant(db, { name: 'Fourth Forwarder' });
    const keep = { scope, connectionId, customerId, partnerId };
    scope = forTenant(db, systemContext(t4.id, newTraceId(), 'pricing_officer'));
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t4.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: schema.connections.id });
    connectionId = conn!.id;
    customerId = (
      await organizationsRepo.createOrganization(scope, { name: 'Al Noor Trading', kind: 'customer' })
    ).id;
    partnerId = (
      await organizationsRepo.createOrganization(scope, { name: 'Sino Bridge', kind: 'partner_agent' })
    ).id;
    const id = await remember();
    const out = await priceQuoteRequest(deps(), { messageId: await message({}) });
    const approvalId = out.kind === 'drafted' ? out.approvalId : '';
    const source = (await rateMemoryRepo.getObservation(scope, id, TZ))!.sourceMessageId;
    // "Re-run extraction" clears what it will read again, except the price the pending draft uses.
    await rateMemoryRepo.clearObservedFor(scope, source);
    expect(await rateMemoryRepo.getObservation(scope, id, TZ)).not.toBeNull();
    expect(await rateMemoryRepo.dismissObservation(scope, id)).toBe(true);
    const refused = await approvalsRepo.approveApproval(scope, {
      id: approvalId,
      user: { id: t4.owner.id, name: 'Test Owner', role: 'owner', approvalLimitMinor: null },
      rules,
      now,
      timeZone: TZ,
      checksConfirmed: true,
      rateConfirmed: true,
    });
    expect(refused).toMatchObject({ ok: false, code: 'changed' });
    ({ scope, connectionId, customerId, partnerId } = keep);
  });
});

describe('dry run', () => {
  const tally = async (tenantId: string) => {
    const n = async (table: string) =>
      Number(
        (
          await rawDb(db).execute<{ n: number }>(
            sql`select count(*)::int as n from ${sql.raw(table)} where tenant_id = ${tenantId}`,
          )
        ).rows[0]!.n,
      );
    return Promise.all(
      [
        'quotes',
        'approvals',
        'crew_tasks',
        'notifications',
        'memory_items',
        'audit_log',
        'rate_observations',
        'rates',
      ].map(n),
    );
  };

  it('prices a past request as of its day and writes nothing', async () => {
    const t3 = await createTestTenant(db, { name: 'Shadow Forwarder' });
    const keep = { scope, connectionId, customerId, partnerId };
    scope = forTenant(db, systemContext(t3.id, newTraceId(), 'pricing_officer'));
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t3.id, kind: 'mail_import', status: 'connected', displayName: 'Imported' })
      .returning({ id: schema.connections.id });
    connectionId = conn!.id;
    customerId = (
      await organizationsRepo.createOrganization(scope, { name: 'Al Noor Trading', kind: 'customer' })
    ).id;
    partnerId = (
      await organizationsRepo.createOrganization(scope, { name: 'Sino Bridge', kind: 'partner_agent' })
    ).id;
    const observationId = await remember();
    // A request before the partner's price arrived cannot use it; one after can.
    const early = await message({ source: 'upload', at: new Date('2026-10-14T06:00:00Z') });
    const later = await message({ source: 'upload', at: new Date('2026-10-20T06:00:00Z') });
    const before = await tally(t3.id);
    const a = await priceQuoteRequest(deps(), { messageId: early, dryRun: true });
    const b = await priceQuoteRequest(deps(), { messageId: later, dryRun: true });
    expect(a).toMatchObject({ kind: 'dry_run', result: { kind: 'no_rate' } });
    expect(b).toMatchObject({
      kind: 'dry_run',
      quoteId: null,
      result: {
        kind: 'priced',
        source: 'rate_memory',
        observationId,
        lane: { originCode: 'CNSHA', destinationCode: 'AEJEA' },
      },
    });
    expect(b.kind === 'dry_run' && b.result.kind === 'priced' && b.result.recommended.totalMinor).toBe(
      1_189_000,
    );
    expect(await tally(t3.id)).toEqual(before);
    // The pipeline itself refuses a past email outside the dry run.
    expect(await priceQuoteRequest(deps(), { messageId: later })).toEqual({
      kind: 'not_a_request',
      quoteId: null,
    });
    expect(await tally(t3.id)).toEqual(before);
    ({ scope, connectionId, customerId, partnerId } = keep);
  });

  it('the dry run cannot write even if code tries', async () => {
    const error = await readOnlyTransaction(scope, async (tx) => {
      await organizationsRepo.createOrganization(tx, { name: 'Should not exist', kind: 'customer' });
    }).catch((e: unknown) => e);
    expect(String((error as { cause?: unknown }).cause)).toMatch(/read-only transaction/);
    const [row] = await rawDb(db)
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.organizations)
      .where(eq(schema.organizations.name, 'Should not exist'));
    expect(row!.n).toBe(0);
  });
});
