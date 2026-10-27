import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { LlmError, promptRegistry, SpendCache, type AiRuntime, type LlmProvider } from '@marsa/ai';
import { fixedClock } from '@marsa/core/clock';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  connect,
  forTenant,
  inboxRepo,
  organizationsRepo,
  shipmentsRepo,
  systemContext,
  type Db,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, type TestTenant } from '@marsa/db/testing';
import { scanRequirements } from '@marsa/crew';
import type { Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import type { JobName } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import { and, eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approvalExecuteJob } from './jobs/approval-execute';
import { documentExtractJob } from './jobs/documents';
import { messageReceivedJob } from './jobs/message-received';

// A chase answered with the document, end to end through the real jobs (02 §3.3 → §3.1 → §3.2): the
// Shipment Controller drafts a chase for two missing papers, a person approves it, the executor sends
// it; the shipper replies in the thread with one of them attached, without any reference in the reply.
// The Operations Coordinator links the reply by its thread, the Documentation Officer reads the file,
// the requirement it satisfies becomes received, and the other paper is not chased again at once,
// because the chased contact just answered.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
// Tuesday 27 October 2026, 09:46 Dubai; the reply comes two hours later.
const sentAt = new Date('2026-10-27T05:46:00Z');
const repliedAt = new Date('2026-10-27T07:46:00Z');
const clock = fixedClock(sentAt);
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };
const storage = new FakeStorage();

const f = (value: unknown) => ({ value, confidence: 0.97, source: { quote: null, page: 1 } });
const party = (name: string | null) => ({ name: f(name), address: f(null), country: f(null) });

const answers: Record<string, unknown> = {
  // The AI drops the reference from the subject: code puts it back (chaseSubject).
  'chase.draft': {
    subject: 'Documents needed for your shipment',
    body: 'Dear Ms. Chen, our container MSCU6612083 arrives in Jebel Ali on Thursday 29 October. Could you send the signed commercial invoice and the packing list?',
    tone: 'polite',
    notes: null,
  },
  'message.classify': {
    classification: 'document_submission',
    confidence: 0.95,
    language: 'en',
    isAutoReply: false,
    urgency: 'normal',
    references: [],
    summary: 'The shipper sends the signed commercial invoice.',
    notes: null,
  },
  'document.identify_type': {
    documents: [
      {
        docType: 'commercial_invoice',
        pageStart: 1,
        pageEnd: 1,
        isDraft: false,
        title: null,
        confidence: 0.95,
      },
    ],
    notes: null,
  },
  'document.extract.commercial_invoice': {
    invoiceNumber: f('NHE-2026-0412'),
    invoiceDate: f(null),
    seller: party('Ningbo Hengda Export Co.'),
    buyer: party(null),
    consignee: party(null),
    notifyParty: party(null),
    vessel: f(null),
    portOfLoading: f(null),
    portOfDischarge: f(null),
    currency: f('USD'),
    incoterm: f(null),
    lines: [],
    subtotal: f(null),
    freight: f(null),
    insurance: f(null),
    total: f(null),
    packagesTotal: f(null),
    grossWeightKg: f(null),
    netWeightKg: f(null),
    notes: null,
  },
};

