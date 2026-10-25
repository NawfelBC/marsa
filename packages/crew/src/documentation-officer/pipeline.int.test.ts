import { createHash } from 'node:crypto';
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
import {
  approvalsRepo,
  documentsRepo,
  forTenant,
  inboxRepo,
  shipmentsRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { FileStorage, Notifier, StoredObject } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiUnavailable } from '../operations-coordinator/process-message';
import { checkDocuments } from './check-documents';
import { extractFile, type DocumentationDeps } from './extract-file';

// The Documentation Officer's branches (02 §3.2 edge cases) with a scripted AI: files that cannot be
// read, AI failures, values read with low confidence, uploads that find their shipment by reference,
// a document for another shipment, and people accepting a difference or correcting a value.

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T05:46:00Z');
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };

class MemoryStorage implements FileStorage {
  readonly id = 'storage/memory';
  readonly objects = new Map<string, StoredObject>();
  async put(key: string, bytes: Uint8Array, contentType: string) {
    this.objects.set(key, { bytes, contentType });
  }
  async get(key: string) {
    return this.objects.get(key) ?? null;
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

type Answer = Record<string, unknown> | LlmError;
let answers: Record<string, Answer | Answer[]> = {};
const calls: string[] = [];

const provider = {
  id: 'scripted',
  supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
  async generateStructured(req: StructuredRequest<unknown>): Promise<LlmResult<unknown>> {
    const key = req.meta?.promptKey ?? '';
    calls.push(key);
    const scripted = answers[key];
    const step = Array.isArray(scripted) ? scripted.shift() : scripted;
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

const runtime: AiRuntime = {
  db,
  providers: { resolve: (tier) => ({ provider, model: 'fake:scripted', tier }) },
  registry: promptRegistry(),
  pricing: {},
  now: () => now,
  sleep: async () => undefined,
  spendCache: new SpendCache(0),
};

const f = (value: unknown, confidence = 0.97) => ({ value, confidence, source: { quote: null, page: 1 } });
const party = (name: string | null) => ({ name: f(name), address: f(null), country: f(null) });
const identify = (...documents: Array<[string, number, number, boolean?]>) => ({
  documents: documents.map(([docType, pageStart, pageEnd, isDraft]) => ({
    docType,
    pageStart,
    pageEnd,
    isDraft: isDraft ?? false,
    title: null,
    confidence: 0.96,
  })),
  notes: null,
});
const container = (number: string) => ({
  number: f(number),
  seal: f(null),
  type: f(null),
  packages: f(null),
  grossWeightKg: f(null),
  volumeCbm: f(null),
});
const bl = (over: Record<string, unknown> = {}) => ({
  blNumber: f('MEDU7724519'),
  blKind: f('master'),
  isDraft: f(true),
  carrier: f('MSC'),
  shipper: party('Gulf Steel Works LLC'),
  consignee: party('Mundra Pipe Traders Pvt Ltd'),
  notifyParty: party(null),
  vessel: f(null),
  voyage: f(null),
  portOfLoading: f(null),
  portOfDischarge: f(null),
  placeOfReceipt: f(null),
  placeOfDelivery: f(null),
  containers: [container('MSKU4821930')],
  packagesTotal: f(42),
  packageType: f('BUNDLES'),
  grossWeightKgTotal: f(18_400),
  volumeCbmTotal: f(null),
  goodsDescription: f(null),
  hsCodes: [],
  freightTerms: f('prepaid'),
  issueDate: f(null),
  onBoardDate: f(null),
  numberOfOriginals: f(null),
  notes: null,
  ...over,
});
const pl = (over: Record<string, unknown> = {}) => ({
  reference: f(null),
  date: f(null),
  shipper: party('Gulf Steel Works LLC'),
  consignee: party('Mundra Pipe Traders Pvt Ltd'),
  packages: [],
  totals: { packages: f(42), netWeightKg: f(null), grossWeightKg: f(18_040), volumeCbm: f(null) },
  containerNumbers: [f('MSKU4821930')],
  sealNumbers: [],
  portOfLoading: f(null),
  portOfDischarge: f(null),
  notes: null,
  ...over,
});

let t: TestTenant;
let scope: TenantDb;
let connectionId: string;
const storage = new MemoryStorage();
const deps = (): DocumentationDeps => ({ scope, ai: runtime, notifier, storage, rules: DEFAULT_RULES, now });

async function blankPdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 200]);
  // A different title per file keeps hashes apart, so files are not taken for duplicates.
  doc.setTitle(newTraceId());
  return doc.save({ useObjectStreams: false });
}

async function newShipment(containers: string[], over: Record<string, unknown> = {}) {
  return shipmentsRepo.createShipment(scope, {
    mode: 'sea_fcl',
    direction: 'export',
    containers: containers.map((number) => ({ number, type: '40GP' })),
    originCode: 'AEJEA',
    destinationCode: 'INMUN',
    etd: new Date('2026-11-20T10:00:00Z'),
    ...over,
  });
}

/** A file stored as ingestion stores it: from an email linked to the shipment, or an upload. */
async function file(bytes: Uint8Array, input: { shipmentId?: string | null; from?: string } = {}) {
  let messageId: string | null = null;
  if (input.shipmentId !== undefined) {
    const stored = await inboxRepo.storeInbound(scope, {
      connectionId,
      mailboxId: null,
      channel: 'email',
      externalId: newTraceId(),
      internetMessageId: `<${newTraceId()}@sender.example>`,
      threadExternalId: null,
      fromAddress: input.from ?? 'docs@sender.example',
      fromName: 'Sender',
      to: [],
      cc: [],
      subject: 'Documents',
      bodyText: 'Attached.',
      bodyHtmlSanitized: null,
      receivedAt: now,
      headers: {},
      rawStorageKey: null,
    });
    await inboxRepo.applyProcessing(scope, stored.id, {
      status: 'processed',
      shipmentId: input.shipmentId,
      linkMethod: input.shipmentId ? 'reference_match' : null,
    });
    messageId = stored.id;
  }
  const key = `test/${t.id}/${newTraceId()}.pdf`;
  await storage.put(key, bytes, 'application/pdf');
  const [row] = await rawDb(db)
    .insert(schema.files)
    .values({
      tenantId: t.id,
      storageKey: key,
      filename: 'documents.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      source: messageId ? 'email_attachment' : 'upload',
      messageId,
    })
    .returning({ id: schema.files.id });
  return row!.id;
}

beforeAll(async () => {
  t = await createTestTenant(db);
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'documentation_officer'));
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'ops@' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
});

