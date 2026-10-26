import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { anchorDate, parseAnchor } from '@marsa/core/anchor';
import { DEFAULT_RULES, type Rules } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, filesRepo, forTenant, systemContext, tendersRepo, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '@marsa/db/testing';
import {
  AL_FAJR_TENDER,
  alFajrLanes,
  DEMO_RATE_SHEETS,
  SYNTHETIC_TENDER,
  syntheticAirLanes,
  syntheticSeaLanes,
} from '@marsa/fixtures';
import type { FileStorage, Notifier, StoredObject } from '@marsa/integrations';
import ExcelJS from 'exceljs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fillGapFromReply, sendGapsToPartners } from './gaps';
import { buildOutput, parseTender, priceTender, type TenderDeps } from './pipeline';
import { prepareSubmission } from './submit';

// The Tender Analyst (02 §3.12 acceptance, the M11 gate): Al Fajr's 150-lane tender is mapped, priced
// (138) with 12 gaps flagged, and the filled copy keeps the customer's formats and formulas; the 300-lane
// tender (a sea sheet and an air sheet priced per weight band) has every lane priced with a rate or a gap
// with a reason; pricing again changes nothing; gaps go to partners and a reply fills one; the
// submission is an approval with the file attached. Recorded Gemini answers; MARSA_RECORD=1 records.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 600_000 });
else vi.setConfig({ testTimeout: 60_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T06:00:00Z');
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
let rules: Rules;
let alFajr: string;
let manager: string;
const storage = new MemoryStorage();
const deps = (): TenderDeps => ({
  scope,
  ai: runtime,
  notifier,
  storage,
  rules,
  now,
  timeZone: 'Asia/Dubai',
});

async function upload(filename: string): Promise<string> {
  const bytes = new Uint8Array(readFileSync(`${FIXTURES}committed/tenders/${filename}`));
  const key = `uploads/${t.id}/${newTraceId()}.xlsx`;
  await storage.put(key, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return filesRepo.createUpload(scope, {
    storageKey: key,
    filename,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sizeBytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
}

/** The demo's MSC FCL and air sheets, as the Pricing Officer has them (anchor 27 Oct 2026). */
async function insertRates() {
  const anchor = parseAnchor('2026-10-27', 'Asia/Dubai');
  const carriers = new Map<string, string>();
  for (const sheet of DEMO_RATE_SHEETS.filter((s) => s.mode !== 'road')) {
    for (const key of new Set(
      [sheet.carrier, ...sheet.rates.map((r) => r.carrier)].filter(Boolean) as string[],
    )) {
      if (carriers.has(key)) continue;
      const [org] = await rawDb(db)
        .insert(schema.organizations)
        .values({ tenantId: t.id, name: key.toUpperCase(), nameNormalized: key, kind: 'carrier' })
        .returning({ id: schema.organizations.id });
      carriers.set(key, org!.id);
    }
    const validTo =
      sheet.validToDay === null ? anchorDate(anchor, 3650) : anchorDate(anchor, sheet.validToDay);
    const [row] = await rawDb(db)
      .insert(schema.rateSheets)
      .values({
        tenantId: t.id,
        name: sheet.name,
        mode: sheet.mode,
        currency: sheet.currency,
        validFrom: anchorDate(anchor, sheet.validFromDay),
        validTo,
        status: 'active',
        rowCount: sheet.rates.length,
        routeCount: sheet.routeCount,
      })
      .returning({ id: schema.rateSheets.id });
    await rawDb(db)
      .insert(schema.rates)
      .values(
        sheet.rates.map((r) => ({
          tenantId: t.id,
          rateSheetId: row!.id,
          mode: sheet.mode,
          originCode: r.originCode,
          destinationCode: r.destinationCode,
          viaCode: r.viaCode,
          carrierId: carriers.get(r.carrier) ?? null,
          service: r.service,
          routing: r.routing,
          transitDays: r.transitDays,
          unit: r.unit,
          breaks: r.breaks,
          minChargeMinor: r.minChargeMinor,
          currency: r.currency,
          surcharges: r.surcharges,
          validFrom: anchorDate(anchor, sheet.validFromDay),
          validTo,
        })),
      );
  }
}

async function confirm(tenderId: string) {
  const found = await tendersRepo.getTender(scope, tenderId);
  const state = found!.tender.sheetMapping as unknown as tendersRepo.TenderMappingState;
  expect(
    await tendersRepo.confirmMapping(scope, tenderId, {
      state,
      strategy: { markupPercent: null, volumeDiscount: null },
      currency: found!.tender.currency ?? 'USD',
      deadlineAt: null,
      now,
    }),
  ).toBe(true);
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Khaleej Cargo Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'tender_analyst'));
  manager = (await createTestUser(db, t.id, { role: 'manager', name: 'Faisal Rahman' })).id;
  rules = { ...DEFAULT_RULES, escalation: { salesUserId: manager } };
  const [org] = await rawDb(db)
    .insert(schema.organizations)
    .values({
      tenantId: t.id,
      name: 'Al Fajr Building Materials LLC',
      nameNormalized: 'al fajr building materials',
      kind: 'customer',
      roles: ['customer'],
    })
    .returning({ id: schema.organizations.id });
  alFajr = org!.id;
  await rawDb(db).insert(schema.contacts).values({
    tenantId: t.id,
    organizationId: alFajr,
    name: 'Omar Siddiqui',
    email: 'procurement@alfajr.example',
    isPrimary: true,
  });
  for (const [name, country] of [
    ['Sino Gulf Forwarding', 'CN'],
    ['Dragon Bridge Logistics', 'CN'],
    ['Bharat Shipping Agencies', 'IN'],
    ['Konkan Freight Lines', 'IN'],
    ['Anatolia Lojistik', 'TR'],
    ['Bosphorus Cargo', 'TR'],
    ['Saigon Freight Partners', 'VN'],
    ['Mekong Forwarders', 'VN'],
  ] as const)
    await rawDb(db)
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name,
        nameNormalized: name.toLowerCase(),
        kind: 'partner_agent',
        country,
        emails: [`rates@${name.split(' ')[0]!.toLowerCase()}.example`],
      });
  await insertRates();
});

