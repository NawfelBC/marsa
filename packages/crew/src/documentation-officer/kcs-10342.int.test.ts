import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { evidenceQuotes } from '@marsa/core/xray';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  documentsRepo,
  forTenant,
  inboxRepo,
  organizationsRepo,
  shipmentsRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { FileStorage, Notifier, StoredObject } from '@marsa/integrations';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkDocuments } from './check-documents';
import { extractFile, type DocumentationDeps } from './extract-file';

// The M6 gate scenario (11-milestones M6, 09-demo §1.6): the shipper's multi-document PDF for KCS-10342
// is read with the recorded Gemini answers and checked by code: exactly one fail (gross weight, "Digits
// swapped on B/L") and 11 matches; then the carrier's corrected draft resolves it. Set MARSA_RECORD=1
// (with GEMINI_API_KEY) to record new answers.

const RECORD = process.env.MARSA_RECORD === '1';
// Live extraction takes about 25 seconds a document on the smart tier.
if (RECORD) vi.setConfig({ testTimeout: 600_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const pdf = (name: string) => new Uint8Array(readFileSync(`${FIXTURES}committed/kcs-10342/${name}`));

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

const runtime: AiRuntime = {
  db,
  providers: new ProviderSet(
    {
      // Recording goes through the fake provider, which asks Gemini and stores the answer.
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
let shipmentId: string;
let shipmentRef: string;
let connectionId: string;
const storage = new MemoryStorage();
const deps = (): DocumentationDeps => ({ scope, ai: runtime, notifier, storage, rules: DEFAULT_RULES, now });

/** An email from MSC on the shipment with one PDF attached, as ingestion stores it. */
async function emailWith(name: string, subject: string): Promise<{ messageId: string; fileId: string }> {
  const bytes = pdf(name);
  const stored = await inboxRepo.storeInbound(scope, {
    connectionId,
    mailboxId: null,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: `<${newTraceId()}@msc.example>`,
    threadExternalId: null,
    fromAddress: 'documentation.jea@msc.example',
    fromName: 'MSC Documentation',
    to: ['ops@kanzara.example'],
    cc: [],
    subject,
    bodyText: 'Please find the documents attached.',
    bodyHtmlSanitized: null,
    receivedAt: now,
    headers: {},
    rawStorageKey: null,
  });
  await inboxRepo.applyProcessing(scope, stored.id, {
    status: 'processed',
    shipmentId,
    linkMethod: 'reference_match',
  });
  const key = `test/${t.id}/${newTraceId()}/${name}`;
  await storage.put(key, bytes, 'application/pdf');
  const fileId = await inboxRepo.attachFile(scope, {
    messageId: stored.id,
    storageKey: key,
    filename: name,
    mimeType: 'application/pdf',
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    source: 'email_attachment',
  });
  return { messageId: stored.id, fileId };
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Bahar Freight Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'documentation_officer'));
  // A fixed prefix keeps the AI inputs (the shipment's references as hints) the same on every run, so the
  // recorded answers replay.
  await rawDb(db).update(schema.tenants).set({ refPrefix: 'KCS' }).where(eq(schema.tenants.id, t.id));
  const msc = await organizationsRepo.createOrganization(scope, {
    name: 'MSC Mediterranean Shipping Company',
    kind: 'carrier',
    emails: ['documentation.jea@msc.example'],
  });
  const shipper = await organizationsRepo.createOrganization(scope, {
    name: 'Gulf Steel Works LLC',
    kind: 'customer',
  });
  const consignee = await organizationsRepo.createOrganization(scope, {
    name: 'Mundra Pipe Traders Pvt Ltd',
    kind: 'consignee',
  });
  const shipment = await shipmentsRepo.createShipment(scope, {
    mode: 'sea_fcl',
    direction: 'export',
    stage: 'documents_pending',
    customerId: shipper.id,
    shipperId: shipper.id,
    consigneeId: consignee.id,
    carrierId: msc.id,
    originCode: 'AEJEA',
    originName: 'Jebel Ali',
    destinationCode: 'INMUN',
    destinationName: 'Mundra',
    bookingNo: 'MEDU8810342',
    containers: [{ number: 'MSKU4821930', type: '40GP', seal: '0094412' }],
    incoterm: 'CFR',
    etd: new Date('2026-10-30T14:00:00Z'),
    eta: new Date('2026-11-04T04:00:00Z'),
  });
  shipmentId = shipment.id;
  shipmentRef = shipment.ref;
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'ops@' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
});

describe('KCS-10342 from the generated PDFs (M6 gate)', () => {
  let firstFile: string;
  let blId: string;
  let approvalId: string;

  it('splits the shipper’s PDF into the draft B/L, the packing list and the invoice, and reads each', async () => {
    const { fileId } = await emailWith('documents.pdf', 'Draft B/L MEDU8810342 for approval');
    firstFile = fileId;
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome.kind).toBe('extracted');
    if (outcome.kind !== 'extracted') return;
    expect(outcome.documents.map((d) => [d.docType, d.status])).toEqual([
      ['bill_of_lading', 'extracted'],
      ['packing_list', 'extracted'],
      ['commercial_invoice', 'extracted'],
    ]);
    expect(outcome.shipmentIds).toEqual([shipmentId]);
    const docs = await documentsRepo.documentsOfFile(scope, fileId);
    blId = docs[0]!.id;
    expect(docs[0]).toMatchObject({ isDraft: true, pageStart: 1, pageEnd: 1 });
    // The text layer grounds the quotes: nothing was lowered for missing evidence.
    expect(docs.every((d) => (d.overallConfidence ?? 0) >= 0.85)).toBe(true);
    const shipment = await shipmentsRepo.getShipment(scope, shipmentId);
    expect(shipment?.mblNo).toBe('MEDU7724519');
    // X-ray (FEATURES-WOW §3): every quote is located from the text layer, on the document's own pages.
    for (const d of docs) {
      const quotes = evidenceQuotes(d.extracted);
      const boxes = Object.values(d.fieldLocations);
      expect(boxes.length).toBeGreaterThanOrEqual(Math.ceil(quotes.length * 0.8));
      for (const b of boxes) {
        expect(b.source).toBe('text_layer');
        expect(b.page).toBeGreaterThanOrEqual(d.pageStart ?? 1);
        expect(b.page).toBeLessThanOrEqual(d.pageEnd ?? 99);
        expect(b.box[2]).toBeGreaterThan(b.box[0]);
        expect(b.box[3]).toBeGreaterThan(b.box[1]);
      }
    }
  });

  it('finds exactly one mismatch: the gross weight, digits swapped on the B/L, and 11 matches', async () => {
    const outcome = await checkDocuments(deps(), shipmentId);
    expect(outcome).toMatchObject({ kind: 'checked', fields: 12, matches: 11, openFails: 1 });
    const rows = await documentsRepo.crossCheckRows(scope, shipmentId);
    expect(rows.map((r) => r.field).sort()).toEqual(
      [
        'consignee',
        'containers',
        'description',
        'gross_weight',
        'hs_code',
        'incoterm',
        'notify_party',
        'packages',
        'port_of_discharge',
        'port_of_loading',
        'shipper',
        'vessel',
      ].sort(),
    );
    const weight = rows.find((r) => r.field === 'gross_weight')!;
    expect(weight).toMatchObject({
      result: 'fail',
      severity: 'crit',
      status: 'open',
      message: 'Digits swapped on B/L',
    });
    expect(weight.details).toMatchObject({ suspect: blId, majority: 18_040, digitsSwapped: true });
    const shipment = await shipmentsRepo.getShipment(scope, shipmentId);
    expect(shipment?.statusFlag).toBe('attention');
  });

  it('drafts one correction request to MSC with the value code found', async () => {
    const pending = await documentsRepo.pendingMismatchApprovals(scope, shipmentId);
    expect(pending).toHaveLength(1);
    approvalId = pending[0]!.id;
    const approval = await approvalsRepo.getApproval(scope, approvalId);
    expect(approval).toMatchObject({
      kind: 'resolve_mismatch',
      crewRoleKey: 'documentation_officer',
      priority: 'high',
    });
    const message = approval!.payload.message as {
      to: Array<{ email: string }>;
      subject: string;
      body: string;
    };
    expect(message.to[0]!.email).toBe('documentation.jea@msc.example');
    expect(message.subject).toContain(shipmentRef);
    expect(message.body).toContain('18,040');
    expect(message.body).toContain('18,400');
    expect(approval!.payload.documentId).toBe(blId);
    const [check] = await rawDb(db)
      .select()
      .from(schema.checks)
      .where(eq(schema.checks.approvalId, approvalId));
    expect(check?.field).toBe('gross_weight');
  });

  it('reading and checking again changes nothing (retries, webhooks twice)', async () => {
    const again = await extractFile(deps(), { fileId: firstFile });
    expect(again.kind).toBe('extracted');
    expect(await documentsRepo.documentsOfFile(scope, firstFile)).toHaveLength(3);
    const outcome = await checkDocuments(deps(), shipmentId);
    expect(outcome).toMatchObject({ openFails: 1, approvalId });
    expect(await documentsRepo.pendingMismatchApprovals(scope, shipmentId)).toHaveLength(1);
  });

  it('the same PDF sent again is a duplicate version with no new checks (edge case 11)', async () => {
    const { fileId } = await emailWith('documents.pdf', 'Fwd: Draft B/L MEDU8810342 for approval');
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome.kind).toBe('duplicate');
    if (outcome.kind !== 'duplicate') return;
    expect(outcome.documentIds).toHaveLength(3);
    expect(outcome.shipmentIds).toEqual([]);
    const latest = await documentsRepo.latestDocuments(scope, shipmentId);
    expect(latest.map((d) => d.id)).toContain(blId);
  });

  it('the carrier’s corrected draft resolves the mismatch and withdraws the request (edge case 4)', async () => {
    const { fileId } = await emailWith(
      'draft-bill-of-lading-corrected.pdf',
      'RE: Draft B/L MEDU8810342 corrected',
    );
    const outcome = await extractFile(deps(), { fileId });
    expect(outcome).toMatchObject({ kind: 'extracted', shipmentIds: [shipmentId] });
    const old = await documentsRepo.getDocument(scope, blId);
    expect(old?.supersededById).not.toBeNull();
    const checked = await checkDocuments(deps(), shipmentId);
    expect(checked).toMatchObject({ fields: 12, matches: 12, openFails: 0, approvalId: null });
    const weight = (await documentsRepo.crossCheckRows(scope, shipmentId)).find(
      (r) => r.field === 'gross_weight',
    )!;
    expect(weight).toMatchObject({ result: 'fail', status: 'resolved', resolution: 'corrected_document' });
    expect((await approvalsRepo.getApproval(scope, approvalId))?.status).toBe('cancelled');
    expect((await shipmentsRepo.getShipment(scope, shipmentId))?.statusFlag).toBe('ok');
  });
});
