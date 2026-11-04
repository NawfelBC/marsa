import { createHash } from 'node:crypto';
import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES, type Rules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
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
import { DG_EXPORT_RFQ, renderDemoText, SUPPLIER_REPLY_SCRIPTS } from '@marsa/fixtures';
import type { Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderAttachment, type AttachmentSpec } from '../demo/supplier-replies';
import { priceQuoteRequest } from '../pricing-officer/price-quote';
import { parseRateReply } from './parse-reply';
import { useOffer } from './choose';
import { replanRates, requestRates, type ProcurementDeps } from './request-rates';

// Rate procurement leg by leg (M15, B251–B262), end to end on a company of its own with recorded Gemini
// answers: a DG export DAP to a door in Rotterdam becomes three legs (our own export customs, sea freight
// from lines and NVOCCs, delivery from agents there); replies come by email, PDF, Excel and WhatsApp; the
// quote is priced leg by leg and never names an NVOCC or agent to the customer; a late cheaper reply shows
// "Better rate arrived". Set MARSA_RECORD=1 (with GEMINI_API_KEY) to record new answers.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 600_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
let now = new Date('2026-10-27T04:55:00Z'); // 08:55 Dubai, Tuesday
const today = () => localDateString(now, 'Asia/Dubai');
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
const storage = new FakeStorage();
const rules: Rules = {
  ...DEFAULT_RULES,
  procurement: {
    ...DEFAULT_RULES.procurement,
    partnersPerRequest: 6,
    minResponsesToProceed: 3,
    ownTariff: [
      {
        leg: 'origin',
        modes: ['sea_fcl'],
        label: 'Export customs and trucking to Jebel Ali',
        amountMinor: 65_000,
        currency: 'AED',
        basis: 'per_container',
        vatCategory: 'zero',
      },
    ],
  },
};

let t: TestTenant;
let scope: TenantDb;
let connectionId: string;
let mailboxId: string;
let customer: string;
const org: Record<string, { id: string; email: string }> = {};
const deps = (): ProcurementDeps => ({
  scope,
  ai: runtime,
  notifier,
  rules,
  now,
  timeZone: 'Asia/Dubai',
  storage,
});
const pricing = () => ({
  ...deps(),
  scope: forTenant(db, systemContext(t.id, newTraceId(), 'pricing_officer')),
  send: async () => {},
});