describe('files that cannot be read (02 §3.2 step 1, edge case 10)', () => {
  it('a password-protected PDF fails with its reason and a request to resend is drafted', async () => {
    const s = await newShipment(['MSKU4821930']);
    const plain = new TextDecoder('latin1').decode(await blankPdf(1));
    const locked = Uint8Array.from(
      plain.replace('trailer\n<<', 'trailer\n<<\n/Encrypt << /Filter /Standard /V 1 /R 2 >>'),
      (c) => c.charCodeAt(0),
    );
    const fileId = await file(locked, { shipmentId: s.id, from: 'shipper@gulfsteel.example' });
    calls.length = 0;
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'encrypted' });
    expect(calls).toEqual([]);
    const [doc] = await documentsRepo.documentsOfFile(scope, fileId);
    expect(doc).toMatchObject({ status: 'failed', failureReason: 'The PDF is password-protected' });
    const [approval] = await rawDb(db)
      .select()
      .from(schema.approvals)
      .where(
        and(
          eq(schema.approvals.tenantId, t.id),
          eq(schema.approvals.idempotencyKey, `resend_file:${fileId}`),
        ),
      );
    expect(approval).toMatchObject({
      kind: 'send_email',
      crewRoleKey: 'documentation_officer',
      status: 'pending',
    });
    expect(JSON.stringify(approval!.payload)).toContain('shipper@gulfsteel.example');
    // Run again: still one document and one request.
    await extractFile(deps(), { fileId });
    expect(await documentsRepo.documentsOfFile(scope, fileId)).toHaveLength(1);
  });

  it('a file missing from storage fails without asking the AI', async () => {
    const fileId = await file(await blankPdf(1));
    storage.objects.clear();
    calls.length = 0;
    expect(await extractFile(deps(), { fileId })).toMatchObject({ kind: 'failed', reason: 'corrupt' });
    expect(calls).toEqual([]);
  });
});

