import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { promptRegistry, SpendCache, type AiRuntime, type LlmProvider } from '@marsa/ai';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  asSystem,
  connect,
  forTenant,
  inboxRepo,
  systemContext,
  tenantsRepo,
  type Db,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { FakeStorage } from '@marsa/integrations/adapters';
import { encryptCredentials, type Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import { and, eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { approvalExecuteJob } from './jobs/approval-execute';
import { messageReceivedJob } from './jobs/message-received';
import { priceQuoteJob } from './jobs/quotes';
import { ratesDeadlineJob, ratesReplyJob, ratesRequestJob } from './jobs/rates';

// The live path, unattended (M15, Nawfel's ask of 2026-11-04): a real company (not a demo) on Microsoft
// 365, every step through the same job handlers the worker runs. A customer's DG request comes in by
// email → the Operations Coordinator sorts it → the Pricing Officer sends it to suppliers → the Procurement
// Officer drafts the batch → a person approves → the executor sends each email through Microsoft Graph →
// the suppliers' replies come in → they are read and compared leg by leg → the quote is drafted for
// approval → a silent supplier is followed up on the company's working hours. The AI answers are scripted
// per prompt (the extraction is the one recorded from live Gemini); Graph is stubbed at `fetch`.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 4 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
let now = new Date('2026-10-27T04:55:00Z'); // Tuesday 08:55 Dubai
const clock = { now: () => now };
const key = randomBytes(32).toString('base64');
const notified: string[] = [];
const notifier: Notifier = { notify: async (m) => (notified.push(m.title), { emailed: [], notified: [] }) };
const storage = new FakeStorage();

const RFQ = {
  from: 'logistics@arabianbuildingsuppl.example',
  subject: 'RFQ: 2 x 20ft DG paint Jebel Ali to Rotterdam',
};
// The extraction live Gemini made of this exact request (packages/fixtures/recordings).
const extraction = JSON.parse(
  readFileSync(
    new URL(
      '../../../packages/fixtures/recordings/quote.extract_request/65cdb9e5714ad32dd225126799e4f3d81b0889cf1112b6ee124a7fba6a54a851.json',
      import.meta.url,
    ),
    'utf8',
  ),
).response.data as Record<string, unknown>;
const rfqBody = [
  'Dear team,',
  '',
  'Please quote 2 x 20ft containers of paint (dangerous goods) from our warehouse in Jebel Ali to our buyer in Rotterdam.',
  '',
  'Cargo: 160 drums of water-based paint, Class 3, UN 1263, PG III',
  'Gross weight: 34,800 kg in total (17,400 kg per container)',
  'Incoterm: DAP, door delivery to the buyer’s warehouse in the Rotterdam port area (not cleared)',
  'Cargo ready: Sun 1 Nov',
  '',
  'Regards,',
  'Lina Haddad',
].join('\n');

const f = <T>(value: T | null, quote: string | null = null) => ({
  value,
  confidence: value === null ? 0 : 0.95,
  source: { quote, page: null },
});
const none = () => f(null);
const parse = (
  lines: Array<[string, string, number, string, string]>,
  extra: Record<string, unknown> = {},
) => ({
  quoted: true,
  declinedReason: null,
  questions: [],
  lines: lines.map(([kind, name, amount, quote, basis]) => ({
    kind,
    description: f(name, name),
    amount: f(amount, quote),
    currency: f(quote.includes('AED') ? 'AED' : 'USD', quote),
    basis: f(basis, quote),
  })),
  total: none(),
  currency: f('USD', 'USD'),
  localChargesIncluded: none(),
  validUntil: f('2026-11-20', 'Valid until 20 November 2026'),
  transitDays: none(),
  transshipmentPort: none(),
  truckingLeg: none(),
  freeDays: none(),
  conditions: [],
  exclusions: [],
  isOutOfOffice: false,
  confidence: 0.95,
  ...extra,
});
const REPLIES: Record<string, { body: string; parsed: unknown }> = {
  'rates@meridian.live.example': {
    body: 'Dear Sara,\n\nOcean freight USD 1,180 per 20ft\nDG surcharge USD 240 per 20ft\nTHC Jebel Ali AED 840 per 20ft\nTransit 24 days. Valid until 20 November 2026.\n\nMeridian',
    parsed: parse(
      [
        ['freight', 'Ocean freight', 1180, 'Ocean freight USD 1,180 per 20ft', 'per_container'],
        ['surcharge', 'DG surcharge', 240, 'DG surcharge USD 240 per 20ft', 'per_container'],
        ['origin_charge', 'THC Jebel Ali', 840, 'THC Jebel Ali AED 840 per 20ft', 'per_container'],
      ],
      { transitDays: f(24, 'Transit 24 days') },
    ),
  },
  'rates@saltmarsh.live.example': {
    body: 'Hello,\n\nOcean freight USD 1,320 per 20ft\nWar Risk Surcharge USD 95 per 20ft\nTHC Jebel Ali AED 840 per 20ft\nValid until 20 November 2026.\n\nSaltmarsh',
    parsed: parse([
      ['freight', 'Ocean freight', 1320, 'Ocean freight USD 1,320 per 20ft', 'per_container'],
      ['surcharge', 'War Risk Surcharge', 95, 'War Risk Surcharge USD 95 per 20ft', 'per_container'],
      ['origin_charge', 'THC Jebel Ali', 840, 'THC Jebel Ali AED 840 per 20ft', 'per_container'],
    ]),
  },
  'rates@maas.live.example': {
    body: 'Hi Sara,\n\nDG trucking USD 385 per container from the terminal to the buyer.\nValid until 20 November 2026.\n\nMaas',
    parsed: parse([['surcharge', 'DG trucking', 385, 'DG trucking USD 385 per container', 'per_container']]),
  },
};

/** Answers each prompt as the model would for this job (06 §4: the code around it is what is tested). */
function scripted(): AiRuntime {
  const answer = (promptKey: string, input: Record<string, unknown>): unknown => {
    switch (promptKey) {
      case 'message.classify': {
        const subject = String(
          (input.message as { subject?: string } | undefined)?.subject ?? input.subject ?? '',
        );
        return {
          classification: /\[RR-/.test(subject) ? 'rate_reply' : 'quote_request',
          confidence: 0.97,
          language: 'en',
          isAutoReply: false,
          urgency: 'normal',
          references: [],
          summary: subject,
          notes: null,
        };
      }
      case 'quote.extract_request':
        return extraction;
      case 'rates.draft_request':
        return {
          subject: `${String(input.requestRef)} Rate request: Jebel Ali to Rotterdam`,
          body: `Dear team,\n\nPlease send your all-in offer for the shipment in our request.\n\n${String(input.signature)}`,
          notes: null,
        };
      case 'rates.parse_reply': {
        const from = String((input.reply as { from?: string }).from ?? '');
        return REPLIES[from]!.parsed;
      }
      case 'quote.draft_reply':
        throw Object.assign(new Error('no draft in this test: the code-only template goes out'), {
          kind: 'refusal',
        });
      default:
        throw new Error(`unexpected prompt ${promptKey}`);
    }
  };
  const provider = {
    id: 'scripted',
    supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
    generateStructured: async (req: { meta: { promptKey: string; input: Record<string, unknown> } }) => {
      const data = answer(req.meta.promptKey, req.meta.input);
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
  return {
    db,
    providers: { resolve: (tier) => ({ provider, model: 'fake:scripted', tier }) },
    registry: promptRegistry(),
    pricing: {},
    now: () => now,
    sleep: async () => undefined,
    spendCache: new SpendCache(0),
  };
}

// The worker's queue, in memory: every handler queues into it, the loop runs until it is empty.
const queue: Array<{ name: JobName; data: Record<string, unknown> }> = [];
const ai = scripted();
const send = async (name: JobName, payload: Record<string, unknown>, parent?: object) =>
  void queue.push({ name, data: { ...pick(parent), ...payload } });
// A job queued from a job carries that job's tenant and trace.
function pick(parent?: object) {
  const p = (parent ?? {}) as { tenantId?: string; traceId?: string };
  return p.tenantId ? { tenantId: p.tenantId, traceId: p.traceId } : {};
}
const ratesDeps = { db, system: () => asSystem(db), ai, notifier, clock, log, storage, send };
const handlers: Partial<Record<JobName, (job: Job<unknown>) => Promise<void>>> = {
  'message.received': messageReceivedJob({ db, ai, notifier, clock, log, retryLimit: 3, send }),
  'quote.price': priceQuoteJob({ db, ai, notifier, clock, log, send, storage }),
  'rates.request': ratesRequestJob(ratesDeps),
  'rates.parse_reply': ratesReplyJob(ratesDeps),
  'approval.execute': approvalExecuteJob({
    db,
    env: {
      APP_ENV: 'test' as const,
      ENCRYPTION_KEY: key,
      EMAIL_DEMO_FORWARD: false,
      SMTP_HOST: undefined,
      SMTP_PORT: 1025,
      SMTP_USER: undefined,
      SMTP_PASSWORD: undefined,
      MAIL_FROM: undefined,
    },
    storage,
    notifier,
    clock,
    log,
    retryLimit: 3,
  }),
};
const ran: string[] = [];
async function drain() {
  for (let i = 0; i < 100 && queue.length; i++) {
    const next = queue.shift()!;
    const handler = handlers[next.name];
    if (!handler) continue;
    ran.push(next.name);
    await handler({
      id: newTraceId(),
      name: next.name,
      data: next.data,
      retryCount: 0,
    } as unknown as Job<unknown>);
  }
}

describe('the live path, end to end on a real company (M15)', () => {
  it('a DG request by email ends as a priced quote for approval, the suppliers followed up', async () => {
    const graph: Array<{ url: string; to: string[] }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const u = String(input);
      if (!init?.method || init.method === 'GET')
        return new Response(JSON.stringify({ value: [] }), { status: 200 });
      const body = JSON.parse(String(init.body ?? '{}')) as {
        message?: { toRecipients?: Array<{ emailAddress: { address: string } }> };
      };
      graph.push({ url: u, to: (body.message?.toRecipients ?? []).map((r) => r.emailAddress.address) });
      return new Response(null, { status: 202 });
    });

    // A company on Microsoft 365 with its crew working, its suppliers and its own export tariff.
    const suffix = newTraceId().slice(-8).toLowerCase();
    const [t] = await rawDb(db)
      .insert(schema.tenants)
      .values({
        name: `Live ${suffix}`,
        slug: `live-${suffix}`,
        refPrefix: 'LIV',
        settings: {
          procurement: {
            partnersPerRequest: 4,
            minResponsesToProceed: 2,
            ownTariff: [
              {
                leg: 'origin',
                modes: ['sea_fcl'],
                label: 'Export customs and trucking to Jebel Ali',
                amountMinor: 65_000,
                currency: 'AED',
                basis: 'per_container',
              },
            ],
          },
        },
      })
      .returning({ id: schema.tenants.id });
    const tenantId = t!.id;
    const [sara] = await rawDb(db)
      .insert(schema.users)
      .values({
        tenantId,
        email: `sara-${suffix}@live.example`,
        name: 'Sara Live',
        role: 'manager',
        department: 'sales',
      })
      .returning({ id: schema.users.id });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values(
        (['operations_coordinator', 'pricing_officer', 'procurement_officer'] as const).map((roleKey) => ({
          tenantId,
          roleKey,
          enabled: true,
          mode: 'normal' as const,
        })),
      );
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({
        tenantId,
        kind: 'outlook',
        status: 'connected',
        displayName: 'Outlook',
        config: { mailbox: 'quotes@live.example' },
        credentialsEncrypted: encryptCredentials(key, { accessToken: 'live-token' }),
      })
      .returning({ id: schema.connections.id });
    const [box] = await rawDb(db)
      .insert(schema.mailboxes)
      .values({ tenantId, connectionId: conn!.id, address: 'quotes@live.example', purpose: 'quotes' })
      .returning({ id: schema.mailboxes.id });
    const org = (
      name: string,
      kind: 'customer' | 'partner_agent',
      email: string,
      country: string,
      tags: string[],
    ) =>
      rawDb(db)
        .insert(schema.organizations)
        .values({
          tenantId,
          name,
          nameNormalized: name.toLowerCase(),
          kind,
          roles: [kind],
          country,
          tags,
          emails: [email],
          emailDomains: [email.split('@')[1]!],
        })
        .returning({ id: schema.organizations.id });
    await org('Arabian Building Supplies', 'customer', RFQ.from, 'AE', []);
    await org('Meridian Lines Live', 'partner_agent', 'rates@meridian.live.example', 'AE', ['carrier']);
    await org('Saltmarsh Live', 'partner_agent', 'rates@saltmarsh.live.example', 'AE', ['carrier']);
    await org('Dhow Live', 'partner_agent', 'rates@dhow.live.example', 'AE', ['nvocc']);
    await org('Maas Live', 'partner_agent', 'rates@maas.live.example', 'NL', ['europe']);
    await rawDb(db)
      .insert(schema.marginRules)
      .values({ tenantId, scope: 'default', markupValue: 14, floorPercent: 10 });
    const scope = forTenant(db, systemContext(tenantId, newTraceId()));
    const traceId = newTraceId();

    // 1. The mailbox sync stores the customer's email and queues it (as mail.sync does).
    const inbound = async (from: string, subject: string, body: string) => {
      const m = await inboxRepo.storeInbound(scope, {
        connectionId: conn!.id,
        mailboxId: box!.id,
        channel: 'email',
        externalId: newTraceId(),
        internetMessageId: null,
        threadExternalId: null,
        fromAddress: from,
        fromName: null,
        to: ['quotes@live.example'],
        cc: [],
        subject,
        bodyText: body,
        bodyHtmlSanitized: null,
        receivedAt: now,
        headers: {},
        rawStorageKey: null,
      });
      queue.push({ name: 'message.received', data: { messageId: m.id, tenantId, traceId } });
    };
    await inbound(RFQ.from, RFQ.subject, rfqBody);
    await drain();
    expect(ran).toEqual(['message.received', 'quote.price', 'rates.request']);

    // 2. A person approves the batch (the web app queues the executor).
    const [batch] = await rawDb(db)
      .select()
      .from(schema.approvals)
      .where(and(eq(schema.approvals.tenantId, tenantId), eq(schema.approvals.kind, 'send_rate_requests')));
    expect(batch!.status).toBe('pending');
    const rules = await tenantsRepo.getRules(scope);
    const decided = await approvalsRepo.approveApproval(forTenant(db, systemContext(tenantId, traceId)), {
      id: batch!.id,
      user: {
        id: sara!.id,
        name: 'Sara Live',
        role: 'manager',
        approvalLimitMinor: null,
      },
      rules,
      now,
      timeZone: 'Asia/Dubai',
    });
    expect(decided).toMatchObject({ ok: true });
    queue.push({ name: 'approval.execute', data: { approvalId: batch!.id, tenantId, traceId } });
    await drain();
    // Each supplier's email went out through Microsoft Graph, from the company's mailbox.
    const sent = graph.flatMap((g) => g.to).sort();
    expect(sent).toEqual([
      'rates@dhow.live.example',
      'rates@maas.live.example',
      'rates@meridian.live.example',
      'rates@saltmarsh.live.example',
    ]);
    expect(
      graph.every(
        (g) => g.url.includes('/users/quotes%40live.example/') || g.url.includes('quotes@live.example'),
      ),
    ).toBe(true);
    const [request] = await rawDb(db)
      .select()
      .from(schema.rateRequests)
      .where(eq(schema.rateRequests.tenantId, tenantId));
    expect(request!.status).toBe('sent');

    // 3. Three suppliers answer by email; Dhow stays silent.
    now = new Date(now.getTime() + 40 * 60_000);
    for (const from of [
      'rates@meridian.live.example',
      'rates@saltmarsh.live.example',
      'rates@maas.live.example',
    ])
      await inbound(from, `RE: [${request!.ref}] Rate request: Jebel Ali to Rotterdam`, REPLIES[from]!.body);
    await drain();
    const [quote] = await rawDb(db).select().from(schema.quotes).where(eq(schema.quotes.tenantId, tenantId));
    expect(quote!.status).toBe('pending_approval');
    const [draft] = await rawDb(db)
      .select()
      .from(schema.approvals)
      .where(and(eq(schema.approvals.tenantId, tenantId), eq(schema.approvals.kind, 'send_quote')));
    expect(draft!.status).toBe('pending');
    // Leg by leg: our own export customs, Meridian's sea freight, Maas's delivery.
    const lines = ((quote!.options as Array<{ lines: Array<{ label: string }> }>)[0]!.lines ?? []).map(
      (l) => l.label,
    );
    expect(lines).toContain('Export customs and trucking to Jebel Ali');
    expect(lines.some((l) => l.startsWith('Destination delivery'))).toBe(true);

    // 4. Four working hours later the scheduled check follows Dhow up (an approval, as every email out).
    now = new Date(now.getTime() + 4 * 3_600_000);
    await ratesDeadlineJob(ratesDeps)({
      id: newTraceId(),
      name: 'rates.deadline_check',
      data: {},
      retryCount: 0,
    } as unknown as Job<unknown>);
    const followUps = await rawDb(db)
      .select({ title: schema.approvals.title })
      .from(schema.approvals)
      .where(and(eq(schema.approvals.tenantId, tenantId), eq(schema.approvals.kind, 'send_email')));
    expect(followUps.map((x) => x.title)).toEqual([`Follow up Dhow Live on ${request!.ref}`]);
    vi.restoreAllMocks();
  });
});
