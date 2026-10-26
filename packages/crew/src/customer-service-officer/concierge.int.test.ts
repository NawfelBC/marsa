import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES, type Rules } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, conciergeRepo, forTenant, inboxRepo, systemContext, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { answerWhatsApp, type ConciergeDeps } from './answer';

// The Customer Service Officer on WhatsApp (02 §3.9, 10-testing #69): a status question is drafted from
// the customer's own shipment as an approval (D7); an Arabic question is answered in Arabic; an unknown
// number gets no shipment data; someone else's shipment goes to a person; a burst is answered once;
// "stop" stops; a price request reaches the Pricing Officer. Recorded Gemini answers; set MARSA_RECORD=1
// (with GEMINI_API_KEY) to record new ones.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 300_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const received = new Date('2026-10-27T06:00:00Z'); // Tuesday 10:00 Dubai
const now = new Date(received.getTime() + 30_000);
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
let handover: string;
let rules: Rules;
let reeferId: string;
const queued: string[] = [];
const deps = (at = now): ConciergeDeps => ({
  scope,
  ai: runtime,
  notifier,
  rules,
  now: at,
  timeZone: 'Asia/Dubai',
  companyName: 'Khaleej Cargo Services',
  send: async (job) => void queued.push(job),
});

async function whatsapp(
  from: string,
  text: string,
  at = received,
  media?: { filename: string; mimeType: string },
) {
  const stored = await inboxRepo.storeInbound(
    scope,
    {
      connectionId,
      mailboxId: null,
      channel: 'whatsapp',
      externalId: newTraceId(),
      internetMessageId: null,
      threadExternalId: null,
      fromAddress: from,
      fromName: null,
      to: ['+97142345678'],
      cc: [],
      subject: null,
      bodyText: text,
      bodyHtmlSanitized: null,
      receivedAt: at,
      headers: {},
      rawStorageKey: null,
    },
    media
      ? [{ ...media, storageKey: `${t.id}/wa/${newTraceId()}`, sizeBytes: 100, sha256: newTraceId() }]
      : [],
  );
  return stored.id;
}

async function approvalOf(id: string) {
  const approval = await approvalsRepo.getApproval(scope, id);
  return { approval, message: approval!.payload.message as { to: string; body: string; language: string } };
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Khaleej Cargo Services' });
  // The demo's prefix, so refs in a message (KCS-10342) are read by code too.
  await rawDb(db).update(schema.tenants).set({ refPrefix: 'KCS' }).where(eq(schema.tenants.id, t.id));
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'customer_service_officer'));
  const sara = await createTestUser(db, t.id, { role: 'staff', department: 'operations' });
  handover = sara.id;
  rules = {
    ...DEFAULT_RULES,
    concierge: {
      ...DEFAULT_RULES.concierge,
      handoverUserIds: [handover],
      faq: ['Office hours: Monday to Friday, 08:00 to 18:00 Dubai time'],
    },
  };
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'whatsapp_simulator', status: 'connected', displayName: 'WhatsApp' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
  const [horizon, gulfSteel] = await rawDb(db)
    .insert(schema.organizations)
    .values([
      {
        tenantId: t.id,
        name: 'Horizon Foods',
        nameNormalized: 'horizon foods',
        kind: 'customer',
        roles: ['customer'],
      },
      {
        tenantId: t.id,
        name: 'Gulf Steel Works LLC',
        nameNormalized: 'gulf steel works',
        kind: 'customer',
        roles: ['customer'],
      },
    ])
    .returning({ id: schema.organizations.id });
  await rawDb(db)
    .insert(schema.contacts)
    .values([
      {
        tenantId: t.id,
        organizationId: horizon!.id,
        name: 'Daniel Costa',
        whatsappPhone: '+971 50 111 2233',
        isPrimary: true,
      },
      { tenantId: t.id, organizationId: horizon!.id, name: 'Mariam Haddad', whatsappPhone: '+971501114455' },
    ]);
  const [reefer] = await rawDb(db)
    .insert(schema.shipments)
    .values([
      {
        tenantId: t.id,
        ref: 'KCS-10301',
        mode: 'sea_fcl',
        direction: 'import',
        stage: 'in_transit',
        customerId: horizon!.id,
        consigneeId: horizon!.id,
        originName: 'Santos',
        destinationName: 'Jebel Ali',
        eta: new Date('2026-11-02T08:00:00Z'),
      },
      {
        tenantId: t.id,
        ref: 'KCS-10342',
        mode: 'sea_fcl',
        direction: 'export',
        stage: 'documents_pending',
        customerId: gulfSteel!.id,
        originName: 'Jebel Ali',
        destinationName: 'Mundra',
      },
    ])
    .returning({ id: schema.shipments.id });
  reeferId = reefer!.id;
  await rawDb(db)
    .insert(schema.shipmentEvents)
    .values({
      tenantId: t.id,
      shipmentId: reefer!.id,
      kind: 'stage_changed',
      title: 'Departed Santos',
      actorType: 'system',
      occurredAt: new Date('2026-10-17T12:00:00Z'),
    });
});