describe('AI failures (edge case 13)', () => {
  it('an outage throws so the job retries, and nothing is half-written', async () => {
    const fileId = await file(await blankPdf(1));
    answers = { 'document.identify_type': new LlmError('rate_limited', 'busy', true) };
    await expect(extractFile(deps(), { fileId })).rejects.toBeInstanceOf(AiUnavailable);
    expect(await documentsRepo.documentsOfFile(scope, fileId)).toEqual([]);
  });

  it('an unusable answer fails the file with the AI call linked for the operator', async () => {
    const fileId = await file(await blankPdf(1));
    answers = { 'document.identify_type': new LlmError('safety_block', 'blocked', false) };
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'ai' });
    const [doc] = await documentsRepo.documentsOfFile(scope, fileId);
    expect(doc?.status).toBe('failed');
    expect(doc?.aiCallId).not.toBeNull();
  });

  it('an extraction outage leaves the document to be retried, and the retry finishes it', async () => {
    const s = await newShipment(['MSKU4821930']);
    const fileId = await file(await blankPdf(1), { shipmentId: s.id });
    answers = {
      'document.identify_type': identify(['packing_list', 1, 1]),
      'document.extract.packing_list': [
        new LlmError('timeout', 'slow', true),
        new LlmError('timeout', 'slow', true),
        new LlmError('timeout', 'slow', true),
        pl(),
      ],
    };
    await expect(extractFile(deps(), { fileId })).rejects.toBeInstanceOf(AiUnavailable);
    const [stuck] = await documentsRepo.documentsOfFile(scope, fileId);
    expect(stuck?.status).toBe('extracting');
    calls.length = 0;
    const retried = await extractFile(deps(), { fileId });
    expect(retried).toMatchObject({ kind: 'extracted', shipmentIds: [s.id] });
    // The retry did not identify the file again.
    expect(calls).toEqual(['document.extract.packing_list']);
  });
});

describe('confidence routing (06 §8.3)', () => {
  it('a value read below 0.60 sends the document to needs review', async () => {
    const s = await newShipment(['MSKU4821930']);
    const fileId = await file(await blankPdf(1), { shipmentId: s.id });
    answers = {
      'document.identify_type': identify(['packing_list', 1, 1]),
      'document.extract.packing_list': pl({
        totals: { packages: f(42), netWeightKg: f(null), grossWeightKg: f(18_040, 0.4), volumeCbm: f(null) },
      }),
    };
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome).toMatchObject({
      kind: 'extracted',
      documents: [{ docType: 'packing_list', status: 'needs_review' }],
    });
    // A person confirms the unclear value: the document is used in checks again.
    const [doc] = await documentsRepo.documentsOfFile(scope, fileId);
    await documentsRepo.correctField(scope, {
      documentId: doc!.id,
      path: 'totals.grossWeightKg',
      value: 18_040,
      userId: t.owner.id,
      now,
    });
    expect((await documentsRepo.getDocument(scope, doc!.id))?.status).toBe('extracted');
  });

  it('a document type identified below 0.60 is not read', async () => {
    const fileId = await file(await blankPdf(1));
    answers = {
      'document.identify_type': {
        documents: [
          { docType: 'packing_list', pageStart: 1, pageEnd: 1, isDraft: false, title: null, confidence: 0.4 },
        ],
        notes: null,
      },
    };
    calls.length = 0;
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome).toMatchObject({ kind: 'extracted', documents: [{ status: 'needs_review' }] });
    // Identification may escalate to the smart tier; nothing is extracted.
    expect(calls.every((c) => c === 'document.identify_type')).toBe(true);
  });

  it('types without an extraction schema count once identified', async () => {
    const fileId = await file(await blankPdf(2));
    answers = { 'document.identify_type': identify(['export_declaration', 1, 1], ['other', 2, 2]) };
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome).toMatchObject({
      kind: 'extracted',
      documents: [
        { docType: 'export_declaration', status: 'extracted' },
        { docType: 'other', status: 'extracted' },
      ],
    });
  });
});

describe('the shipment a document belongs to (steps 5–6)', () => {
  it('an upload with no email finds its shipment by the container it carries, and fills the B/L number', async () => {
    const s = await newShipment(['TCNU1234565']);
    const fileId = await file(await blankPdf(1));
    answers = {
      'document.identify_type': identify(['bill_of_lading', 1, 1, true]),
      'document.extract.bill_of_lading': bl({
        blNumber: f('ONEYJEA0001'),
        containers: [container('TCNU1234565')],
      }),
    };
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome).toMatchObject({ kind: 'extracted', shipmentIds: [s.id] });
    const after = await shipmentsRepo.getShipment(scope, s.id);
    expect(after?.mblNo).toBe('ONEYJEA0001');
    expect(after?.refsNormalized).toContain('ONEYJEA0001');
    const events = await shipmentsRepo.listShipmentEvents(scope, s.id);
    expect(events.map((e) => e.title)).toContain('Draft Bill of Lading received');
  });

  it('a document whose references point at another shipment fails the check with a relink hint (edge case 5)', async () => {
    const right = await newShipment(['CMAU1234564']);
    const wrong = await newShipment(['HLXU1234561']);
    const fileId = await file(await blankPdf(1), { shipmentId: wrong.id });
    answers = {
      'document.identify_type': identify(['packing_list', 1, 1]),
      'document.extract.packing_list': pl({ containerNumbers: [f('CMAU1234564')] }),
    };
    await extractFile(deps(), { fileId });
    await checkDocuments(deps(), wrong.id);
    const rows = await documentsRepo.crossCheckRows(scope, wrong.id);
    expect(rows.find((r) => r.field === 'shipment_reference')).toMatchObject({
      result: 'fail',
      message: `This document seems to belong to ${right.ref}`,
    });
  });
});