/** Answers per prompt key; any other prompt fails as a provider outage would. */
const asked: string[] = [];
const ai: AiRuntime = {
  db,
  providers: {
    resolve: (tier) => ({
      provider: {
        id: 'scripted',
        supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
        generateStructured: async (req: { meta?: { promptKey: string } }) => {
          const key = req.meta?.promptKey ?? '';
          asked.push(key);
          if (!(key in answers)) throw new LlmError('provider_error', `no scripted answer for ${key}`, false);
          return {
            data: answers[key],
            rawText: JSON.stringify(answers[key]),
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
      } as unknown as LlmProvider,
      model: 'fake:scripted',
      tier,
    }),
  },
  registry: promptRegistry(),
  pricing: {},
  now: () => clock.now(),
  sleep: async () => undefined,
  spendCache: new SpendCache(0),
};

const env = {
  APP_ENV: 'test' as const,
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  EMAIL_DEMO_FORWARD: false,
  SMTP_HOST: undefined,
  SMTP_PORT: 1025,
  SMTP_USER: undefined,
  SMTP_PASSWORD: undefined,
  MAIL_FROM: undefined,
};

const job = (name: JobName | 'approval.execute', data: Record<string, unknown>) =>
  ({
    id: newTraceId(),
    name,
    data: { ...data, traceId: newTraceId() },
    retryCount: 0,
  }) as unknown as Job<unknown>;

let t: TestTenant;
let controller: TenantDb;
let connectionId: string;
let shipmentId: string;
let invoiceReq: string;
let packingReq: string;

async function missing(docType: 'commercial_invoice' | 'packing_list', label: string) {
  const [r] = await rawDb(db)
    .insert(schema.documentRequirements)
    .values({ tenantId: t.id, shipmentId, docType, label, requiredForStage: 'customs', status: 'missing' })
    .returning({ id: schema.documentRequirements.id });
  return r!.id;
}

const requirement = async (id: string) =>
  (
    await rawDb(db).select().from(schema.documentRequirements).where(eq(schema.documentRequirements.id, id))
  )[0]!;

const scan = (now: Date) =>
  scanRequirements(
    { scope: controller, ai, notifier, rules: DEFAULT_RULES, now },
    { timeZone: 'Asia/Dubai', shipmentId },
  );

beforeAll(async () => {
  t = await createTestTenant(db, { isDemo: true, name: 'Bahar Freight Services' });
  await rawDb(db).update(schema.tenants).set({ refPrefix: 'KCS' }).where(eq(schema.tenants.id, t.id));
  const [c] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' })
    .returning({ id: schema.connections.id });
  connectionId = c!.id;
  controller = forTenant(db, systemContext(t.id, newTraceId(), 'shipment_controller'));
  const ningbo = await organizationsRepo.createOrganization(controller, {
    name: 'Ningbo Hengda Export Co.',
    kind: 'shipper',
    country: 'CN',
    emails: ['export@ningbohengda.example'],
  });
  await organizationsRepo.createContact(controller, {
    organizationId: ningbo.id,
    name: 'Chen Li',
    salutation: 'Ms. Chen',
    email: 'chen@ningbohengda.example',
    isPrimary: true,
  });
  const s = await shipmentsRepo.createShipment(controller, {
    ref: 'KCS-10318',
    mode: 'sea_fcl',
    direction: 'import',
    stage: 'in_transit',
    shipperId: ningbo.id,
    originCode: 'CNNGB',
    originName: 'Ningbo',
    destinationCode: 'AEJEA',
    destinationName: 'Jebel Ali',
    containers: [{ number: 'MSCU6612083', type: '40HC' }],
    etd: new Date('2026-10-12T04:00:00Z'),
    eta: new Date('2026-10-29T04:00:00Z'),
  });
  shipmentId = s.id;
  invoiceReq = await missing('commercial_invoice', 'Signed commercial invoice');
  packingReq = await missing('packing_list', 'Packing list');
});

describe('a chase answered with the missing document', () => {
  let chaseInternetId: string;

  it('the approved chase is sent on the shipment, its subject naming the shipment', async () => {
    const outcome = await scan(sentAt);
    expect(outcome.drafted).toHaveLength(1);
    const approvalId = outcome.drafted[0]!;
    const decided = await approvalsRepo.approveApproval(t.scope, {
      id: approvalId,
      user: { id: t.owner.id, name: 'Test Owner', role: 'owner', approvalLimitMinor: null },
      rules: DEFAULT_RULES,
      now: sentAt,
      timeZone: 'Asia/Dubai',
    });
    expect(decided.ok).toBe(true);
    await approvalExecuteJob({ db, env, storage, notifier, clock, log, retryLimit: 3 })(
      job('approval.execute', { approvalId, tenantId: t.id }),
    );
    expect(await approvalsRepo.getApproval(t.scope, approvalId)).toMatchObject({ status: 'executed' });

    const [sent] = await rawDb(db)
      .select()
      .from(schema.messages)
      .where(and(eq(schema.messages.tenantId, t.id), eq(schema.messages.direction, 'outbound')));
    expect(sent).toMatchObject({
      shipmentId,
      subject: 'KCS-10318: Documents needed for your shipment',
      to: ['chen@ningbohengda.example'],
    });
    expect(sent!.internetMessageId).toBeTruthy();
    chaseInternetId = sent!.internetMessageId!;
  });

  it('the reply in the thread is linked to the shipment and its attachment satisfies the requirement', async () => {
    clock.set(repliedAt);
    const pdf = await PDFDocument.create();
    pdf.addPage([200, 200]);
    const bytes = await pdf.save();
    const storageKey = `${t.id}/mail/${newTraceId()}.pdf`;
    await storage.put(storageKey, bytes, 'application/pdf');
    // No reference anywhere in the reply: only the thread ties it to KCS-10318.
    const reply = await inboxRepo.storeInbound(
      t.scopeFor(null),
      {
        connectionId,
        mailboxId: null,
        channel: 'email',
        externalId: newTraceId(),
        internetMessageId: `<${newTraceId()}@ningbohengda.example>`,
        threadExternalId: null,
        fromAddress: 'chen@ningbohengda.example',
        fromName: 'Chen Li',
        to: ['ops@bahar.example'],
        cc: [],
        subject: 'RE: Documents needed for your shipment',
        bodyText: 'Dear team, please find the signed invoice attached. The packing list follows tomorrow.',
        bodyHtmlSanitized: null,
        receivedAt: repliedAt,
        headers: { 'In-Reply-To': chaseInternetId, References: chaseInternetId },
        rawStorageKey: null,
      },
      [
        {
          storageKey,
          filename: 'Signed CI.pdf',
          mimeType: 'application/pdf',
          sizeBytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        },
      ],
    );

    const queued: Array<{ name: JobName; payload: Record<string, unknown> }> = [];
    const send = async (name: JobName, payload: Record<string, unknown>) =>
      void queued.push({ name, payload });
    await messageReceivedJob({ db, ai, notifier, clock, log, retryLimit: 5, send })(
      job('message.received', { messageId: reply.id, tenantId: t.id }),
    );
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, reply.id));
    expect(m).toMatchObject({ status: 'processed', shipmentId, linkMethod: 'thread' });
    // Code linked it: the AI was not asked which shipment it is about.
    expect(asked).not.toContain('message.link_shipment');
    const extract = queued.filter((q) => q.name === 'document.extract');
    expect(extract).toHaveLength(1);

    await documentExtractJob({ db, ai, notifier, storage, clock, log, retryLimit: 5, send: async () => {} })(
      job('document.extract', { fileId: extract[0]!.payload.fileId, tenantId: t.id }),
    );
    const invoice = await requirement(invoiceReq);
    expect(invoice.status).toBe('received');
    expect(invoice.documentId).toBeTruthy();
    expect((await requirement(packingReq)).status).toBe('missing');
    const events = await rawDb(db)
      .select()
      .from(schema.shipmentEvents)
      .where(
        and(
          eq(schema.shipmentEvents.shipmentId, shipmentId),
          eq(schema.shipmentEvents.kind, 'document_received'),
        ),
      );
    expect(events).toHaveLength(1);
  });

  it('the paper still missing is not chased again right after the contact answered', async () => {
    expect((await scan(new Date(repliedAt.getTime() + 3_600_000))).drafted).toEqual([]);
  });
});