describe('the Customer Service Officer (02 §3.9)', () => {
  it('a status question: drafted from the customer’s own shipment, as an approval to the same number', async () => {
    const id = await whatsapp('+971501112233', 'Hi, where is my reefer container from Santos?');
    const outcome = await answerWhatsApp(deps(), { messageId: id });
    expect(outcome).toMatchObject({ kind: 'drafted', reason: null });
    if (outcome.kind !== 'drafted') return;
    const { approval, message } = await approvalOf(outcome.approvalId);
    expect(approval).toMatchObject({
      kind: 'send_whatsapp',
      status: 'pending',
      crewRoleKey: 'customer_service_officer',
    });
    expect(message.to).toBe('+971501112233');
    expect(message.body).toContain('KCS-10301');
    expect(message.body).toMatch(/2 November/);
    const [stored] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(stored).toMatchObject({ conversationState: 'open' });
    expect(stored!.organizationId).not.toBeNull();
  });

  it('in Arabic, answered in Arabic', async () => {
    const id = await whatsapp('+971501114455', 'السلام عليكم، متى توصل حاوية سانتوس؟');
    const outcome = await answerWhatsApp(deps(), { messageId: id });
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    const { message } = await approvalOf(outcome.approvalId);
    expect(message.language).toBe('ar');
    expect(message.body).toMatch(/[؀-ۿ]/);
    expect(message.body).toContain('KCS-10301');
  });

  it('an unknown number asking about a shipment gets no data and a person takes over', async () => {
    const id = await whatsapp('+971559998877', 'Where is my container KCS-10301?');
    const outcome = await answerWhatsApp(deps(), { messageId: id });
    expect(outcome.kind).toBe('handover');
    if (outcome.kind !== 'handover') return;
    const { message } = await approvalOf(outcome.approvalId);
    expect(message.body).not.toMatch(/Santos|November|transit/i);
    expect(notified.some((n) => n.includes('needs you'))).toBe(true);
    const [stored] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(stored!.conversationState).toBe('needs_review');
  });

  it('someone else’s shipment is refused and handed over', async () => {
    const id = await whatsapp(
      '+971501112233',
      'And the Gulf Steel shipment KCS-10342 to Mundra?',
      new Date(received.getTime() + 60 * 60_000),
    );
    const outcome = await answerWhatsApp(deps(new Date(received.getTime() + 61 * 60_000)), { messageId: id });
    expect(outcome.kind).toBe('handover');
    if (outcome.kind !== 'handover') return;
    const { message } = await approvalOf(outcome.approvalId);
    expect(message.body).not.toContain('Mundra');
  });

  it('a burst of messages is answered once, by the last one’s job, after 20 seconds of quiet', async () => {
    const at = new Date(received.getTime() + 2 * 3_600_000);
    const first = await whatsapp('+971501114455', 'Hello', at);
    const second = await whatsapp(
      '+971501114455',
      'what time does your office close today?',
      new Date(at.getTime() + 5_000),
    );
    expect(await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: first })).toEqual({
      kind: 'not_latest',
    });
    expect(await answerWhatsApp(deps(new Date(at.getTime() + 10_000)), { messageId: second })).toEqual({
      kind: 'too_soon',
      waitSeconds: 15,
    });
    const outcome = await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: second });
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    expect((await approvalOf(outcome.approvalId)).message.body).toContain('18:00');
  });

  it('a price request reaches the Pricing Officer, with a holding reply to approve', async () => {
    const at = new Date(received.getTime() + 3 * 3_600_000);
    const id = await whatsapp(
      '+971501112233',
      'How much for another 40HC reefer from Santos to Jebel Ali next month?',
      at,
    );
    const outcome = await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: id });
    expect(outcome).toMatchObject({ kind: 'pricing', reason: null });
    expect(queued).toContain('quote.price');
  });

  it('"stop" opts the contact out, and nothing is drafted', async () => {
    const at = new Date(received.getTime() + 4 * 3_600_000);
    const id = await whatsapp('+971501114455', 'STOP', at);
    expect(await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: id })).toEqual({
      kind: 'opted_out',
    });
    const [contact] = await rawDb(db)
      .select()
      .from(schema.contacts)
      // This tenant's contact: the demo seed (run by other packages' tests at the same time) has one too.
      .where(and(eq(schema.contacts.tenantId, t.id), eq(schema.contacts.name, 'Mariam Haddad')));
    expect(contact!.optedOutAt).not.toBeNull();
  });

  it('a copy of their own invoice is attached by code, with code’s words', async () => {
    const [file] = await rawDb(db)
      .insert(schema.files)
      .values({
        tenantId: t.id,
        storageKey: `${t.id}/docs/${newTraceId()}.pdf`,
        filename: 'KCS-10301 invoice.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100,
        sha256: newTraceId(),
        source: 'upload',
      })
      .returning({ id: schema.files.id });
    await rawDb(db)
      .insert(schema.documents)
      .values({ tenantId: t.id, fileId: file!.id, shipmentId: reeferId, docType: 'customer_invoice' });
    const at = new Date(received.getTime() + 5 * 3_600_000);
    const id = await whatsapp(
      '+971501112233',
      'Can you send me a copy of the invoice for KCS-10301 please?',
      at,
    );
    const outcome = await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: id });
    expect(outcome).toMatchObject({ kind: 'drafted', reason: null });
    if (outcome.kind !== 'drafted') return;
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    expect(approval!.payload.message).toMatchObject({
      body: 'Here is the invoice for KCS-10301.',
      attachments: [{ fileId: file!.id, filename: 'KCS-10301 invoice.pdf' }],
    });
  });

  it('a photo on its own is thanked for in code’s words, without asking the AI', async () => {
    const at = new Date(received.getTime() + 6 * 3_600_000);
    const id = await whatsapp('+971501112233', '', at, { filename: 'IMG_2041.jpg', mimeType: 'image/jpeg' });
    const outcome = await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: id });
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    expect((await approvalOf(outcome.approvalId)).message.body).toMatch(/received your document/);
    const calls = await rawDb(db).select().from(schema.aiCalls).where(eq(schema.aiCalls.subjectId, id));
    expect(calls).toEqual([]);
  });

  it('a voice note goes to a person, with a draft asking the customer to type', async () => {
    const at = new Date(received.getTime() + 7 * 3_600_000);
    const id = await whatsapp('+971501112233', '', at, { filename: 'voice.ogg', mimeType: 'audio/ogg' });
    const outcome = await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: id });
    expect(outcome.kind).toBe('handover');
    if (outcome.kind !== 'handover') return;
    expect((await approvalOf(outcome.approvalId)).message.body).toMatch(/type your question/);
  });

  it('an out-of-scope question is refused politely and handed to a person (the M10 gate)', async () => {
    const at = new Date(received.getTime() + 8 * 3_600_000);
    const id = await whatsapp('+971501112233', 'Can you recommend a good lawyer for a visa problem?', at);
    const outcome = await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: id });
    expect(outcome).toMatchObject({ kind: 'handover' });
    if (outcome.kind !== 'handover') return;
    const { message } = await approvalOf(outcome.approvalId);
    expect(message.body).not.toMatch(/lawyer/i);
  });

  it('a number shared by contacts of two companies is nobody: no shipment data (review fix)', async () => {
    const [other] = await rawDb(db)
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Twin Traders',
        nameNormalized: 'twin traders',
        kind: 'customer',
        roles: ['customer'],
      })
      .returning({ id: schema.organizations.id });
    const horizon = await rawDb(db)
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(and(eq(schema.organizations.name, 'Horizon Foods'), eq(schema.organizations.tenantId, t.id)));
    await rawDb(db)
      .insert(schema.contacts)
      .values([
        { tenantId: t.id, organizationId: horizon[0]!.id, name: 'Shared Desk', phone: '04 222 3333' },
        { tenantId: t.id, organizationId: other!.id, name: 'Shared Desk', whatsappPhone: '+97142223333' },
      ]);
    expect(await conciergeRepo.senderByPhone(scope, '+97142223333')).toBeNull();
    // A local number on file matches the international one WhatsApp sends.
    expect((await conciergeRepo.senderByPhone(scope, '+971 50 111 2233'))?.contactName).toBe('Daniel Costa');
  });

  it('"stop" withdraws replies still waiting, and the executor would refuse that number', async () => {
    const at = new Date(received.getTime() + 9 * 3_600_000);
    const asked = await whatsapp('+971501112233', 'Is KCS-10301 still on time?', at);
    const drafted = await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: asked });
    expect(drafted.kind).toBe('drafted');
    if (drafted.kind !== 'drafted') return;
    const stop = await whatsapp('+971501112233', 'stop', new Date(at.getTime() + 60_000));
    expect(await answerWhatsApp(deps(new Date(at.getTime() + 90_000)), { messageId: stop })).toEqual({
      kind: 'opted_out',
    });
    expect((await approvalsRepo.getApproval(scope, drafted.approvalId))?.status).toBe('cancelled');
    expect(await conciergeRepo.optedOutAt(scope, '+971501112233')).not.toBeNull();
  });

  it('an answer to a quote on WhatsApp also reaches the Sales Coordinator (02 §3.8 edge case)', async () => {
    const horizon = await rawDb(db)
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(and(eq(schema.organizations.name, 'Horizon Foods'), eq(schema.organizations.tenantId, t.id)));
    await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-6001',
        customerId: horizon[0]!.id,
        status: 'sent',
        sentAt: new Date(received.getTime() - 2 * 86_400_000),
      });
    await rawDb(db)
      .update(schema.contacts)
      .set({ optedOutAt: null })
      .where(eq(schema.contacts.tenantId, t.id));
    const at = new Date(received.getTime() + 10 * 3_600_000);
    queued.length = 0;
    const id = await whatsapp(
      '+971501114455',
      'Go ahead with the quote Q-6001 please, book it for next week.',
      at,
    );
    const outcome = await answerWhatsApp(deps(new Date(at.getTime() + 30_000)), { messageId: id });
    expect(outcome.kind).toBe('handover');
    expect(queued).toContain('quotes.reply_received');
  });

  it('the status policy, unlocked and on: a known contact’s status question about their shipment is sent in code’s words', async () => {
    const [horizon] = await rawDb(db)
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(and(eq(schema.organizations.tenantId, t.id), eq(schema.organizations.name, 'Horizon Foods')));
    await rawDb(db)
      .insert(schema.contacts)
      .values({
        tenantId: t.id,
        organizationId: horizon!.id,
        name: 'Rui Alves',
        whatsappPhone: '+971501116677',
      });
    const id = await whatsapp('+971501116677', 'Good morning, any update on KCS-10301?');
    const executed: string[] = [];
    const policyRules: Rules = {
      ...rules,
      approvals: {
        ...rules.approvals,
        policies: {
          ...rules.approvals.policies,
          allowPolicyApprovals: true,
          'concierge.autoReplyStatus': true,
        },
      },
    };
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'customer_service_officer', enabled: true, mode: 'normal' })
      .onConflictDoUpdate({
        target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
        set: { mode: 'normal' },
      });
    const outcome = await answerWhatsApp(
      { ...deps(), rules: policyRules, execute: async (approvalId) => void executed.push(approvalId) },
      { messageId: id },
    );
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    expect(executed).toEqual([outcome.approvalId]);
    const { approval, message } = await approvalOf(outcome.approvalId);
    expect(approval).toMatchObject({ status: 'approved', decisionNote: 'policy:concierge.autoReplyStatus' });
    expect(message.body).toBe('KCS-10301 (Santos → Jebel Ali): in transit. ETA Monday 2 November.');
  });
});