async function inbound(input: {
  from: string;
  name: string;
  subject: string;
  body: string;
  organizationId: string | null;
  classification: 'quote_request' | 'rate_reply' | 'customer_query';
  threadId?: string;
  attachment?: AttachmentSpec;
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
    to: ['quotes@arwa.example'],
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
    .set({
      status: 'processed',
      classification: input.classification,
      organizationId: input.organizationId,
      ...(input.threadId ? { threadId: input.threadId } : {}),
    })
    .where(eq(schema.messages.id, stored.id));
  if (input.attachment) {
    const file = await renderAttachment(input.attachment);
    const key = `tests/${newTraceId()}/${input.attachment.filename.replace(/[^A-Za-z0-9.]+/g, '-')}`;
    await storage.put(key, file.bytes, file.contentType);
    await inboxRepo.attachFile(scope, {
      messageId: stored.id,
      storageKey: key,
      filename: input.attachment.filename,
      mimeType: file.contentType,
      sizeBytes: file.bytes.byteLength,
      sha256: createHash('sha256').update(file.bytes).digest('hex'),
      source: 'email_attachment',
    });
  }
  return stored.id;
}

/** A supplier's scripted demo reply (scenario 11), as their email to our `[RR-n]` request. */
async function reply(supplierKey: string, name: string, ref: string) {
  const script = SUPPLIER_REPLY_SCRIPTS.find(
    (s) => s.supplier === supplierKey && s.scenario === 'dg_sea_export',
  )!;
  const render = (x: string) => renderDemoText(x, today());
  const id = await inbound({
    from: org[name]!.email,
    name,
    subject: `RE: [${ref}] Rate request: Jebel Ali to Rotterdam`,
    body: render(script.body),
    organizationId: org[name]!.id,
    classification: 'rate_reply',
    ...(script.attachment
      ? {
          attachment: {
            ...script.attachment,
            ...(script.attachment.lines ? { lines: script.attachment.lines.map(render) } : {}),
            ...(script.attachment.preamble ? { preamble: script.attachment.preamble.map(render) } : {}),
          },
        }
      : {}),
  });
  return parseRateReply(deps(), { messageId: id });
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Arwa Logistics' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'procurement_officer'));
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
  const [box] = await rawDb(db)
    .insert(schema.mailboxes)
    .values({ tenantId: t.id, connectionId, address: 'quotes@arwa.example', purpose: 'quotes' })
    .returning({ id: schema.mailboxes.id });
  mailboxId = box!.id;
  customer = (
    await organizationsRepo.createOrganization(scope, {
      name: 'Arabian Building Supplies',
      kind: 'customer',
      emails: ['logistics@arabianbuildingsuppl.example'],
    })
  ).id;
  const suppliers: Array<[string, string, string, string[]]> = [
    ['Meridian Container Line', 'rates@meridiancl.example', 'AE', ['carrier']],
    ['Saltmarsh Shipping', 'rates@saltmarshshipping.example', 'AE', ['carrier']],
    ['Blue Harbour Lines', 'rates@blueharbourlines.example', 'AE', ['nvocc']],
    ['Coral Bay Logistics', 'rates@coralbaylogistics.example', 'AE', ['nvocc']],
    ['Maas Cargo Partners', 'rates@maascargopartners.example', 'NL', ['europe']],
    ['Hanse Forwarding GmbH', 'rates@hanseforwardinggmbh.example', 'DE', ['europe']],
  ];
  for (const [name, email, country, tags] of suppliers) {
    const o = await organizationsRepo.createOrganization(scope, {
      name,
      kind: 'partner_agent',
      country,
      emails: [email],
      tags,
    });
    org[name] = { id: o.id, email };
  }
  await rawDb(db)
    .insert(schema.marginRules)
    .values({ tenantId: t.id, scope: 'default', markupValue: 14, floorPercent: 10 });
  await rawDb(db)
    .insert(schema.tenantCrew)
    .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' })
    .onConflictDoNothing();
});

