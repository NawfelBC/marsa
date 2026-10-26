import { readFileSync } from 'node:fs';
import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { anchorDate, parseAnchor } from '@marsa/core/anchor';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, forTenant, systemContext, tenantsRepo, tendersRepo, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import { AL_FAJR_TENDER, DEMO_RATE_SHEETS } from '@marsa/fixtures';
import type { FileStorage, Notifier, StoredObject } from '@marsa/integrations';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { backToGrowth, DEMO_TENDER_NAME, FULL_CREW, showFullPackage, type DemoDeps } from './full-package';

// The Full package switch (09 §3.6): the four Full crew hired in normal mode, Al Fajr's tender priced
// (138 of 150, 12 gaps) and the KCS-10305 waiting time found; Back to Growth lets them go and
// withdraws what they left waiting. Offline: the tender's AI answers are the Tender Analyst test's.

vi.setConfig({ testTimeout: 60_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const anchor = parseAnchor('2026-10-27', 'Asia/Dubai');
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
      AI_PROVIDER: 'fake',
      AI_OFFLINE_MODE: true,
      AI_FAKE_MODE: 'replay',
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
const deps = (): DemoDeps => ({
  scope,
  ai: runtime,
  notifier,
  storage: new MemoryStorage(),
  rules: DEFAULT_RULES,
  now,
  timeZone: 'Asia/Dubai',
});

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Khaleej Cargo Services', isDemo: true });
  scope = forTenant(db, systemContext(t.id, newTraceId()));
  const orgs = await rawDb(db)
    .insert(schema.organizations)
    .values([
      {
        tenantId: t.id,
        name: 'Al Fajr Building Materials LLC',
        nameNormalized: 'al fajr building materials',
        kind: 'customer',
        roles: ['customer'],
      },
      {
        tenantId: t.id,
        name: 'Al Noor Trading LLC',
        nameNormalized: 'al noor trading',
        kind: 'customer',
        roles: ['customer'],
      },
      { tenantId: t.id, name: 'MSC', nameNormalized: 'msc', kind: 'carrier' },
    ])
    .returning({ id: schema.organizations.id });
  const [alNoor, msc] = [orgs[1]!.id, orgs[2]!.id];
  const fcl = DEMO_RATE_SHEETS.find((s) => s.mode === 'sea_fcl')!;
  const validTo = anchorDate(anchor, fcl.validToDay ?? 3650);
  const [sheet] = await rawDb(db)
    .insert(schema.rateSheets)
    .values({
      tenantId: t.id,
      name: fcl.name,
      mode: fcl.mode,
      currency: fcl.currency,
      validFrom: anchorDate(anchor, fcl.validFromDay),
      validTo,
      status: 'active',
      rowCount: fcl.rates.length,
      routeCount: fcl.routeCount,
    })
    .returning({ id: schema.rateSheets.id });
  await rawDb(db)
    .insert(schema.rates)
    .values(
      fcl.rates.map((r) => ({
        tenantId: t.id,
        rateSheetId: sheet!.id,
        mode: fcl.mode,
        originCode: r.originCode,
        destinationCode: r.destinationCode,
        viaCode: r.viaCode,
        carrierId: msc,
        service: r.service,
        routing: r.routing,
        transitDays: r.transitDays,
        unit: r.unit,
        breaks: r.breaks,
        minChargeMinor: r.minChargeMinor,
        currency: r.currency,
        surcharges: r.surcharges,
        validFrom: anchorDate(anchor, fcl.validFromDay),
        validTo,
      })),
    );
  // KCS-10305: haulage and gate pass billed, waiting time not.
  const [ship] = await rawDb(db)
    .insert(schema.shipments)
    .values({
      tenantId: t.id,
      ref: 'KCS-10305',
      mode: 'road',
      direction: 'import',
      stage: 'delivered',
      customerId: alNoor,
      ata: new Date(now.getTime() - 8 * 86_400_000),
    })
    .returning({ id: schema.shipments.id });
  const line = (description: string, chargeCode: string, amountMinor: number) => ({
    description,
    chargeCode,
    amountMinor,
    qty: null,
    unitPriceMinor: null,
    vatRate: 5,
    vatMinor: null,
  });
  await rawDb(db)
    .insert(schema.supplierInvoices)
    .values({
      tenantId: t.id,
      shipmentId: ship!.id,
      invoiceNumber: 'INV-20931',
      invoiceNumberNormalized: 'INV20931',
      currency: 'AED',
      totalMinor: 317_000,
      lines: [
        line('Haulage', 'TRANSPORT_LOCAL', 240_000),
        line('Waiting time at port', 'WAITING', 60_000),
        line('Port gate pass', 'PORT_FEES', 17_000),
      ],
      status: 'flagged',
      receivedAt: now,
    });
  await rawDb(db)
    .insert(schema.customerInvoices)
    .values({
      tenantId: t.id,
      number: 'KCS-INV-26453',
      customerId: alNoor,
      shipmentId: ship!.id,
      issueDate: '2026-10-21',
      dueDate: '2026-12-05',
      currency: 'AED',
      totalMinor: 295_000,
      balanceMinor: 295_000,
      lines: [
        { description: 'Haulage', chargeCode: 'TRANSPORT_LOCAL', amountMinor: 276_000 },
        { description: 'Port gate pass', chargeCode: 'PORT_FEES', amountMinor: 19_000 },
      ],
    });
});

