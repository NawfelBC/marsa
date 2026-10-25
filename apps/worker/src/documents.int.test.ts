import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { LlmError, promptRegistry, SpendCache, type AiRuntime, type LlmProvider } from '@marsa/ai';
import { fixedClock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import { connect, documentsRepo, forTenant, shipmentsRepo, systemContext, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import type { FileStorage, Notifier, StoredObject } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { checkDocumentsJob, documentExtractJob, WAITING_FOR_AI_DOC } from './jobs/documents';

// The Documentation Officer's queues (02 §3.2): an extracted file queues one cross-check per shipment;
// a switched-off crew member does nothing; the last retry of an AI outage says why the document waits.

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
const storage = new MemoryStorage();

const f = (value: unknown) => ({ value, confidence: 0.97, source: { quote: null, page: 1 } });
const party = (name: string) => ({ name: f(name), address: f(null), country: f(null) });

function ai(answers: Record<string, unknown>): AiRuntime {
  const provider = {
    id: 'scripted',
    supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
    generateStructured: async (req: { meta?: { promptKey: string } }) => {
      const answer = answers[req.meta?.promptKey ?? ''];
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

const packingList = {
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
};
const identified = {
  documents: [
    { docType: 'packing_list', pageStart: 1, pageEnd: 1, isDraft: false, title: null, confidence: 0.95 },
  ],
  notes: null,
};

async function setup(crewMode: 'normal' | 'off' = 'normal') {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Docs ${suffix}`, slug: `docs-${suffix}`, refPrefix: 'DOC' })
    .returning({ id: schema.tenants.id });
  await rawDb(db)
    .insert(schema.tenantCrew)
    .values({ tenantId: t!.id, roleKey: 'documentation_officer', enabled: true, mode: crewMode });
  const scope = forTenant(db, systemContext(t!.id, newTraceId(), 'documentation_officer'));
  const shipment = await shipmentsRepo.createShipment(scope, {
    mode: 'sea_fcl',
    direction: 'export',
    containers: [{ number: 'MSKU4821930', type: '40GP' }],
  });
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  doc.setTitle(suffix);
  const bytes = await doc.save();
  const key = `test/${t!.id}/${suffix}.pdf`;
  await storage.put(key, bytes, 'application/pdf');
  const [file] = await rawDb(db)
    .insert(schema.files)
    .values({
      tenantId: t!.id,
      storageKey: key,
      filename: 'packing-list.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      source: 'upload',
    })
    .returning({ id: schema.files.id });
  return { tenantId: t!.id, shipmentId: shipment.id, fileId: file!.id, scope };
}

const job = (name: JobName, data: Record<string, unknown>, retryCount = 0) =>
  ({
    id: newTraceId(),
    name,
    data: { ...data, traceId: newTraceId() },
    retryCount,
  }) as unknown as Job<unknown>;

function deps(answers: Record<string, unknown>, sent: Array<{ name: JobName; options: unknown }>) {
  return {
    db,
    ai: ai(answers),
    notifier,
    storage,
    clock,
    log,
    retryLimit: 5,
    send: async (name: JobName, _payload: Record<string, unknown>, options: unknown) => {
      sent.push({ name, options });
    },
  };
}

describe('document.extract and shipment.check_documents', () => {
  it('a read upload finds its shipment and queues one check for it', async () => {
    const { tenantId, shipmentId, fileId, scope } = await setup();
    const sent: Array<{ name: JobName; options: unknown }> = [];
    const answers = { 'document.identify_type': identified, 'document.extract.packing_list': packingList };
    await documentExtractJob(deps(answers, sent))(job('document.extract', { fileId, tenantId }));
    expect(sent).toEqual([
      {
        name: 'shipment.check_documents',
        options: { singletonKey: `check:${shipmentId}`, singletonSeconds: 20, startAfterSeconds: 5 },
      },
    ]);
    await checkDocumentsJob(deps(answers, sent))(job('shipment.check_documents', { shipmentId, tenantId }));
    // One document and the shipment record agree on the container.
    const rows = await documentsRepo.crossCheckRows(scope, shipmentId);
    expect(rows.map((r) => [r.field, r.result])).toEqual([['containers', 'pass']]);
  });

  it('does nothing while the Documentation Officer is switched off', async () => {
    const { tenantId, fileId, scope } = await setup('off');
    const sent: Array<{ name: JobName; options: unknown }> = [];
    await documentExtractJob(deps({}, sent))(job('document.extract', { fileId, tenantId }));
    expect(await documentsRepo.documentsOfFile(scope, fileId)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('after the last retry of an outage the document says it waits for AI', async () => {
    const { tenantId, fileId, scope } = await setup();
    const sent: Array<{ name: JobName; options: unknown }> = [];
    const answers = {
      'document.identify_type': identified,
      'document.extract.packing_list': new LlmError('provider_error', 'Gemini 503', true),
    };
    const run = documentExtractJob(deps(answers, sent));
    await expect(run(job('document.extract', { fileId, tenantId }, 5))).rejects.toThrow();
    const [doc] = await documentsRepo.documentsOfFile(scope, fileId);
    expect(doc).toMatchObject({ status: 'failed', failureReason: WAITING_FOR_AI_DOC });
  });
});