describe('rate procurement leg by leg (M15)', () => {
  it('a DG export DAP to a door: three legs, offers by email, PDF, Excel and WhatsApp, the quote priced per leg', async () => {
    const queued: Array<Record<string, unknown>> = [];
    const requestId = await inbound({
      from: DG_EXPORT_RFQ.fromAddress,
      name: DG_EXPORT_RFQ.fromName,
      subject: DG_EXPORT_RFQ.subject,
      body: renderDemoText(DG_EXPORT_RFQ.bodyText, today()),
      organizationId: customer,
      classification: 'quote_request',
    });
    // Dangerous goods go to suppliers now (B257), not to a person; the class and UN number are code's.
    const priced = await priceQuoteRequest(
      { ...pricing(), send: async (_job, payload) => void queued.push(payload) },
      { messageId: requestId },
    );
    expect(priced).toMatchObject({ kind: 'needs_rates', note: 'Dangerous goods (Class 3, UN1263)' });
    const quoteId = priced.quoteId!;
    const quote = await quotesRepo.getQuoteDetail(scope, quoteId);
    expect((quote!.cargo as { dg: unknown }).dg).toEqual({
      unNumber: 'UN1263',
      dgClass: '3',
      packingGroup: 'III',
    });
    expect(queued).toEqual([{ quoteId, why: 'Dangerous goods (Class 3, UN1263)' }]);

    // The leg plan (B260): our own export customs, sea freight to lines and NVOCCs, delivery to agents.
    const asked = await requestRates(deps(), { quoteId, why: 'Dangerous goods (Class 3, UN1263)' });
    expect(asked.kind).toBe('drafted');
    if (asked.kind !== 'drafted') return;
    const request = await rateRequestsRepo.requestByRef(scope, asked.ref);
    const legOf = Object.fromEntries(request!.recipients.map((r) => [r.name, r.leg]));
    expect(legOf).toEqual({
      'Blue Harbour Lines': 'main',
      'Coral Bay Logistics': 'main',
      'Hanse Forwarding GmbH': 'destination_delivery',
      'Maas Cargo Partners': 'destination_delivery',
      'Meridian Container Line': 'main',
      'Saltmarsh Shipping': 'main',
    });
    const approval = await approvalsRepo.getApproval(scope, asked.approvalId);
    expect(approval!.evidence.planText).toBe(
      'You need: sea freight, delivery at destination. UAE pickup and export customs from your own tariff.',
    );
    // Every DG fact in every email, never an AI signature.
    for (const r of approval!.payload.requests as Array<{ message: { body: string; subject: string } }>) {
      expect(r.message.subject).toContain(`[${asked.ref}]`);
      expect(r.message.body).toMatch(/UN ?1263/);
      expect(r.message.body).not.toMatch(/\bAI\b|Marsa/);
    }

    // Sent (as the executor does), then the replies.
    await rawDb(db)
      .update(schema.rateRequests)
      .set({
        status: 'sent',
        deadlineAt: new Date(now.getTime() + 4 * 3_600_000),
        lane: sql`${schema.rateRequests.lane} || ${JSON.stringify({ sentAt: now.toISOString() })}::jsonb`,
      })
      .where(eq(schema.rateRequests.id, asked.rateRequestId));
    now = new Date(now.getTime() + 20 * 60_000);
    expect(await reply('sp_meridian', 'Meridian Container Line', asked.ref)).toMatchObject({
      kind: 'recorded',
    });
    expect(await reply('sp_coralbay', 'Coral Bay Logistics', asked.ref)).toMatchObject({ kind: 'recorded' });
    // A PDF rate sheet and an Excel one, read from the attachments.
    expect(await reply('sp_saltmarsh', 'Saltmarsh Shipping', asked.ref)).toMatchObject({ kind: 'recorded' });
    const third = await reply('sp_blueharbour', 'Blue Harbour Lines', asked.ref);
    // Four offers, but no price yet for the delivery leg: the quote waits (B260).
    expect(third).toMatchObject({ kind: 'recorded', priced: null });
    const waiting = await rateRequestsRepo.requestByIdWithQuote(scope, asked.rateRequestId);
    expect(waiting!.recommendation?.missing).toEqual(['destination_delivery']);

    const offers = await rateRequestsRepo.responsesOf(scope, asked.rateRequestId);
    const of = (name: string) => offers.find((o) => o.partnerName === name)!;
    // The supplier's own words for every amount; what they did not say is not stated.
    const coral = of('Coral Bay Logistics');
    expect((coral.flags as Array<{ code: string }>).map((f) => f.code)).toContain('missing_local_charges');
    const meridian = of('Meridian Container Line');
    expect(meridian.allInMinor).toBe(1_359_683);
    expect((meridian.offer as { lines: Array<{ source: string | null }> }).lines.every((l) => l.source)).toBe(
      true,
    );
    const saltmarsh = of('Saltmarsh Shipping');
    expect((saltmarsh.flags as Array<{ code: string }>).map((f) => f.code)).toContain('disruption_surcharge');
    expect(of('Blue Harbour Lines').allInMinor).toBe(1_446_650);

    // The delivery leg answers: every leg has a price, the quote is drafted leg by leg.
    const hanse = await reply('eu_hamburg', 'Hanse Forwarding GmbH', asked.ref);
    expect(hanse).toMatchObject({ kind: 'recorded', priced: { kind: 'drafted' } });
    const drafted = await quotesRepo.getQuoteDetail(scope, quoteId);
    type Line = { label: string; basis: string };
    const a = drafted!.options[0]! as unknown as { label: string; lines: Line[] };
    expect(a.label).toBe('Option A · Meridian Container Line, 24 days');
    const labels = a.lines.map((l) => l.label);
    expect(labels).toContain('Export customs and trucking to Jebel Ali');
    expect(labels.some((l) => l.startsWith('Destination delivery: '))).toBe(true);
    // Never an NVOCC's or agent's name to the customer (B261); the staff see it in the basis.
    const opts = drafted!.options as unknown as Array<{ label: string; routing: string; lines: Line[] }>;
    expect(JSON.stringify(opts.map((o) => [o.label, o.routing, o.lines.map((l) => l.label)]))).not.toMatch(
      /Coral Bay|Hanse|Blue Harbour/,
    );
    expect(a.lines.find((l) => l.label.startsWith('Destination delivery'))!.basis).toContain(
      'Hanse Forwarding GmbH',
    );
    expect(drafted!.status).toBe('pending_approval');
    expect(drafted!.handedToPersonReason).toBeNull();

    // Maas answers on WhatsApp; a person pastes it ("Add reply"): cheaper delivery, the draft priced again.
    const maas = SUPPLIER_REPLY_SCRIPTS.find((s) => s.supplier === 'eu_rotterdam')!;
    const pasted = await rateRequestsRepo.createManualReply(scope, {
      rateRequestId: asked.rateRequestId,
      partnerId: org['Maas Cargo Partners']!.id,
      requestKey: newTraceId(),
      text: renderDemoText(maas.body, today()),
      fileId: null,
      via: 'whatsapp',
      now,
      addedBy: 'Sara',
    });
    const read = await parseRateReply(deps(), {
      messageId: pasted!.messageId,
      rateRequestId: asked.rateRequestId,
      partnerId: org['Maas Cargo Partners']!.id,
      source: 'pasted',
    });
    expect(read).toMatchObject({ kind: 'recorded', priced: { kind: 'drafted' } });
    const maasOffer = (await rateRequestsRepo.responsesOf(scope, asked.rateRequestId)).find(
      (o) => o.partnerName === 'Maas Cargo Partners',
    )!;
    expect(maasOffer).toMatchObject({ source: 'pasted', leg: 'destination_delivery' });
    expect((maasOffer.flags as Array<{ code: string }>).map((f) => f.code)).toContain('short_validity');

    // Sent to the customer, then a late, cheaper sea offer: "Better rate arrived" (B256).
    await rawDb(db).update(schema.quotes).set({ status: 'sent' }).where(eq(schema.quotes.id, quoteId));
    await rawDb(db)
      .update(schema.rateRequests)
      .set({ status: 'closed' })
      .where(eq(schema.rateRequests.id, asked.rateRequestId));
    now = new Date(now.getTime() + 3 * 3_600_000);
    const lateId = await inbound({
      from: org['Saltmarsh Shipping']!.email,
      name: 'Saltmarsh Shipping',
      subject: `RE: [${asked.ref}] Rate request: Jebel Ali to Rotterdam`,
      body: `Dear Reema,\n\nRevised offer: ocean freight USD 1,050 per 20ft, DG USD 200 per 20ft, THC Jebel Ali AED 840 per 20ft, B/L AED 250 per B/L. Transit 22 days, 10 days free. Valid until ${renderDemoText('{{date+30}}', today())}.\n\nSaltmarsh Shipping`,
      organizationId: org['Saltmarsh Shipping']!.id,
      classification: 'rate_reply',
    });
    expect(await parseRateReply(deps(), { messageId: lateId })).toMatchObject({
      kind: 'recorded',
      priced: null,
    });
    expect((await quotesRepo.getQuoteDetail(scope, quoteId))!.betterRateResponseId).not.toBeNull();
    expect(notified.some((n) => n.startsWith('Better rate arrived for'))).toBe(true);

    // A late delivery price is set against the delivery the quote used (Maas, USD 770), never against the
    // sea freight: dearer than Maas, so no "Better rate arrived" however far below the freight it is.
    await rateRequestsRepo.setBetterRate(scope, quoteId, null);
    const told = notified.length;
    now = new Date(now.getTime() + 30 * 60_000);
    const lateDelivery = await inbound({
      from: org['Hanse Forwarding GmbH']!.email,
      name: 'Hanse Forwarding GmbH',
      subject: `RE: [${asked.ref}] Rate request: Jebel Ali to Rotterdam`,
      body: `Dear Reema,\n\nRevised delivery in Rotterdam, terminal to the consignee: DG trucking USD 400 per container, T1 documents included. Valid until ${renderDemoText('{{date+20}}', today())}.\n\nHanse Forwarding GmbH`,
      organizationId: org['Hanse Forwarding GmbH']!.id,
      classification: 'rate_reply',
    });
    expect(await parseRateReply(deps(), { messageId: lateDelivery })).toMatchObject({
      kind: 'recorded',
      priced: null,
    });
    expect((await quotesRepo.getQuoteDetail(scope, quoteId))!.betterRateResponseId).toBeNull();
    expect(notified.length).toBe(told);
    // The page still shows the offer the quote was priced from: a late reply does not move the pick.
    const after = await rateRequestsRepo.requestByIdWithQuote(scope, asked.rateRequestId);
    expect(after!.recommendation?.legs?.destination_delivery?.responseId).toBe(maasOffer.id);
  });

  it('a batch or a quote approved and waiting to go is never drafted around (replan, another pick)', async () => {
    const [q] = await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: `Q-R${newTraceId().slice(0, 5)}`,
        status: 'pending_approval',
        currency: 'AED',
        mode: 'sea_fcl',
        originCode: 'AEJEA',
        destinationCode: 'NLRTM',
      })
      .returning({ id: schema.quotes.id });
    const request = await rateRequestsRepo.createRateRequest(scope, {
      quoteId: q!.id,
      lane: { mode: 'sea_fcl' },
      cargo: {},
      deadlineAt: now,
      partnerIds: [org['Meridian Container Line']!.id],
      now,
    });
    const approved = (subjectType: string, subjectId: string, kind: 'send_rate_requests' | 'send_quote') =>
      rawDb(db)
        .insert(schema.approvals)
        .values({
          tenantId: t.id,
          crewRoleKey: 'procurement_officer',
          kind,
          title: 'Approved, queued',
          status: 'approved',
          payload: { rateRequestId: request.id },
          originalPayload: {},
          evidence: {},
          subjectType,
          subjectId,
          idempotencyKey: `${kind}-${subjectId}`,
          traceId: newTraceId(),
        } as never);
    await approved('rate_request', request.id, 'send_rate_requests');
    expect(
      await replanRates(deps(), {
        quoteId: q!.id,
        choice: { legs: ['main'], ownTariff: [], bundled: false },
        by: 'Sara',
      }),
    ).toEqual({ kind: 'refused', reason: 'The batch was approved and is going out' });
    expect((await rateRequestsRepo.requestForQuote(scope, q!.id))!.status).toBe('drafted');

    // The quote's send_quote approved and queued: picking another offer would send a second quote.
    await approved('quote', q!.id, 'send_quote');
    const picked = await useOffer(deps(), { rateRequestId: request.id, responseId: null, by: 'Sara' });
    expect(picked).toMatchObject({ kind: 'refused' });
    expect((await quotesRepo.getQuoteDetail(scope, q!.id))!.status).toBe('pending_approval');
  });

  it('a DG request without its UN number and class asks the customer once; the answer continues the same quote', async () => {
    const thread = `thread-${newTraceId()}`;
    const requestId = await inbound({
      from: 'logistics@arabianbuildingsuppl.example',
      name: 'Lina Haddad',
      subject: 'RFQ paint to Rotterdam',
      body: 'Please quote 1 x 20ft flammable paint, 16,000 kg, Jebel Ali to Rotterdam, CFR, ready next Monday.',
      organizationId: customer,
      classification: 'quote_request',
      threadId: thread,
    });
    const asked = await priceQuoteRequest(pricing(), { messageId: requestId });
    expect(asked.kind).toBe('asked_customer');
    if (asked.kind !== 'asked_customer') return;
    const question = await approvalsRepo.getApproval(scope, asked.approvalId);
    expect(question!.evidence.missing).toEqual(['UN number', 'DG class']);
    // The question went out (as the executor does); the customer answers in the thread.
    await rawDb(db)
      .update(schema.approvals)
      .set({ status: 'executed', updatedAt: now })
      .where(eq(schema.approvals.id, asked.approvalId));
    const answer = await inbound({
      from: 'logistics@arabianbuildingsuppl.example',
      name: 'Lina Haddad',
      subject: 'RE: RFQ paint to Rotterdam',
      body: 'Hi, it is UN 1263, class 3, packing group II. Thanks, Lina',
      organizationId: customer,
      classification: 'customer_query',
      threadId: thread,
    });
    expect(
      await quotesRepo.quoteAwaitingAnswer(scope, {
        threadId: thread,
        fromAddress: null,
        organizationId: null,
        now,
      }),
    ).toMatchObject({ id: asked.quoteId, requestMessageId: requestId });
    const resumed = await priceQuoteRequest(pricing(), { messageId: requestId, answerMessageId: answer });
    expect(resumed).toMatchObject({ kind: 'needs_rates', quoteId: asked.quoteId });
    const q = await quotesRepo.getQuoteDetail(scope, asked.quoteId);
    expect((q!.cargo as { dg: unknown }).dg).toEqual({
      unNumber: 'UN1263',
      dgClass: '3',
      packingGroup: 'II',
    });
  });
});
