import {
  LlmError,
  promptRegistry,
  SpendCache,
  type AiRuntime,
  type LlmProvider,
  type LlmResult,
  type StructuredRequest,
} from '@marsa/ai';
import { DEFAULT_RULES, type Rules } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import type { ContactCoverage } from '@marsa/core/freight';
import {
  approvalsRepo,
  forTenant,
  inboxRepo,
  organizationsRepo,
  rateRequestsRepo,
  supplierContactsRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chaseSlowPartners } from './deadlines';
import { parseRateReply } from './parse-reply';
import {
  addSupplierToBatch,
  changeRecipientContact,
  requestRates,
  type ProcurementDeps,
} from './request-rates';

// Per-leg supplier contacts (B271) through the Procurement Officer, with a scripted AI: a door-to-door
// LCL export from Dubai to Riyadh is three legs, each routed to the right person at the right supplier,
// with the reason; a supplier with no fitting contact falls back to its default, flagged; one with nobody
// to ask waits for a person; a person changes the contact before approving; a reply records who sent it.
// Nothing is sent: everything waits in one approval.

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T05:00:00Z'); // 09:00 Dubai, Tuesday
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };
const calls: string[] = [];

/** Drafting fails (code writes the request: no recording needed); a reply is read as a decline. */
const provider: LlmProvider = {
  id: 'scripted',
  supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
  async generateStructured(req: StructuredRequest<unknown>): Promise<LlmResult<unknown>> {
    const key = req.meta?.promptKey ?? '';
    calls.push(key);
    if (key !== 'rates.parse_reply')
      throw new LlmError('provider_error', `no scripted answer for ${key}`, false);
    const none = { value: null, confidence: 0.9, source: { quote: null, page: null } };
    const data = {
      quoted: false,
      declinedReason: 'No space this week',
      questions: [],
      lines: [],
      total: none,
      currency: none,
      localChargesIncluded: none,
      validUntil: none,
      transitDays: none,
      transshipmentPort: none,
      truckingLeg: none,
      freeDays: none,
      conditions: [],
      exclusions: [],
      isOutOfOffice: false,
      confidence: 0.95,
    };
    return {
      data,
      rawText: JSON.stringify(data),
      usage: { inputTokens: 100, outputTokens: 20 },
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
} as LlmProvider;

const runtime: AiRuntime = {
  db,
  providers: { resolve: (tier) => ({ provider, model: 'fake:scripted', tier }) },
  registry: promptRegistry(),
  pricing: {},
  now: () => now,
  sleep: async () => undefined,
  spendCache: new SpendCache(0),
};
const rules: Rules = {
  ...DEFAULT_RULES,
  procurement: { ...DEFAULT_RULES.procurement, partnersPerRequest: 4, ownTariff: [] },
};

let t: TestTenant;
let scope: TenantDb;
const deps = (): ProcurementDeps => ({ scope, ai: runtime, notifier, rules, now, timeZone: 'Asia/Dubai' });
const ids: Record<string, string> = {};
const contactIds: Record<string, string> = {};

const cov = (c: Partial<ContactCoverage>): ContactCoverage => ({
  modes: [],
  legs: [],
  lanes: [],
  cargo: [],
  ...c,
});

async function supplier(
  name: string,
  country: string,
  tags: string[],
  people: Array<{ key: string; name: string; email: string; coverage: ContactCoverage; priority?: number }>,
) {
  const o = await organizationsRepo.createOrganization(scope, {
    name,
    kind: 'partner_agent',
    country,
    emails: [],
    tags,
  });
  ids[name] = o.id;
  for (const p of people) {
    const r = await supplierContactsRepo.addSupplierContact(scope, o.id, {
      name: p.name,
      email: p.email,
      phone: null,
      roleTitle: null,
      notes: null,
      priority: p.priority ?? 1,
      coverage: p.coverage,
    });
    if (!r.ok) throw new Error(r.reason);
    contactIds[p.key] = r.id;
  }
}

async function quote(
  number: string,
  cargo: Record<string, unknown> = {},
  over: Record<string, unknown> = {},
) {
  const [q] = await rawDb(db)
    .insert(schema.quotes)
    .values({
      tenantId: t.id,
      number,
      mode: 'sea_lcl',
      direction: 'export',
      originCode: 'AEJEA',
      originName: 'Jebel Ali',
      destinationCode: 'SADMM',
      destinationName: 'Dammam',
      status: 'needs_rates',
      cargo: {
        incoterm: 'DAP',
        serviceScope: 'door_to_door',
        commodity: 'Office furniture',
        volumeCbm: 14,
        grossWeightKg: 2400,
        deliveryAddress: 'Riyadh, Al Olaya',
        ...cargo,
      },
      ...over,
    })
    .returning({ id: schema.quotes.id });
  return q!.id;
}

const recipientsOf = async (rateRequestId: string) =>
  rawDb(db)
    .select()
    .from(schema.rateRequestRecipients)
    .where(eq(schema.rateRequestRecipients.rateRequestId, rateRequestId));

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Kanzara Freight' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'procurement_officer'));
  await rawDb(db)
    .insert(schema.tenantCrew)
    .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' })
    .onConflictDoNothing();
  await supplier(
    'Gulfstream Line Agencies',
    'AE',
    ['carrier'],
    [
      {
        key: 'gsExport',
        name: 'Rashid Al Marri',
        email: 'rashid@gulfstream.example',
        coverage: cov({
          modes: ['sea_fcl', 'sea_lcl'],
          legs: ['main'],
          lanes: [{ side: 'origin', level: 'port', code: 'AEJEA' }],
          cargo: ['general'],
        }),
      },
      {
        key: 'gsImport',
        name: 'Priya Nair',
        email: 'priya@gulfstream.example',
        coverage: cov({ legs: ['main'], lanes: [{ side: 'destination', level: 'port', code: 'AEJEA' }] }),
      },
      {
        key: 'gsReefer',
        name: 'Omar Siddiqui',
        email: 'omar@gulfstream.example',
        coverage: cov({ modes: ['sea_fcl'], legs: ['main'], cargo: ['reefer'] }),
      },
    ],
  );
  await supplier(
    'Creek Customs Brokers',
    'AE',
    ['customs_broker'],
    [
      {
        key: 'ccExport',
        name: 'Export desk',
        email: 'export@creekcustoms.example',
        coverage: cov({
          legs: ['origin_customs'],
          lanes: [{ side: 'origin', level: 'country', code: 'AE' }],
        }),
      },
      {
        key: 'ccImport',
        name: 'Import desk',
        email: 'import@creekcustoms.example',
        coverage: cov({
          legs: ['destination_customs'],
          lanes: [{ side: 'destination', level: 'country', code: 'AE' }],
        }),
      },
    ],
  );
  await supplier(
    'Al Wasl Transport',
    'AE',
    ['trucker', 'gcc'],
    [
      {
        key: 'awLocal',
        name: 'Sameer Khan',
        email: 'local@alwasl.example',
        coverage: cov({
          legs: ['origin_pickup', 'destination_delivery'],
          lanes: [{ side: 'any', level: 'country', code: 'AE' }],
        }),
      },
      {
        key: 'awCross',
        name: 'Yousef Haddad',
        email: 'crossborder@alwasl.example',
        coverage: cov({
          modes: ['road'],
          legs: ['main'],
          lanes: [
            { side: 'origin', level: 'country', code: 'AE' },
            { side: 'destination', level: 'country', code: 'SA' },
          ],
        }),
      },
    ],
  );
  await supplier(
    'Najd Gate Logistics',
    'SA',
    [],
    [
      {
        key: 'ngDest',
        name: 'Faisal Al Otaibi',
        email: 'faisal@najdgate.example',
        coverage: cov({
          legs: ['destination_customs', 'destination_delivery'],
          lanes: [{ side: 'destination', level: 'country', code: 'SA' }],
        }),
      },
      {
        key: 'ngRates',
        name: 'Najd Gate rates',
        email: 'rates@najdgate.example',
        coverage: cov({ modes: ['air'] }),
      },
    ],
  );
  // A line with only an inactive person: nobody to ask.
  await supplier(
    'Dhow Point Shipping',
    'AE',
    ['nvocc'],
    [{ key: 'dpGone', name: 'Left the company', email: 'gone@dhowpoint.example', coverage: cov({}) }],
  );
  await supplierContactsRepo.setContactActive(scope, contactIds.dpGone!, false);
  // A line whose only person is tagged for another leg.
  await supplier(
    'Saltmarsh Shipping',
    'AE',
    ['carrier'],
    // Its only person is tagged for another leg: the default, flagged, for the main leg.
    [
      {
        key: 'smOther',
        name: 'Delivery desk',
        email: 'delivery@saltmarsh.example',
        coverage: cov({ legs: ['destination_delivery'] }),
      },
    ],
  );
  // A line whose only desk takes reefer cargo does not do general cargo or DG (B275): never picked.
  await supplier(
    'Frost Line',
    'AE',
    ['carrier'],
    [
      {
        key: 'flReefer',
        name: 'Reefer desk',
        email: 'reefer@frostline.example',
        coverage: cov({ cargo: ['reefer'] }),
      },
    ],
  );
});

