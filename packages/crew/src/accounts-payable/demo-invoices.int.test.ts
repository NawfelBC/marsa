import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  forTenant,
  inboxRepo,
  organizationsRepo,
  supplierInvoicesRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { FileStorage, Notifier, StoredObject } from '@marsa/integrations';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { askSupplierToCorrect } from './ask-supplier';
import { processInvoiceFile, type PayablesDeps } from './process-invoice';

// The M7 gate scenarios (11-milestones M7, 09-demo §1.5): Gulf Line Haulage INV-20931 and Desert
// Logistics INV-5521 read from their generated PDFs with the recorded Gemini answers and checked by code:
// the AED 2,150 gap with the correct total AED 3,328.50, and the tax invoice without a TRN. Set
// MARSA_RECORD=1 (with GEMINI_API_KEY) to record new answers.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 600_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const pdf = (name: string) => new Uint8Array(readFileSync(`${FIXTURES}committed/invoices/${name}`));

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
    {
      fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`),
      recordOnlyMissing: process.env.AI_RECORD_ONLY_MISSING === '1',
    },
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
const storage = new MemoryStorage();
const deps = (): PayablesDeps => ({ scope, ai: runtime, notifier, storage, rules: DEFAULT_RULES, now });

/** The supplier's email with the invoice PDF attached, as ingestion stores it. */
async function emailWith(name: string, from: string, subject: string): Promise<string> {
  const bytes = pdf(name);
  const stored = await inboxRepo.storeInbound(scope, {
    connectionId,
    mailboxId: null,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: `<${newTraceId()}@supplier.example>`,
    threadExternalId: null,
    fromAddress: from,
    fromName: 'Accounts',
    to: ['accounts@bahar.example'],
    cc: [],
    subject,
    bodyText: 'Please find our invoice attached.',
    bodyHtmlSanitized: null,
    receivedAt: now,
    headers: {},
    rawStorageKey: null,
  });
  const key = `test/${t.id}/${newTraceId()}/${name}`;
  await storage.put(key, bytes, 'application/pdf');
  return inboxRepo.attachFile(scope, {
    messageId: stored.id,
    storageKey: key,
    filename: name,
    mimeType: 'application/pdf',
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    source: 'email_attachment',
  });
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Bahar Freight Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'accounts_payable_officer'));
  await rawDb(db).update(schema.tenants).set({ refPrefix: 'KCS' }).where(eq(schema.tenants.id, t.id));
  // The same suppliers on every run, so the candidates in the prompt (and the recorded answers) match.
  await organizationsRepo.createOrganization(scope, {
    name: 'Gulf Line Haulage',
    kind: 'supplier',
    country: 'AE',
    trn: '100234567800003',
    emails: ['billing@gulflinehaulage.ae'],
  });
  await organizationsRepo.createOrganization(scope, {
    name: 'Desert Logistics',
    kind: 'supplier',
    country: 'AE',
    emails: ['accounts@desertlogistics.ae'],
  });
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'accounts@' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
});

describe('demo invoices from the generated PDFs (M7 gate)', () => {
  let gapInvoice: string;

  it('INV-20931: the printed total is AED 2,150 above its lines; the correct total is AED 3,328.50', async () => {
    const fileId = await emailWith('inv-20931.pdf', 'billing@gulflinehaulage.ae', 'Invoice INV-20931');
    const outcome = await processInvoiceFile(deps(), { fileId });
    expect(outcome.kind).toBe('checked');
    if (outcome.kind !== 'checked') return;
    gapInvoice = outcome.invoiceId;
    expect(outcome.status).toBe('flagged');
    const invoice = await supplierInvoicesRepo.getInvoice(scope, outcome.invoiceId);
    expect(invoice).toMatchObject({
      invoiceNumber: 'INV-20931',
      currency: 'AED',
      supplierTrn: '100234567800003',
    });
    expect(Number(invoice!.totalMinor)).toBe(547_850);
    const arithmetic = outcome.checks.find((c) => c.kind === 'invoice_arithmetic')!;
    expect(arithmetic).toMatchObject({ result: 'fail', severity: 'crit' });
    expect(arithmetic.details).toMatchObject({
      linesMinor: 317_000,
      vatMinor: 15_850,
      correctTotalMinor: 332_850,
      differenceMinor: 215_000,
      amountAtStakeMinor: 215_000,
    });
    for (const kind of ['invoice_vat', 'invoice_trn', 'invoice_duplicate']) {
      expect(outcome.checks.find((c) => c.kind === kind)?.result).toBe('pass');
    }
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId!);
    expect(approval).toMatchObject({
      kind: 'post_supplier_invoice',
      title: "Total doesn't match lines",
      summary: 'Gulf Line Haulage · AED 2,150 gap',
    });
  });

  it('INV-5521: a tax invoice charging VAT without the supplier TRN', async () => {
    const fileId = await emailWith('inv-5521.pdf', 'accounts@desertlogistics.ae', 'Invoice INV-5521');
    const outcome = await processInvoiceFile(deps(), { fileId });
    expect(outcome.kind).toBe('checked');
    if (outcome.kind !== 'checked') return;
    expect(outcome.status).toBe('flagged');
    const invoice = await supplierInvoicesRepo.getInvoice(scope, outcome.invoiceId);
    expect(invoice).toMatchObject({ invoiceNumber: 'INV-5521', supplierTrn: null });
    expect(Number(invoice!.totalMinor)).toBe(483_000);
    const trn = outcome.checks.find((c) => c.kind === 'invoice_trn')!;
    expect(trn).toMatchObject({ result: 'fail', message: 'Tax invoice without the supplier TRN' });
    expect(trn.details).toMatchObject({ vatAtRiskMinor: 23_000 });
    expect(outcome.checks.find((c) => c.kind === 'invoice_arithmetic')?.result).toBe('pass');
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId!);
    expect(approval?.title).toBe('VAT check: tax number missing');
  });

  it('reading the same file again changes nothing (retries, webhooks twice)', async () => {
    const [file] = await rawDb(db)
      .select({ id: schema.supplierInvoices.fileId })
      .from(schema.supplierInvoices)
      .where(eq(schema.supplierInvoices.id, gapInvoice));
    expect(await processInvoiceFile(deps(), { fileId: file!.id! })).toEqual({
      kind: 'skipped',
      reason: 'done',
    });
  });

  it('"Ask supplier to correct" drafts one email with the numbers code found', async () => {
    const asked = await askSupplierToCorrect(deps(), { invoiceId: gapInvoice, requestKey: 'k1' });
    expect(asked.ok).toBe(true);
    if (!asked.ok) return;
    const again = await askSupplierToCorrect(deps(), { invoiceId: gapInvoice, requestKey: 'k1' });
    expect(again).toMatchObject({ ok: true, approvalId: asked.approvalId, created: false });
    const approval = await approvalsRepo.getApproval(scope, asked.approvalId);
    const message = approval!.payload.message as {
      to: Array<{ email: string }>;
      subject: string;
      body: string;
      attachments: Array<{ filename: string }>;
    };
    expect(approval?.kind).toBe('send_email');
    expect(message.to[0]!.email).toBe('billing@gulflinehaulage.ae');
    expect(message.subject).toContain('INV-20931');
    expect(message.body).toContain('3,328.50');
    expect(message.body).toContain('5,478.50');
    expect(message.attachments.map((a) => a.filename)).toEqual(['inv-20931.pdf']);
  });
});

describe('a new client: the supplier is not on file yet (pilot readiness)', () => {
  it('the supplier is created from the invoice, so it can be posted and checked for duplicates', async () => {
    // A pilot's first week: no suppliers on file. Without one an invoice could never be posted ("match
    // the supplier before posting"), and the duplicate check could only compare file hashes.
    const fresh = await createTestTenant(db, { name: 'Saqr Logistics' });
    const s2 = forTenant(db, systemContext(fresh.id, newTraceId(), 'accounts_payable_officer'));
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: fresh.id, kind: 'demo_email', status: 'connected', displayName: 'accounts@' })
      .returning({ id: schema.connections.id });
    const bytes = pdf('inv-20931.pdf');
    const stored = await inboxRepo.storeInbound(s2, {
      connectionId: conn!.id,
      mailboxId: null,
      channel: 'email',
      externalId: newTraceId(),
      internetMessageId: `<${newTraceId()}@supplier.example>`,
      threadExternalId: null,
      fromAddress: 'billing@gulflinehaulage.ae',
      fromName: 'Accounts',
      to: ['accounts@saqr.example'],
      cc: [],
      subject: 'Invoice INV-20931',
      bodyText: 'Please find our invoice attached.',
      bodyHtmlSanitized: null,
      receivedAt: now,
      headers: {},
      rawStorageKey: null,
    });
    const key = `test/${fresh.id}/${newTraceId()}/inv-20931.pdf`;
    await storage.put(key, bytes, 'application/pdf');
    const fileId = await inboxRepo.attachFile(s2, {
      messageId: stored.id,
      storageKey: key,
      filename: 'inv-20931.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      source: 'email_attachment',
    });
    const outcome = await processInvoiceFile({ ...deps(), scope: s2 }, { fileId });
    expect(outcome.kind).toBe('checked');
    if (outcome.kind !== 'checked') return;
    const invoice = await supplierInvoicesRepo.getInvoice(s2, outcome.invoiceId);
    expect(invoice!.supplierId).not.toBeNull();
    const supplier = await organizationsRepo.getOrganization(s2, invoice!.supplierId!);
    expect(supplier).toMatchObject({ kind: 'supplier', trn: '100234567800003' });
    expect(supplier!.name).toMatch(/Gulf Line Haulage/i);
  });
});