describe('the Tender Analyst (02 §3.12)', () => {
  let tenderId: string;

  it("maps Al Fajr's sheet for review: the right columns, sea FCL, prices in USD", async () => {
    const fileId = await upload(AL_FAJR_TENDER.filename);
    tenderId = await tendersRepo.createTender(scope, {
      name: 'Annual sea freight tender 2027',
      customerId: alFajr,
      fileId,
      deadlineAt: null,
    });
    expect(await parseTender(deps(), tenderId)).toEqual({ kind: 'mapped', sheets: 1, lanes: 150 });
    const found = await tendersRepo.getTender(scope, tenderId);
    expect(found!.tender).toMatchObject({ status: 'mapping_review', currency: 'USD', laneCount: 150 });
    const state = found!.tender.sheetMapping as unknown as tendersRepo.TenderMappingState;
    expect(state.mappings).toEqual([
      expect.objectContaining({
        sheet: AL_FAJR_TENDER.sheet,
        columns: expect.objectContaining({
          origin: 1,
          destination: 3,
          equipment: 5,
          volume: 6,
          transitTime: 8,
        }),
        prices: [{ column: 7, band: null }],
        defaultMode: 'sea_fcl',
      }),
    ]);
    // The instructions sheet is not offered as lanes.
    expect(state.sheets.map((s) => s.name)).toEqual([AL_FAJR_TENDER.sheet]);
  });

  it('prices 138 lanes, flags 12 gaps with their reasons, and fills duplicates from one price', async () => {
    await confirm(tenderId);
    expect(await priceTender(deps(), tenderId)).toEqual({
      kind: 'priced',
      lanes: 150,
      priced: 138,
      gaps: 12,
    });
    const lanes = await tendersRepo.allLanes(scope, tenderId);
    const expected = alFajrLanes();
    lanes.forEach((l, i) => {
      const want = expected[i]!.expected;
      expect({ row: l.rowIndex, gap: l.gapReason }).toEqual({ row: 5 + i, gap: want.gap });
      if (want.gap === null) {
        expect(l).toMatchObject({
          source: 'rate_sheet',
          originCode: want.originCode,
          destinationCode: 'AEJEA',
        });
        expect(l.rateId).not.toBeNull();
        expect(Number(l.sellPriceMinor)).toBeGreaterThan(Number(l.costPriceMinor));
      } else expect(l.notes).toBeTruthy();
    });
    const repeats = lanes.filter((l) => l.duplicateOfRow !== null);
    expect(repeats).toHaveLength(6);
    for (const r of repeats)
      expect(r.sellPriceMinor).toBe(lanes.find((l) => l.rowIndex === r.duplicateOfRow)!.sellPriceMinor);
    expect((await tendersRepo.getTender(scope, tenderId))!.tender.status).toBe('review');
  });

  it("writes the filled copy in the customer's own layout", async () => {
    const found = await tendersRepo.getTender(scope, tenderId);
    const file = await filesRepo.getFile(scope, found!.tender.outputFileId!);
    const stored = await storage.get(file!.storageKey);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(stored!.bytes as unknown as ArrayBuffer);
    const ws = book.getWorksheet(AL_FAJR_TENDER.sheet)!;
    const lanes = await tendersRepo.allLanes(scope, tenderId);
    expect(ws.getCell('H5').value).toBe(Number(lanes[0]!.sellPriceMinor) / 100);
    expect(ws.getCell('H5').numFmt).toBe('#,##0');
    expect(ws.getCell('I5').value).toBe(lanes[0]!.transitDays);
    // A gap row keeps the cell empty and says why in the notes.
    const gapRow = 5 + lanes.findIndex((l) => l.gapReason === 'unsupported_equipment');
    expect(ws.getCell(`H${gapRow}`).value).toBeNull();
    expect(String(ws.getCell(`M${gapRow}`).value)).toContain('Equipment we do not price');
    expect(ws.getCell('L5').formula).toBe('IF(H5="","",H5*G5)');
    expect(ws.getCell('M4').value).toBe('Marsa notes');
    expect(ws.getColumn(5).hidden).toBe(true);
    expect(ws.getCell('A1').isMerged).toBe(true);
    const summary = book.getWorksheet('Marsa summary')!;
    const values = Object.fromEntries(
      summary
        .getSheetValues()
        .filter(Boolean)
        .map((r) => [(r as unknown[])[1], (r as unknown[])[2]]),
    );
    expect(values).toMatchObject({ Lanes: 150, Priced: 138, 'Gaps (see Marsa notes)': 12 });
  });

  it('pricing again changes nothing, and keeps a price a person typed', async () => {
    const before = await tendersRepo.allLanes(scope, tenderId);
    const edited = await tendersRepo.editLanePrice(scope, {
      tenderId,
      currency: 'USD',
      laneId: before[1]!.id,
      band: 0,
      sellMinor: 199_900,
      userName: 'Faisal Rahman',
      now,
    });
    expect(edited).toMatchObject({ source: 'manual', edited: true, sellPriceMinor: 199_900 });
    await confirm(tenderId);
    await priceTender(deps(), tenderId);
    const after = await tendersRepo.allLanes(scope, tenderId);
    const strip = (l: (typeof after)[number]) => ({ ...l, id: undefined, notes: undefined });
    expect(after.map(strip)).toEqual(before.map(strip).map((l, i) => (i === 1 ? strip(after[1]!) : l)));
    expect(after[1]).toMatchObject({ source: 'manual', sellPriceMinor: 199_900 });
  });

  it('sends the gaps with no rate to partners by country, and a reply fills a single lane', async () => {
    const outcome = await sendGapsToPartners(deps(), tenderId);
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    // Khalifa Port from China, India and Turkey; Hai Phong (VN), Dalian (CN), Chennai (IN).
    expect(outcome.requests.map((r) => r.lanes).sort()).toEqual([1, 2, 3, 1].sort());
    const approval = await approvalsRepo.getApproval(scope, outcome.requests[0]!.approvalId);
    expect(approval).toMatchObject({ kind: 'send_rate_requests', status: 'pending' });
    expect(await sendGapsToPartners(deps(), tenderId)).toEqual({ kind: 'nothing_to_ask' });
    // A request turned down frees its lanes: they can be asked again.
    const rejected = outcome.requests.find((r) => r.lanes === 2)!;
    expect(await approvalsRepo.cancelApproval(scope, rejected.approvalId, 'Not this week', now)).toBe(true);
    const freed = (await tendersRepo.allLanes(scope, tenderId)).filter(
      (l) => l.source === 'gap' && l.notes === null,
    );
    expect(freed).toHaveLength(2);

    const [vn] = await rawDb(db)
      .select()
      .from(schema.rateRequests)
      .where(eq(schema.rateRequests.tenantId, t.id));
    const single = (
      await rawDb(db).select().from(schema.rateRequests).where(eq(schema.rateRequests.tenantId, t.id))
    ).find((r) => (r.lane.tenderLaneIds as string[]).length === 1)!;
    expect(vn).toBeDefined();
    const filled = await fillGapFromReply(
      { scope, rules, now },
      {
        lane: single.lane,
        partnerName: 'Saigon Freight Partners',
        ref: single.ref,
        totalMinor: 210_000,
        currency: 'USD',
        validUntil: '2026-12-31',
        transitDays: 20,
      },
    );
    expect(filled).toBe(1);
    const lane = (await tendersRepo.allLanes(scope, tenderId)).find(
      (l) => l.id === (single.lane.tenderLaneIds as string[])[0],
    )!;
    // USD 2,100 at the default 14% markup: USD 2,394.
    expect(lane).toMatchObject({ source: 'rate_request', costPriceMinor: 210_000, sellPriceMinor: 239_400 });
    expect((await tendersRepo.getTender(scope, tenderId))!.tender.gapCount).toBe(11);
  });

  it('the submission is an approval with the filled file attached', async () => {
    const outcome = await prepareSubmission({ ...deps(), userId: manager }, tenderId);
    expect(outcome.kind).toBe('drafted');
    if (outcome.kind !== 'drafted') return;
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    expect(approval).toMatchObject({ kind: 'submit_tender', requiredRole: 'manager' });
    const payload = approval!.payload as {
      message: { attachments: Array<{ filename: string }>; to: unknown };
    };
    expect(payload.message.attachments[0]!.filename).toBe(
      'Al Fajr Building Materials - Sea Freight Tender 2027 - priced.xlsx',
    );
    expect(payload.message.to).toEqual([
      { email: 'procurement@alfajr.example', name: 'Omar Siddiqui', contactId: expect.any(String) },
    ]);
  });

  it('300 lanes on two sheets: every lane priced with a rate or a gap with a reason', async () => {
    const fileId = await upload(SYNTHETIC_TENDER.filename);
    const id = await tendersRepo.createTender(scope, {
      name: 'Synthetic 300',
      customerId: alFajr,
      fileId,
      deadlineAt: null,
    });
    expect(await parseTender(deps(), id)).toMatchObject({ kind: 'mapped', sheets: 2, lanes: 300 });
    const state = (await tendersRepo.getTender(scope, id))!.tender
      .sheetMapping as unknown as tendersRepo.TenderMappingState;
    const air = state.mappings.find((m) => m.sheet === SYNTHETIC_TENDER.airSheet)!;
    expect(air.prices.map((p) => p.band)).toEqual([...SYNTHETIC_TENDER.airBands]);
    expect(air.defaultMode).toBe('air');
    await confirm(id);
    const priced = await priceTender(deps(), id);
    expect(priced).toMatchObject({ kind: 'priced', lanes: 300 });
    const lanes = await tendersRepo.allLanes(scope, id);
    for (const l of lanes) {
      if (l.source === 'gap') expect(l.gapReason).toBeTruthy();
      else {
        expect(l.rateId).not.toBeNull();
        expect(l.prices.length).toBe(l.sheet === SYNTHETIC_TENDER.airSheet ? 5 : 1);
      }
    }
    const airGaps = lanes.filter((l) => l.sheet === SYNTHETIC_TENDER.airSheet && l.source === 'gap');
    expect(airGaps.map((l) => l.gapReason)).toEqual(
      syntheticAirLanes()
        .filter((l) => l.expected.gap)
        .map(() => 'location_unclear'),
    );
    expect(lanes.filter((l) => l.sheet === SYNTHETIC_TENDER.seaSheet && l.source === 'gap')).toHaveLength(
      syntheticSeaLanes().filter((l) => l.expected.gap).length,
    );
    // The output again from the same lanes: one file.
    const first = await buildOutput(deps(), id);
    const second = await buildOutput(deps(), id);
    expect(second?.fileId).toBe(first?.fileId);
  });
});