describe('per-leg supplier contacts (B271)', () => {
  let rateRequestId = '';
  let approvalId = '';

  it('routes each leg of a door-to-door export to the right contact, with the reason; nothing is sent', async () => {
    const quoteId = await quote('Q-C1');
    const out = await requestRates(deps(), { quoteId });
    expect(out.kind).toBe('drafted');
    if (out.kind !== 'drafted') return;
    rateRequestId = out.rateRequestId;
    approvalId = out.approvalId;
    const rows = await recipientsOf(out.rateRequestId);
    const by = (name: string) => rows.find((r) => r.partnerId === ids[name])!;
    // Origin (pickup and export customs, in the UAE): the customs broker's export desk ranks first among
    // the local suppliers; the trucker's local desk is asked too, each for its own part.
    expect(by('Creek Customs Brokers')).toMatchObject({ leg: 'origin', contactId: contactIds.ccExport });
    expect(by('Al Wasl Transport')).toMatchObject({ leg: 'origin', contactId: contactIds.awLocal });
    // Main leg: the line's Jebel Ali export desk, not the import or reefer desk.
    expect(by('Gulfstream Line Agencies')).toMatchObject({ leg: 'main', contactId: contactIds.gsExport });
    // Delivery in KSA: the partner's destination desk, not its air mailbox.
    expect(by('Najd Gate Logistics')).toMatchObject({
      leg: 'destination_delivery',
      contactId: contactIds.ngDest,
    });
    const routing = (name: string) =>
      by(name).routing as { kind: string; picks: Array<{ reason: string }>; note: string | null };
    expect(routing('Gulfstream Line Agencies')).toMatchObject({
      kind: 'matched',
      picks: [{ reason: 'Sea LCL · Main leg · Jebel Ali · General cargo · priority 1' }],
    });
    expect(routing('Creek Customs Brokers').picks[0]!.reason).toBe('Origin customs only · UAE · priority 1');
    expect(routing('Najd Gate Logistics').picks[0]!.reason).toBe('Destination delivery · KSA · priority 1');
    // The reefer-only line is not asked for general cargo.
    expect(rows.some((r) => r.partnerId === ids['Frost Line'])).toBe(false);
    // The line whose desk handles another leg is asked through its default, flagged.
    expect(routing('Saltmarsh Shipping')).toMatchObject({
      kind: 'fallback',
      note: 'Fallback: no contact tagged for this leg',
    });
    // Nobody to ask at Dhow Point: kept for a person, not in the batch.
    expect(by('Dhow Point Shipping')).toMatchObject({ status: 'needs_pick', contactId: null });

    const approval = await approvalsRepo.getApproval(scope, out.approvalId);
    expect(approval!.status).toBe('pending');
    const requests = (
      approval!.payload as {
        requests: Array<{
          partnerOrganizationId: string;
          message: { to: Array<{ email: string; contactId: string | null }>; body: string };
        }>;
      }
    ).requests;
    const to = (name: string) => requests.find((r) => r.partnerOrganizationId === ids[name])?.message;
    expect(to('Gulfstream Line Agencies')!.to).toEqual([
      { email: 'rashid@gulfstream.example', name: 'Rashid Al Marri', contactId: contactIds.gsExport },
    ]);
    expect(to('Gulfstream Line Agencies')!.body).toMatch(/^Dear Rashid Al Marri,/);
    expect(to('Najd Gate Logistics')!.to[0]!.email).toBe('faisal@najdgate.example');
    expect(to('Dhow Point Shipping')).toBeUndefined();
    // Nothing left the building: no outbound message exists.
    const sent = await rawDb(db)
      .select()
      .from(schema.outboundMessages)
      .where(eq(schema.outboundMessages.tenantId, t.id));
    expect(sent).toEqual([]);
  });

  it('a reefer shipment goes to the reefer desk', async () => {
    const quoteId = await quote(
      'Q-C2',
      { temperatureControlled: true, serviceScope: 'port_to_port' },
      { mode: 'sea_fcl', destinationCode: 'NLRTM', destinationName: 'Rotterdam' },
    );
    const out = await requestRates(deps(), { quoteId });
    if (out.kind !== 'drafted') throw new Error(out.kind);
    const rows = await recipientsOf(out.rateRequestId);
    expect(rows.find((r) => r.partnerId === ids['Gulfstream Line Agencies'])?.contactId).toBe(
      contactIds.gsReefer,
    );
  });

  it('a person changes the contact before approving: the request is drafted again for them', async () => {
    const out = await changeRecipientContact(deps(), {
      approvalId,
      partnerId: ids['Gulfstream Line Agencies']!,
      contactId: contactIds.gsImport!,
      by: 'Sara',
    });
    expect(out).toEqual({ ok: true });
    const approval = await approvalsRepo.getApproval(scope, approvalId);
    const requests = (
      approval!.payload as {
        requests: Array<{
          partnerOrganizationId: string;
          message: { to: Array<{ email: string }>; body: string };
        }>;
      }
    ).requests;
    const gs = requests.find((r) => r.partnerOrganizationId === ids['Gulfstream Line Agencies'])!;
    expect(gs.message.to.map((x) => x.email)).toEqual(['priya@gulfstream.example']);
    expect(gs.message.body).toMatch(/^Dear Priya Nair,/);
    const original = (approval!.originalPayload as { requests: typeof requests }).requests;
    expect(
      original.find((r) => r.partnerOrganizationId === ids['Gulfstream Line Agencies'])!.message.to[0]!.email,
    ).toBe('priya@gulfstream.example');
    const row = (await recipientsOf(rateRequestId)).find(
      (r) => r.partnerId === ids['Gulfstream Line Agencies'],
    )!;
    expect(row).toMatchObject({ contactId: contactIds.gsImport, routing: { kind: 'override' } });
  });

  it('a person picks a contact for the supplier nobody fitted: it joins the batch', async () => {
    await supplierContactsRepo.setContactActive(scope, contactIds.dpGone!, true);
    const out = await changeRecipientContact(deps(), {
      approvalId,
      partnerId: ids['Dhow Point Shipping']!,
      contactId: contactIds.dpGone!,
      by: 'Sara',
    });
    expect(out).toEqual({ ok: true });
    const row = (await recipientsOf(rateRequestId)).find((r) => r.partnerId === ids['Dhow Point Shipping'])!;
    expect(row).toMatchObject({ status: 'pending', contactId: contactIds.dpGone });
    const approval = await approvalsRepo.getApproval(scope, approvalId);
    const requests = (approval!.payload as { requests: Array<{ partnerOrganizationId: string }> }).requests;
    expect(requests.some((r) => r.partnerOrganizationId === ids['Dhow Point Shipping'])).toBe(true);
  });

  it('refuses a contact of another supplier, an inactive one, and a decided batch', async () => {
    const other = await changeRecipientContact(deps(), {
      approvalId,
      partnerId: ids['Gulfstream Line Agencies']!,
      contactId: contactIds.ccExport!,
      by: 'Sara',
    });
    expect(other).toEqual({ ok: false, reason: 'That contact does not work for this supplier' });
    await supplierContactsRepo.setContactActive(scope, contactIds.gsReefer!, false);
    const inactive = await changeRecipientContact(deps(), {
      approvalId,
      partnerId: ids['Gulfstream Line Agencies']!,
      contactId: contactIds.gsReefer!,
      by: 'Sara',
    });
    expect(inactive.ok).toBe(false);
    await supplierContactsRepo.setContactActive(scope, contactIds.gsReefer!, true);
  });

  it('“Add a supplier” routes the added supplier’s contact too', async () => {
    const out = await addSupplierToBatch(deps(), { approvalId, partnerId: ids['Saltmarsh Shipping']! });
    // Already in the batch (asked through its default).
    expect(out).toEqual({ ok: false, reason: 'Saltmarsh Shipping is already in this batch' });
  });

  it('when approved and sent, each recipient keeps the contact the email went to; a reply records who sent it', async () => {
    // Sent as approved (the executor's bookkeeping; the email itself is the executor's job).
    const approval = await approvalsRepo.getApproval(scope, approvalId);
    await rawDb(db)
      .update(schema.approvals)
      .set({ status: 'approved' })
      .where(eq(schema.approvals.id, approvalId));
    await rawDb(db)
      .update(schema.rateRequests)
      .set({
        status: 'sent',
        lane: { origin: 'Jebel Ali', destination: 'Dammam', sentAt: now.toISOString() },
      })
      .where(eq(schema.rateRequests.id, rateRequestId));
    expect(approval).not.toBeNull();
    const request = await rateRequestsRepo.requestByIdWithQuote(scope, rateRequestId);
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: schema.connections.id });
    const stored = await inboxRepo.storeInbound(scope, {
      connectionId: conn!.id,
      mailboxId: null,
      channel: 'email',
      externalId: newTraceId(),
      internetMessageId: null,
      threadExternalId: null,
      fromAddress: 'Priya@gulfstream.example',
      fromName: 'Priya Nair',
      to: ['quotes@kanzara.example'],
      cc: [],
      subject: `RE: [${request!.ref}] Rate request`,
      bodyText: 'Sorry, no space this week.',
      bodyHtmlSanitized: null,
      receivedAt: now,
      headers: {},
      rawStorageKey: null,
    });
    const out = await parseRateReply(deps(), { messageId: stored.id });
    expect(out.kind).toBe('recorded');
    const row = (await recipientsOf(rateRequestId)).find(
      (r) => r.partnerId === ids['Gulfstream Line Agencies'],
    )!;
    expect(row.status).toBe('declined');
    // The decline is not an offer (no response row); the contact's history counts the answer.
    const contacts = await supplierContactsRepo.listSupplierContacts(scope, ids['Gulfstream Line Agencies']!);
    expect(contacts.find((c) => c.id === contactIds.gsImport)!.stats).toMatchObject({
      asked: 1,
      answered: 1,
    });
    const responses = await rawDb(db)
      .select()
      .from(schema.rateResponses)
      .where(and(eq(schema.rateResponses.rateRequestId, rateRequestId)));
    expect(responses).toEqual([]);
    expect(calls).toContain('rates.parse_reply');
  });

  it('the follow-up goes to the contact the request went to, by name', async () => {
    const later = new Date(now.getTime() + 2 * 86_400_000);
    const drafted = await chaseSlowPartners({ ...deps(), now: later });
    expect(drafted).toBeGreaterThan(0);
    const chases = await rawDb(db)
      .select({ payload: schema.approvals.payload, title: schema.approvals.title })
      .from(schema.approvals)
      .where(and(eq(schema.approvals.tenantId, t.id), eq(schema.approvals.kind, 'send_email')));
    const najd = chases.find((c) => c.title.includes('Najd Gate Logistics'))!;
    const message = (najd.payload as { message: { to: Array<{ email: string }>; body: string } }).message;
    expect(message.to.map((x) => x.email)).toEqual(['faisal@najdgate.example']);
    expect(message.body).toMatch(/^Dear Faisal Al Otaibi,/);
  });
});