describe('people decide (02 §2.7, edge case 12)', () => {
  let shipmentId: string;
  let plId: string;

  beforeAll(async () => {
    const s = await newShipment(['MSKU4821930'], { etd: new Date('2026-10-28T10:00:00Z') });
    shipmentId = s.id;
    const fileId = await file(await blankPdf(2), { shipmentId, from: 'documentation@msc.example' });
    answers = {
      'document.identify_type': identify(['bill_of_lading', 1, 1, true], ['packing_list', 2, 2]),
      'document.extract.bill_of_lading': bl(),
      'document.extract.packing_list': pl(),
      'mismatch.draft_correction': new LlmError('provider_error', 'down', false),
    };
    await extractFile(deps(), { fileId });
    plId = (await documentsRepo.documentsOfFile(scope, fileId))[1]!.id;
  });

  it('a deadline within 48 hours blocks the shipment; the AI being down still gives a drafted request to the draft’s issuer', async () => {
    const outcome = await checkDocuments(deps(), shipmentId);
    expect(outcome).toMatchObject({ openFails: 1 });
    expect((await shipmentsRepo.getShipment(scope, shipmentId))?.statusFlag).toBe('blocked');
    const approval = await approvalsRepo.getApproval(
      scope,
      outcome.kind === 'checked' ? outcome.approvalId! : '',
    );
    expect(approval?.priority).toBe('urgent');
    const body = (approval!.payload.message as { body: string }).body;
    // Two documents disagree: no value is suggested; the draft's issuer is asked to confirm.
    expect(approval!.payload.message).toMatchObject({ to: [{ email: 'documentation@msc.example' }] });
    expect(body).toContain('the documents differ (Draft Bill of Lading: 18,400 kg; Packing list: 18,040 kg)');
  });

  it('marking the B/L as correct resolves the mismatch, keeps it resolved, and clears the flag', async () => {
    const open = (await documentsRepo.crossCheckRows(scope, shipmentId)).filter((r) => r.status === 'open');
    const user = t.owner.id;
    const resolved = await documentsRepo.acceptDifference(scope, {
      shipmentId,
      checkIds: open.map((r) => r.id),
      reason: 'The B/L weight includes dunnage',
      userId: user,
      now,
    });
    expect(resolved).toHaveLength(1);
    const outcome = await checkDocuments(deps(), shipmentId);
    expect(outcome).toMatchObject({ openFails: 0, approvalId: null });
    expect((await shipmentsRepo.getShipment(scope, shipmentId))?.statusFlag).toBe('ok');
    const weight = (await documentsRepo.crossCheckRows(scope, shipmentId)).find(
      (r) => r.field === 'gross_weight',
    );
    expect(weight).toMatchObject({ status: 'resolved', resolution: 'accepted_difference' });
    expect(weight?.details.acceptedReason).toBe('The B/L weight includes dunnage');
  });

  it('a person correcting a value re-checks with it and teaches the crew (memory example)', async () => {
    const corrected = await documentsRepo.correctField(scope, {
      documentId: plId,
      path: 'totals.grossWeightKg',
      value: 18_400,
      userId: t.owner.id,
      now,
    });
    expect(corrected).toMatchObject({ ok: true, shipmentId, before: 18_040 });
    await checkDocuments(deps(), shipmentId);
    const weight = (await documentsRepo.crossCheckRows(scope, shipmentId)).find(
      (r) => r.field === 'gross_weight',
    );
    expect(weight?.details.currentResult).toBe('pass');
    const memory = await rawDb(db)
      .select()
      .from(schema.memoryItems)
      .where(
        and(
          eq(schema.memoryItems.tenantId, t.id),
          eq(schema.memoryItems.promptKey, 'document.extract.packing_list'),
        ),
      );
    expect(memory.filter((x) => x.context.documentId === plId)).toHaveLength(1);
    expect(
      await documentsRepo.correctField(scope, {
        documentId: plId,
        path: 'totals.nope',
        value: 1,
        userId: t.owner.id,
        now,
      }),
    ).toEqual({ ok: false, code: 'invalid_path' });
  });
});
