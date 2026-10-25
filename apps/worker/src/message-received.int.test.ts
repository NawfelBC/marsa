import { Writable } from 'node:stream';
import { LlmError, promptRegistry, SpendCache, type AiRuntime, type LlmProvider } from '@marsa/ai';
import { fixedClock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import { connect, forTenant, inboxRepo, mailSyncRepo, systemContext, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { messageReceivedJob, WAITING_FOR_AI } from './jobs/message-received';

// message.received (02 §3.1): processes a stored message, marks "Waiting for AI" after the last retry,
// and queues only follow-up work whose queue exists.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
const clock = fixedClock(new Date('2026-10-27T05:46:00Z'));
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };

function ai(answer: unknown | LlmError): AiRuntime {
  const provider = {
    id: 'scripted',
    supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
    generateStructured: async () => {
      if (answer instanceof LlmError) throw answer;
      return {
        data: answer,
        rawText: JSON.stringify(answer),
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
    now: () => clock.now(),
    sleep: async () => undefined,
    spendCache: new SpendCache(0),
  };
}

async function setup() {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Msg ${suffix}`, slug: `msg-${suffix}`, refPrefix: 'MSG' })
    .returning({ id: schema.tenants.id });
  const [c] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t!.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: schema.connections.id });
  const scope = forTenant(db, systemContext(t!.id, newTraceId()));
  const { id } = await inboxRepo.storeInbound(scope, {
    connectionId: c!.id,
    mailboxId: null,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: null,
    threadExternalId: null,
    fromAddress: 'buyer@example.ae',
    fromName: 'Buyer',
    to: [],
    cc: [],
    subject: 'Please quote',
    bodyText: 'Rates for 2x40HC Jebel Ali to Hamburg please.',
    bodyHtmlSanitized: null,
    receivedAt: clock.now(),
    headers: {},
    rawStorageKey: null,
  });
  return { tenantId: t!.id, messageId: id };
}

const job = (tenantId: string, messageId: string, retryCount = 0) =>
  ({
    id: newTraceId(),
    name: 'message.received',
    data: { messageId, tenantId, traceId: newTraceId() },
    retryCount,
  }) as unknown as Job<unknown>;

describe('message.received', () => {
  it('processes the message and queues only follow-up work whose queue exists', async () => {
    const { tenantId, messageId } = await setup();
    const sent: JobName[] = [];
    const run = messageReceivedJob({
      db,
      ai: ai({
        classification: 'quote_request',
        confidence: 0.95,
        language: 'en',
        isAutoReply: false,
        urgency: 'normal',
        references: [],
        summary: 'Quote request for two containers to Hamburg.',
        notes: null,
      }),
      notifier,
      clock,
      log,
      retryLimit: 5,
      send: async (name) => void sent.push(name),
    });
    await run(job(tenantId, messageId));
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, messageId));
    expect(m).toMatchObject({ status: 'processed', classification: 'quote_request' });
    // quote.price arrives with the Pricing Officer (M8): nothing is queued to a queue that does not exist.
    expect(sent).toEqual([]);
  });

  it('after the last retry the message waits for AI, still new', async () => {
    const { tenantId, messageId } = await setup();
    const run = messageReceivedJob({
      db,
      ai: ai(new LlmError('provider_error', 'Gemini 503', true)),
      notifier,
      clock,
      log,
      retryLimit: 5,
      send: async () => undefined,
    });
    await expect(run(job(tenantId, messageId, 2))).rejects.toThrow();
    let [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, messageId));
    expect(m).toMatchObject({ status: 'new', processingError: null });
    await expect(run(job(tenantId, messageId, 5))).rejects.toThrow();
    [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, messageId));
    expect(m).toMatchObject({ status: 'new', processingError: WAITING_FOR_AI });
  });

  it('with the coordinator off, the email waits visibly; a failure that is not the AI is noted too', async () => {
    const { tenantId, messageId } = await setup();
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId, roleKey: 'operations_coordinator', enabled: true, mode: 'off' });
    const run = messageReceivedJob({
      db,
      ai: ai(new Error('unused')),
      notifier,
      clock,
      log,
      retryLimit: 5,
      send: async () => undefined,
    });
    await run(job(tenantId, messageId));
    let [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, messageId));
    expect(m).toMatchObject({ status: 'new', processingError: mailSyncRepo.CREW_OFF_NOTE });

    const other = await setup();
    const broken = messageReceivedJob({
      db,
      ai: ai(new LlmError('schema_invalid', 'nope', false)),
      notifier,
      clock,
      log,
      retryLimit: 0,
      send: async () => {
        throw new Error('queue down');
      },
    });
    // The classification fails for good (not retryable): needs review, never stuck as `new`.
    await broken(job(other.tenantId, other.messageId));
    [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, other.messageId));
    expect(m!.status).toBe('needs_review');
  });
});