describe('the Full package switch (09 §3.6)', () => {
  it('hires the Full crew, prices the tender and finds the unbilled cost; once', async () => {
    const tenderFile = {
      filename: AL_FAJR_TENDER.filename,
      bytes: new Uint8Array(readFileSync(`${FIXTURES}committed/tenders/${AL_FAJR_TENDER.filename}`)),
    };
    const outcome = await showFullPackage(deps(), { tenderFile });
    expect(outcome).toEqual({
      kind: 'switched',
      tender: { kind: 'priced', lanes: 150, priced: 138, gaps: 12 },
      unbilled: 1,
    });
    expect((await tenantsRepo.getTenant(scope)).package).toBe('full');
    for (const role of FULL_CREW) expect(await tenantsRepo.crewMode(scope, role)).toBe('normal');
    const pending = await approvalsRepo.pendingQueue(scope);
    expect(pending.filter((a) => a.kind === 'bill_unbilled_cost')).toHaveLength(1);
    // Again (a second click): the same tender, no second approval.
    expect(await showFullPackage(deps(), { tenderFile })).toMatchObject({ tender: { kind: 'already' } });
    expect(
      (await tendersRepo.listTenders(scope)).filter((r) => r.tender.name === DEMO_TENDER_NAME),
    ).toHaveLength(1);
    expect(
      (await approvalsRepo.pendingQueue(scope)).filter((a) => a.kind === 'bill_unbilled_cost'),
    ).toHaveLength(1);
  });

  it('Back to Growth lets them go and withdraws what they left waiting', async () => {
    expect(await backToGrowth({ scope, now })).toEqual({ withdrawn: 1 });
    expect((await tenantsRepo.getTenant(scope)).package).toBe('growth');
    // Not hired: no mode at all.
    for (const role of FULL_CREW) expect(await tenantsRepo.crewMode(scope, role)).toBeNull();
    expect(
      (await approvalsRepo.pendingQueue(scope)).filter((a) => FULL_CREW.includes(a.crewRoleKey)),
    ).toEqual([]);
  });

  it('Full again after Growth shows the AED 600 again (the withdrawal was the demo, not a decision)', async () => {
    const again = await showFullPackage(deps(), { tenderFile: null });
    expect(again).toMatchObject({ kind: 'switched', unbilled: 1 });
    expect(
      (await approvalsRepo.pendingQueue(scope)).filter((a) => a.kind === 'bill_unbilled_cost'),
    ).toHaveLength(1);
    await backToGrowth({ scope, now });
  });

  it('a client tenant cannot be switched by the demo control', async () => {
    const client = await createTestTenant(db, { name: 'Real Forwarder' });
    const clientScope = forTenant(db, systemContext(client.id, newTraceId()));
    expect(await showFullPackage({ ...deps(), scope: clientScope }, { tenderFile: null })).toEqual({
      kind: 'not_demo',
    });
    expect(await backToGrowth({ scope: clientScope, now })).toBeNull();
  });
});
