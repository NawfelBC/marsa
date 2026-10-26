import {
  LlmError,
  promptRegistry,
  SpendCache,
  type AiRuntime,
  type LlmProvider,
  type LlmResult,
  type StructuredRequest,
} from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, forTenant, inboxRepo, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiUnavailable, processMessage } from './process-message';

// The Operations Coordinator pipeline (02 §3.1 steps 2–8 and edge cases) with a scripted AI provider:
// code links from references and threads, the AI classifies and suggests, uncertain links go to a person.

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T05:46:00Z');
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };

type Answers = {
  classify?: Record<string, unknown> | LlmError;
  link?: Record<string, unknown> | LlmError;
};

const classification = (over: Record<string, unknown> = {}) => ({
  classification: 'shipment_update',
  confidence: 0.95,
  language: 'en',
  isAutoReply: false,
  urgency: 'normal',
  references: [],
  summary: 'Shipment update from the partner.',
  notes: null,
  ...over,
});

/** Answers per prompt key; counts calls so tests can assert the AI was (not) asked. */
function provider(answers: Answers) {
  const calls: string[] = [];
  const p: LlmProvider = {
    id: 'scripted',
    supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
    async generateStructured(req: StructuredRequest<unknown>): Promise<LlmResult<unknown>> {
      const key = req.meta?.promptKey ?? '';
      calls.push(key);
      const step = key === 'message.classify' ? answers.classify : answers.link;
      if (step instanceof LlmError) throw step;
      if (!step) throw new LlmError('provider_error', `no scripted answer for ${key}`, false);
      return {
        data: step,
        rawText: JSON.stringify(step),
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
  return { p, calls };
}

function runtime(p: LlmProvider): AiRuntime {
  return {
    db,
    providers: { resolve: (tier) => ({ provider: p, model: 'fake:scripted', tier }) },
    registry: promptRegistry(),
    pricing: {},
    now: () => now,
    sleep: async () => undefined,
    spendCache: new SpendCache(0),
  };
}

let t: TestTenant;
let connectionId: string;
let partnerId: string;
let s1: string;
let s2: string;
let s3: string;

async function shipment(ref: string, refs: string[], customerId: string | null) {
  const [row] = await rawDb(db)
    .insert(schema.shipments)
    .values({
      tenantId: t.id,
      ref,
      mode: 'sea_fcl',
      direction: 'import',
      stage: 'in_transit',
      customerId,
      refsNormalized: refs,
      updatedAt: now,
    })
    .returning({ id: schema.shipments.id });
  return row!.id;
}

beforeAll(async () => {
  t = await createTestTenant(db);
  await rawDb(db).update(schema.tenants).set({ refPrefix: 'KCS' }).where(eq(schema.tenants.id, t.id));
  const [c] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' })
    .returning({ id: schema.connections.id });
  connectionId = c!.id;
  const [org] = await rawDb(db)
    .insert(schema.organizations)
    .values({
      tenantId: t.id,
      name: 'Bluewave Logistics',
      nameNormalized: 'bluewave logistics',
      kind: 'partner_agent',
      emailDomains: ['bluewave-logistics.in'],
    })
    .returning({ id: schema.organizations.id });
  partnerId = org!.id;
  s1 = await shipment('KCS-10318', ['KCS10318', 'MSCU6612083', 'BKG254781903'], partnerId);
  s2 = await shipment('KCS-10342', ['KCS10342', 'MEDU7724519', '254781903'], partnerId);
  s3 = await shipment('KCS-10377', ['KCS10377', '254781903'], null);
});

async function receive(over: Partial<inboxRepo.InboundMessageInput> = {}) {
  const { id } = await inboxRepo.storeInbound(t.scope, {
    connectionId,
    mailboxId: null,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: `<${newTraceId()}@bluewave.test>`,
    threadExternalId: null,
    fromAddress: 'sana@bluewave-logistics.in',
    fromName: 'Sana Iyer',
    to: ['ops@kcs.test'],
    cc: [],
    subject: 'Update',
    bodyText: 'Hello team, see below.',
    bodyHtmlSanitized: null,
    receivedAt: now,
    headers: {},
    rawStorageKey: null,
    ...over,
  });
  return id;
}

async function run(messageId: string, answers: Answers) {
  const { p, calls } = provider(answers);
  const scope = forTenant(db, systemContext(t.id, newTraceId(), 'operations_coordinator'));
  const outcome = await processMessage(
    { scope, ai: runtime(p), notifier, rules: DEFAULT_RULES, now },
    messageId,
  );
  const [message] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, messageId));
  return { outcome, calls, message: message! };
}

const events = (messageId: string) =>
  rawDb(db).select().from(schema.shipmentEvents).where(eq(schema.shipmentEvents.messageId, messageId));

describe('reference and thread links (steps 4–5)', () => {
  it('links by the tenant ref, writes the timeline, and is safe to run twice', async () => {
    const id = await receive({ subject: 'Re: KCS-10318 arrival notice' });
    const { outcome, message, calls } = await run(id, { classify: classification() });
    expect(outcome).toMatchObject({
      kind: 'processed',
      status: 'processed',
      shipmentId: s1,
      method: 'reference_match',
    });
    expect(message).toMatchObject({
      status: 'processed',
      shipmentId: s1,
      linkMethod: 'reference_match',
      linkConfidence: 0.97,
      organizationId: partnerId,
      classification: 'shipment_update',
      language: 'en',
    });
    expect(calls).toEqual(['message.classify']);
    expect((await events(id)).map((e) => [e.shipmentId, e.kind])).toEqual([[s1, 'email_linked']]);
    expect((await run(id, { classify: classification() })).outcome).toEqual({
      kind: 'skipped',
      reason: 'already_processed',
    });
  });

  it('reads containers (with the check digit) and Arabic-Indic digits (edge case 5)', async () => {
    const id = await receive({ subject: 'الحاوية MSCU٦٦١٢٠٨٣ وصلت' });
    expect((await run(id, { classify: classification({ language: 'ar' }) })).message).toMatchObject({
      shipmentId: s1,
      language: 'ar',
    });
  });

  it('inherits the thread, unless a new strong reference names another shipment (edge case 3)', async () => {
    const thread = `conv-${newTraceId()}`;
    const first = await receive({ threadExternalId: thread, subject: 'KCS-10318 docs' });
    await run(first, { classify: classification() });
    const reply = await receive({
      threadExternalId: thread,
      subject: 'Re: docs',
      bodyText: 'Thanks, noted.',
    });
    expect((await run(reply, { classify: classification() })).message).toMatchObject({
      shipmentId: s1,
      linkMethod: 'thread',
      linkConfidence: 0.98,
    });
    const moved = await receive({
      threadExternalId: thread,
      subject: 'Re: KCS-10318 docs',
      bodyText: 'New booking for this customer: KCS-10342 departs Friday.',
    });
    const { message } = await run(moved, { classify: classification() });
    // The subject keeps the old reference; the new text names the new booking, which wins (B52).
    expect(message.shipmentId).toBe(s2);
    const forwarded = await receive({
      threadExternalId: thread,
      subject: 'Fwd: docs',
      bodyText: 'Please file under B/L MEDU7724519.',
    });
    // A strong reference to another shipment wins over the thread.
    expect((await run(forwarded, { classify: classification() })).message).toMatchObject({
      shipmentId: s2,
      linkMethod: 'reference_match',
    });
  });

  it('two shipments at the same strength go to a person with a link approval', async () => {
    const id = await receive({ subject: 'Booking 254781903 confirmed', bodyText: 'Booking no: 254781903' });
    const { outcome, message } = await run(id, { classify: classification({ classification: 'booking' }) });
    expect(message).toMatchObject({ status: 'needs_review', shipmentId: null });
    expect(outcome).toMatchObject({ kind: 'processed', status: 'needs_review' });
    if (outcome.kind !== 'processed') return;
    const approval = await approvalsRepo.getApproval(t.scope, outcome.approvalId!);
    expect(approval).toMatchObject({ kind: 'link_message', crewRoleKey: 'operations_coordinator' });
    expect((approval!.payload.candidateShipmentIds as string[]).sort()).toEqual([s2, s3].sort());
  });

  it('notes the other shipment when an email names two (edge case 2)', async () => {
    const id = await receive({ subject: 'KCS-10342 and container MSCU6612083' });
    await run(id, { classify: classification() });
    expect((await events(id)).map((e) => [e.shipmentId, e.kind]).sort()).toEqual(
      [
        [s2, 'email_linked'],
        [s1, 'also_mentioned'],
      ].sort(),
    );
  });

  it('never matches a container with a wrong check digit (edge case 6)', async () => {
    const id = await receive({ subject: 'Container MSCU 6612084 delayed' });
    const { message } = await run(id, {
      classify: classification(),
      link: { shipmentId: null, confidence: 0.2, reason: 'No candidate matches' },
    });
    expect(message.linkMethod).not.toBe('reference_match');
  });
});

describe('ignore rules (step 2)', () => {
  it.each([
    ['an out-of-office reply', { headers: { 'Auto-Submitted': 'auto-replied' } }, 'auto_reply'],
    [
      'a newsletter',
      { headers: { 'List-Unsubscribe': '<mailto:x@y>' }, subject: 'Our new rates' },
      'newsletter',
    ],
  ] as const)('ignores %s without asking the AI', async (_name, over, reason) => {
    const id = await receive(over as Partial<inboxRepo.InboundMessageInput>);
    const { outcome, calls, message } = await run(id, {});
    expect(outcome).toMatchObject({ kind: 'ignored', reason });
    expect(calls).toEqual([]);
    expect(message).toMatchObject({ status: 'ignored', ignoredReason: reason });
  });

  it('ignores what Marsa itself sent, but keeps the deterministic link (rule 2)', async () => {
    const internetMessageId = `<${newTraceId()}@marsa.test>`;
    await rawDb(db).insert(schema.messages).values({
      tenantId: t.id,
      connectionId,
      channel: 'email',
      direction: 'outbound',
      externalId: newTraceId(),
      internetMessageId,
    });
    const id = await receive({ internetMessageId, subject: 'KCS-10342 chase' });
    const { outcome, message } = await run(id, {});
    expect(outcome).toMatchObject({ kind: 'ignored', reason: 'sent_by_marsa', shipmentId: s2 });
    expect(message.shipmentId).toBe(s2);
  });
});

describe('classification and the AI link fallback (steps 6–7)', () => {
  it('links by AI when it is sure, among the shortlist code picked', async () => {
    const id = await receive({ subject: 'Where is our cargo?', bodyText: 'Any news on the Mumbai boxes?' });
    const { message, calls } = await run(id, {
      classify: classification({ classification: 'customer_query' }),
      link: { shipmentId: s2, confidence: 0.92, reason: 'Same customer, Mumbai origin' },
    });
    expect(calls).toEqual(['message.classify', 'message.link_shipment']);
    expect(message).toMatchObject({ status: 'processed', shipmentId: s2, linkMethod: 'ai' });
  });

  it('asks a person when the AI is unsure, with its suggestion first among three', async () => {
    const id = await receive({ subject: 'Status?', bodyText: 'Any update please' });
    const { outcome, message } = await run(id, {
      classify: classification({ classification: 'customer_query' }),
      link: { shipmentId: s1, confidence: 0.7, reason: 'Probably the oldest open one' },
    });
    expect(message).toMatchObject({ status: 'needs_review', shipmentId: null });
    if (outcome.kind !== 'processed') throw new Error('expected processed');
    const approval = await approvalsRepo.getApproval(t.scope, outcome.approvalId!);
    const candidates = approval!.payload.candidateShipmentIds as string[];
    expect(candidates[0]).toBe(s1);
    expect(candidates.length).toBeLessThanOrEqual(3);
    expect(approval!.payload.chosenShipmentId).toBe(s1);
  });

  it('a link outside the shortlist is never written (post-check)', async () => {
    const id = await receive({ subject: 'Status??', bodyText: 'Hello?' });
    const { message } = await run(id, {
      classify: classification({ classification: 'customer_query' }),
      link: { shipmentId: '0b6f2a1e-4c3d-4e5f-9a8b-7c6d5e4f3a2b', confidence: 0.99, reason: 'invented' },
    });
    expect(message.shipmentId).toBeNull();
  });

  it('an unsure classification becomes "other" and goes to a person', async () => {
    const id = await receive({ subject: 'hmm' });
    const { message } = await run(id, { classify: classification({ confidence: 0.5 }) });
    expect(message).toMatchObject({ classification: 'other', status: 'needs_review' });
  });

  it('an unknown sender asking for a price becomes a customer to review (edge case 12)', async () => {
    const id = await receive({
      fromAddress: 'buyer@newco-trading.ae',
      fromName: 'Newco Trading',
      subject: 'Rates please',
      bodyText: 'Please quote 2x40HC Jebel Ali to Hamburg.',
    });
    const { outcome, message } = await run(id, {
      classify: classification({ classification: 'quote_request' }),
    });
    const [org] = await rawDb(db)
      .select()
      .from(schema.organizations)
      .where(
        and(eq(schema.organizations.tenantId, t.id), eq(schema.organizations.id, message.organizationId!)),
      );
    expect(org).toMatchObject({
      kind: 'customer',
      tags: ['needs_review'],
      emails: ['buyer@newco-trading.ae'],
    });
    expect(outcome).toMatchObject({ downstream: [{ job: 'quote.price', payload: { messageId: id } }] });
  });

  it('a free-mail sender is never matched by domain (edge case 7)', async () => {
    const id = await receive({ fromAddress: 'someone@gmail.com', subject: 'KCS-10318' });
    expect((await run(id, { classify: classification() })).message.organizationId).toBeNull();
  });

  it('an AI outage leaves the message new for the retry, and loses nothing (edge case 13)', async () => {
    const id = await receive({ subject: 'KCS-10318 update' });
    const { p } = provider({ classify: new LlmError('provider_error', 'Gemini 503', true) });
    const scope = forTenant(db, systemContext(t.id, newTraceId(), 'operations_coordinator'));
    await expect(
      processMessage({ scope, ai: runtime(p), notifier, rules: DEFAULT_RULES, now }, id),
    ).rejects.toBeInstanceOf(AiUnavailable);
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(m!.status).toBe('new');
    // The next attempt, with the AI back, processes it normally.
    expect((await run(id, { classify: classification() })).message.status).toBe('processed');
  });

  it('queues document reading for real attachments only', async () => {
    const id = await receive({ subject: 'KCS-10342 docs' });
    for (const [filename, mimeType, sizeBytes] of [
      ['packing-list.pdf', 'application/pdf', 120_000],
      ['image001.png', 'image/png', 4_000],
    ] as const) {
      await inboxRepo.attachFile(t.scope, {
        messageId: id,
        storageKey: `t/${newTraceId()}`,
        filename,
        mimeType,
        sizeBytes,
        sha256: 'c'.repeat(64),
        source: 'email_attachment',
      });
    }
    const { outcome } = await run(id, {
      classify: classification({ classification: 'document_submission' }),
    });
    expect(outcome).toMatchObject({ downstream: [{ job: 'document.extract' }] });
  });
});

describe('review fixes (B52)', () => {
  it('an AI pick among other customers’ shipments is only a suggestion', async () => {
    const id = await receive({
      fromAddress: 'someone@unknown-co.test',
      fromName: 'Unknown',
      subject: 'Status?',
      bodyText: 'Any news?',
    });
    const { outcome, message } = await run(id, {
      classify: classification({ classification: 'customer_query' }),
      link: { shipmentId: s2, confidence: 0.95, reason: 'Looks similar' },
    });
    expect(message).toMatchObject({ status: 'needs_review', shipmentId: null });
    if (outcome.kind !== 'processed') throw new Error('expected processed');
    const approval = await approvalsRepo.getApproval(t.scope, outcome.approvalId!);
    expect(approval!.payload.chosenShipmentId).toBe(s2);
  });

  it('an unsure "automatic reply" does not hide the email', async () => {
    const id = await receive({
      subject: 'Re: arrival',
      bodyText: 'This is not an automatic reply, we need the DO today!',
    });
    const { message } = await run(id, { classify: classification({ isAutoReply: true, confidence: 0.5 }) });
    expect(message.status).toBe('needs_review');
  });

  it('ignores delivery failures and copies of Marsa’s own emails without asking the AI', async () => {
    const ndr = await receive({ fromAddress: 'mailer-daemon@kcs.test', subject: 'Undeliverable: KCS-10318' });
    const own = await receive({ headers: { 'x-marsa-approval-id': 'appr:0' }, subject: 'Chase KCS-10342' });
    const a = await run(ndr, {});
    const b = await run(own, {});
    expect(a.outcome).toMatchObject({ kind: 'ignored', reason: 'delivery_failure' });
    expect(a.message.classification).toBe('other');
    expect(b.outcome).toMatchObject({ kind: 'ignored', reason: 'sent_by_marsa', shipmentId: s2 });
    expect([...a.calls, ...b.calls]).toEqual([]);
  });

  it('a bounce fails the approval whose email came back (02 §3.3 edge case: a chase bounced)', async () => {
    const { id: approvalId } = await approvalsRepo.createApproval(
      t.scope,
      {
        crewRoleKey: 'shipment_controller',
        kind: 'send_chase',
        title: 'Chase: commercial invoice missing',
        payload: {
          requirementId: crypto.randomUUID(),
          message: {
            channel: 'email',
            to: [{ email: 'chen@ningbo.test', name: 'Ms. Chen' }],
            subject: 'KCS-10318',
            body: 'Dear Ms. Chen',
          },
        },
        idempotencyKey: `send_chase:${newTraceId()}`,
      },
      { rules: DEFAULT_RULES, now },
    );
    await rawDb(db)
      .update(schema.approvals)
      .set({ status: 'executed', decidedBy: t.owner.id })
      .where(eq(schema.approvals.id, approvalId));
    const [sent] = await rawDb(db)
      .insert(schema.messages)
      .values({
        tenantId: t.id,
        connectionId,
        channel: 'email',
        direction: 'outbound',
        externalId: newTraceId(),
        internetMessageId: '<chase-10318@kcs.test>',
        to: ['chen@ningbo.test'],
        subject: 'KCS-10318',
        sentAt: now,
      })
      .returning({ id: schema.messages.id });
    await rawDb(db)
      .insert(schema.outboundMessages)
      .values({
        tenantId: t.id,
        approvalId,
        messageId: sent!.id,
        channel: 'email',
        adapter: 'email/demo',
        status: 'sent',
        sentAt: now,
      });
    const ndr = await receive({
      fromAddress: 'postmaster@kcs.test',
      subject: 'Undeliverable: KCS-10318',
      bodyText:
        "Your message to chen@ningbo.test couldn't be delivered.\nThe email address couldn't be found.\n\nMessage-ID: <chase-10318@kcs.test>",
    });
    const r = await run(ndr, {});
    expect(r.outcome).toMatchObject({ kind: 'ignored', reason: 'delivery_failure' });
    expect(await approvalsRepo.getApproval(t.scope, approvalId)).toMatchObject({
      status: 'failed',
      executionError: expect.stringContaining("couldn't be found"),
    });
  });

  it('an unsure classification goes to a person even when a reference placed it', async () => {
    const id = await receive({ subject: 'KCS-10318' });
    const { message } = await run(id, { classify: classification({ confidence: 0.4 }) });
    expect(message).toMatchObject({ status: 'needs_review', shipmentId: s1, classification: 'other' });
  });

  it('a person who linked the email while the AI worked keeps the link', async () => {
    const id = await receive({ subject: 'Slow AI', bodyText: 'Where is our cargo?' });
    const slow = provider({
      classify: classification({ classification: 'customer_query' }),
      link: { shipmentId: null, confidence: 0.1, reason: '' },
    });
    const p = {
      ...slow.p,
      generateStructured: async (req: StructuredRequest<unknown>) => {
        await inboxRepo.linkManually(t.scope, { messageId: id, shipmentId: s2, userId: t.owner.id, now });
        return slow.p.generateStructured(req);
      },
    } as LlmProvider;
    const scope = forTenant(db, systemContext(t.id, newTraceId(), 'operations_coordinator'));
    const outcome = await processMessage({ scope, ai: runtime(p), notifier, rules: DEFAULT_RULES, now }, id);
    expect(outcome).toEqual({ kind: 'skipped', reason: 'already_processed' });
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(m).toMatchObject({ status: 'processed', shipmentId: s2, linkMethod: 'manual' });
  });
});
