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
import { approvalsRepo, forTenant, inboxRepo, pricingRepo, systemContext, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import { and, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { proposeEmailedSheet } from './emailed-sheet';

// "Import this rate sheet?" (B281) with a scripted AI: a CSV sheet emailed by a stranger is read, every
// price is checked against the sheet's own text, the rows code accepts become one approval; approving it
// activates a rate sheet that the next lookup on that lane finds. A second run proposes nothing new; a
// sheet with no usable price proposes nothing.

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-11-14T06:00:00Z'); // 10:00 Dubai
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };
const storage = new FakeStorage();
const SHEET = [
  ['Origin', 'Destination', 'Rate', 'Valid until'],
  ['Dubai (DXB)', 'Frankfurt (FRA)', 'USD 4.20 per kg', '31 Dec 2026'],
  ['Dubai (DXB)', 'Amsterdam (AMS)', 'USD 3.95 per kg', '31 Dec 2026'],
];

async function xlsx(rows: string[][]): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Rates');
  for (const r of rows) sheet.addRow(r);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

let answer: unknown[] = [];
const field = <T>(value: T | null, quote: string | null = null) => ({
  value,
  confidence: 0.95,
  source: { quote, page: null },
});
const obs = (o: {
  dest: string;
  locode: string;
  price: number;
  quote: string;
  foundIn?: 'attachment' | 'body';
}) => ({
  kind: 'bought',
  foundIn: o.foundIn ?? 'attachment',
  mode: 'air',
  origin: field('Dubai (DXB)', 'Dubai (DXB)'),
  originLocode: 'AEDXB',
  destination: field(o.dest, o.dest),
  destinationLocode: o.locode,
  via: null,
  equipment: null,
  unit: 'per_kg',
  price: field(o.price, o.quote),
  currency: field('USD', 'USD'),
  minCharge: null,
  transitDays: null,
  validFrom: null,
  validTo: field('2026-12-31', '31 Dec 2026'),
  party: 'Gulfline Air Cargo',
  surcharges: [],
  confidence: 0.95,
});

const provider = {
  id: 'scripted',
  supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
  async generateStructured(req: StructuredRequest<unknown>): Promise<LlmResult<unknown>> {
    if (req.meta?.promptKey !== 'rates.extract_observations')
      throw new LlmError('provider_error', `no scripted answer for ${req.meta?.promptKey}`, false);
    const data = { hasPrices: answer.length > 0, observations: answer, confidence: 0.95, notes: null };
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
} as unknown as LlmProvider;

const runtime: AiRuntime = {
  db,
  providers: { resolve: (tier) => ({ provider, model: 'fake:scripted', tier }) },
  registry: promptRegistry(),
  pricing: {},
  now: () => now,
  sleep: async () => undefined,
  spendCache: new SpendCache(0),
};

let t: TestTenant;
let scope: TenantDb;
let connectionId: string;
const deps = () => ({
  scope,
  ai: runtime,
  storage,
  notifier,
  rules: DEFAULT_RULES,
  now,
  timeZone: 'Asia/Dubai',
});

/** A stranger's email with the sheet attached, identified by the Documentation Officer as a rate sheet. */
async function emailedSheet(filename = 'Gulfline air rates Nov.xlsx', rows = SHEET): Promise<string> {
  const stored = await inboxRepo.storeInbound(scope, {
    connectionId,
    mailboxId: null,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: `<${newTraceId()}@gmail.com>`,
    threadExternalId: null,
    fromAddress: 'layla.haddad@gmail.com',
    fromName: 'Layla Haddad',
    to: ['demo@usemarsa.com'],
    cc: [],
    subject: 'Our new air rates',
    bodyText: 'Hi, please find our November air rates attached.',
    bodyHtmlSanitized: null,
    receivedAt: now,
    headers: {},
    rawStorageKey: null,
  });
  const key = `test/${t.id}/${newTraceId()}.xlsx`;
  const bytes = await xlsx(rows);
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  await storage.put(key, bytes, mime);
  const fileId = await inboxRepo.attachFile(scope, {
    messageId: stored.id,
    storageKey: key,
    filename,
    mimeType: mime,
    sizeBytes: bytes.byteLength,
    sha256: newTraceId(),
    source: 'email_attachment',
  });
  await rawDb(db).insert(schema.documents).values({ tenantId: t.id, fileId, docType: 'rate_sheet' });
  return fileId;
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Sheet Freight' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'pricing_officer'));
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'quotes@' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
});
beforeEach(() => {
  answer = [];
});

describe('a rate sheet by email (B281)', () => {
  it('offers the checked rows for import; approved, the next lookup on the lane uses them', async () => {
    answer = [
      obs({ dest: 'Frankfurt (FRA)', locode: 'DEFRA', price: 4.2, quote: 'USD 4.20 per kg' }),
      // The AI's number differs from what the sheet says: never offered.
      obs({ dest: 'Amsterdam (AMS)', locode: 'NLAMS', price: 3.59, quote: 'USD 3.95 per kg' }),
      // A price from the email's text, not the sheet: not part of the sheet.
      obs({
        dest: 'Amsterdam (AMS)',
        locode: 'NLAMS',
        price: 3.95,
        quote: 'USD 3.95 per kg',
        foundIn: 'body',
      }),
    ];
    const fileId = await emailedSheet();
    const outcome = await proposeEmailedSheet(deps(), { fileId });
    expect(outcome).toMatchObject({ kind: 'proposed', rates: 1, created: true });
    if (outcome.kind !== 'proposed') return;
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    expect(approval).toMatchObject({
      kind: 'import_rate_sheet',
      status: 'pending',
      crewRoleKey: 'pricing_officer',
      subjectType: 'file',
      subjectId: fileId,
      title: 'Import this rate sheet? Gulfline air rates Nov.xlsx',
    });
    expect(approval!.summary).toBe('From Layla Haddad: 1 rate on 1 lane (Air), valid until 2026-12-31');
    const sheets = approval!.payload.sheets as Array<{ name: string; rates: Array<Record<string, unknown>> }>;
    expect(sheets.map((s) => s.name)).toEqual(['Gulfline air rates Nov']);
    expect(sheets[0]!.rates).toEqual([
      expect.objectContaining({
        originCode: 'AEDXB',
        destinationCode: 'DEFRA',
        unit: 'per_kg',
        breaks: [{ minQty: 0, priceMinor: 420 }],
        currency: 'USD',
        validFrom: '2026-11-14',
        validTo: '2026-12-31',
      }),
    ]);
    expect((approval!.evidence.emailedSheet as { skipped: unknown }).skipped).toEqual({ unverified: 1 });
    // Nothing is a rate before the approval.
    const lane = { mode: 'air' as const, origins: ['AEDXB'], destinations: ['DEFRA'] };
    expect(await pricingRepo.ratesForLane(scope, lane)).toEqual([]);

    // The approver's import (the executor's call): the rows as shown, once.
    const owner = await createTestUser(db, t.id, { role: 'owner' });
    const first = await pricingRepo.importEmailedSheets(scope, {
      fileId,
      uploadedBy: owner.id,
      sheets: approval!.payload.sheets as Parameters<typeof pricingRepo.importEmailedSheets>[1]['sheets'],
    });
    expect(first).toMatchObject({ rates: 1, already: false });
    const again = await pricingRepo.importEmailedSheets(scope, {
      fileId,
      uploadedBy: owner.id,
      sheets: approval!.payload.sheets as Parameters<typeof pricingRepo.importEmailedSheets>[1]['sheets'],
    });
    expect(again).toMatchObject({ rates: 0, already: true, sheetIds: first.sheetIds });
    const rates = await pricingRepo.ratesForLane(scope, lane);
    expect(rates.map((r) => [r.originCode, r.destinationCode, r.breaks, r.currency])).toEqual([
      ['AEDXB', 'DEFRA', [{ minQty: 0, priceMinor: 420 }], 'USD'],
    ]);
    const [sheet] = await rawDb(db)
      .select()
      .from(schema.rateSheets)
      .where(and(eq(schema.rateSheets.tenantId, t.id), eq(schema.rateSheets.fileId, fileId)));
    expect(sheet).toMatchObject({ status: 'active', mode: 'air', carrierId: null, rowCount: 1 });
  });

  it('the same file twice: one approval', async () => {
    answer = [obs({ dest: 'Frankfurt (FRA)', locode: 'DEFRA', price: 4.2, quote: 'USD 4.20 per kg' })];
    const fileId = await emailedSheet();
    const a = await proposeEmailedSheet(deps(), { fileId });
    const b = await proposeEmailedSheet(deps(), { fileId });
    expect(a.kind === 'proposed' && b.kind === 'proposed' && a.approvalId === b.approvalId).toBe(true);
    expect(b).toMatchObject({ created: false });
  });

  it('a sheet with no usable price proposes nothing, and says so on the trace', async () => {
    answer = [
      obs({ dest: 'Atlantis', locode: null as unknown as string, price: 4.2, quote: 'USD 4.20 per kg' }),
    ];
    const fileId = await emailedSheet();
    // An unknown place: its quote is not in the sheet, so the lane is not checked and nothing is offered.
    expect(await proposeEmailedSheet(deps(), { fileId })).toEqual({
      kind: 'nothing',
      skipped: { unverified: 1 },
    });
    const [task] = await rawDb(db)
      .select()
      .from(schema.crewTasks)
      .where(and(eq(schema.crewTasks.tenantId, t.id), eq(schema.crewTasks.subjectId, fileId)));
    expect(task).toMatchObject({
      kind: 'ratesheet.read',
      status: 'done',
      summary: 'No usable rates in the sheet · nothing to import',
    });
  });

  it('a file that is not a rate sheet is left alone', async () => {
    const fileId = await emailedSheet('packing list.xlsx');
    await rawDb(db)
      .update(schema.documents)
      .set({ docType: 'packing_list' })
      .where(eq(schema.documents.fileId, fileId));
    expect(await proposeEmailedSheet(deps(), { fileId })).toEqual({ kind: 'skipped', reason: 'not_a_sheet' });
  });

  it('a retry after a part-way import finishes the missing sheet and sets a half-made one aside', async () => {
    answer = [];
    const fileId = await emailedSheet('Two modes.xlsx');
    const rate = (o: string, d: string, unit: 'per_kg' | 'per_shipment') => ({
      originCode: o,
      destinationCode: d,
      viaCode: null,
      carrierName: null,
      service: 'direct',
      routing: null,
      transitDays: null,
      unit,
      breaks: [{ minQty: 0, priceMinor: 420 }],
      minChargeMinor: null,
      currency: 'USD',
      surcharges: [],
      validFrom: '2026-11-14',
      validTo: '2026-12-31',
    });
    const air = {
      name: 'Two modes · Air',
      mode: 'air' as const,
      currency: 'USD',
      validFrom: '2026-11-14',
      validTo: '2026-12-31',
      lanes: 1,
      rates: [rate('AEDXB', 'DEFRA', 'per_kg')],
    };
    const road = {
      name: 'Two modes · Road',
      mode: 'road' as const,
      currency: 'USD',
      validFrom: '2026-11-14',
      validTo: '2026-12-31',
      lanes: 1,
      rates: [rate('AEJEA', 'OMSLL', 'per_shipment')],
    };
    // The first run imported the air sheet, then stopped while the road sheet was being made.
    await pricingRepo.importEmailedSheets(scope, { fileId, uploadedBy: null, sheets: [air] });
    await pricingRepo.createRateSheet(scope, {
      name: road.name,
      carrierId: null,
      mode: 'road',
      currency: 'USD',
      validFrom: road.validFrom,
      validTo: road.validTo,
      fileId,
      uploadedBy: null,
    });
    const retry = await pricingRepo.importEmailedSheets(scope, {
      fileId,
      uploadedBy: null,
      sheets: [air, road],
    });
    expect(retry).toMatchObject({ rates: 1, already: false });
    const sheets = await rawDb(db)
      .select({ mode: schema.rateSheets.mode, status: schema.rateSheets.status })
      .from(schema.rateSheets)
      .where(eq(schema.rateSheets.fileId, fileId));
    expect(sheets.map((x) => `${x.mode}:${x.status}`).sort()).toEqual([
      'air:active',
      'road:active',
      'road:failed',
    ]);
  });

  it('two trucks on one lane keep their types; a sheet with no end date says so (B282)', async () => {
    const truck = (price: number, quote: string) => ({
      ...obs({ dest: 'Salalah', locode: 'OMSLL', price, quote }),
      mode: 'road',
      unit: 'per_shipment',
      origin: field('Jebel Ali', 'Jebel Ali'),
      originLocode: 'AEJEA',
      currency: field('AED', 'AED'),
      validTo: field(null, null),
    });
    answer = [truck(5200, 'AED 5,200'), truck(5600, 'AED 5,600')];
    const fileId = await emailedSheet('Oman trucking.xlsx', [
      ['Origin', 'Destination', 'Truck', 'Rate'],
      ['Jebel Ali', 'Salalah', '40ft flatbed', 'AED 5,200'],
      ['Jebel Ali', 'Salalah', '40ft curtain-sider', 'AED 5,600'],
    ]);
    const outcome = await proposeEmailedSheet(deps(), { fileId });
    expect(outcome).toMatchObject({ kind: 'proposed', rates: 2 });
    if (outcome.kind !== 'proposed') return;
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    const sheets = approval!.payload.sheets as Array<{
      validToDefaulted: boolean;
      rates: Array<{ service: string; breaks: unknown }>;
    }>;
    expect(sheets[0]!.rates.map((r) => [r.service, r.breaks])).toEqual([
      ['40ft flatbed', [{ minQty: 0, priceMinor: 520_000 }]],
      ['40ft curtain-sider', [{ minQty: 0, priceMinor: 560_000 }]],
    ]);
    expect(sheets[0]!.validToDefaulted).toBe(true);
    expect(approval!.summary).toContain('(no end date in the sheet: the default period)');
  });
});
