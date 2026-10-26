import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, costControlRepo, forTenant, systemContext, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reviewShipment, scanClosing } from './review';

// The Cost Controller (02 §3.10, its acceptance): the KCS-10305 waiting time (AED 600) is found and
// proposed for billing once; an all-in quote never makes a false unbilled item; a shipment not yet
// invoiced waits a week after delivery; a credit note nets the cost. Every line here carries its code,
// so no AI call is made.

const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T06:00:00Z');
const DAY = 86_400_000;
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };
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
let alNoor: string;
let gulfLine: string;
const deps = () => ({ scope, ai: runtime, notifier, rules: DEFAULT_RULES, now });

async function shipment(ref: string, over: Partial<typeof schema.shipments.$inferInsert> = {}) {
  const [row] = await rawDb(db)
    .insert(schema.shipments)
    .values({
      tenantId: t.id,
      ref,
      mode: 'road',
      direction: 'import',
      stage: 'delivered',
      customerId: alNoor,
      originCode: 'AEJEA',
      destinationCode: 'AEDXB',
      ata: new Date(now.getTime() - 8 * DAY),
      ...over,
    })
    .returning({ id: schema.shipments.id });
  return row!.id;
}

async function supplierInvoice(
  shipmentId: string,
  number: string,
  lines: Array<[string, string, number]>,
  over: Partial<typeof schema.supplierInvoices.$inferInsert> = {},
) {
  const [row] = await rawDb(db)
    .insert(schema.supplierInvoices)
    .values({
      tenantId: t.id,
      supplierId: gulfLine,
      shipmentId,
      invoiceNumber: number,
      invoiceNumberNormalized: number,
      currency: 'AED',
      totalMinor: lines.reduce((n, l) => n + l[2], 0),
      lines: lines.map(([description, chargeCode, amountMinor]) => ({
        description,
        chargeCode,
        amountMinor,
        qty: null,
        unitPriceMinor: null,
        vatRate: 5,
        vatMinor: null,
      })),
      status: 'flagged',
      receivedAt: now,
      ...over,
    })
    .returning({ id: schema.supplierInvoices.id });
  return row!.id;
}

async function customerInvoice(
  shipmentId: string,
  number: string,
  lines: Array<[string, string | null, number]>,
) {
  await rawDb(db)
    .insert(schema.customerInvoices)
    .values({
      tenantId: t.id,
      number,
      customerId: alNoor,
      shipmentId,
      issueDate: '2026-10-21',
      dueDate: '2026-12-05',
      currency: 'AED',
      totalMinor: lines.reduce((n, l) => n + l[2], 0),
      balanceMinor: lines.reduce((n, l) => n + l[2], 0),
      lines: lines.map(([description, chargeCode, amountMinor]) => ({
        description,
        chargeCode,
        amountMinor,
      })),
    });
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Khaleej Cargo Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'cost_controller'));
  const [noor, gulf] = await rawDb(db)
    .insert(schema.organizations)
    .values([
      {
        tenantId: t.id,
        name: 'Al Noor Trading LLC',
        nameNormalized: 'al noor trading',
        kind: 'customer',
        roles: ['customer'],
      },
      {
        tenantId: t.id,
        name: 'Gulf Line Haulage',
        nameNormalized: 'gulf line haulage',
        kind: 'supplier',
        roles: ['supplier'],
      },
    ])
    .returning({ id: schema.organizations.id });
  alNoor = noor!.id;
  gulfLine = gulf!.id;
});

describe('the Cost Controller (02 §3.10)', () => {
  it('KCS-10305: AED 600 of waiting time never billed, proposed once for approval', async () => {
    const id = await shipment('KCS-10305');
    await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-1101',
        customerId: alNoor,
        shipmentId: id,
        status: 'won',
        selectedOptionIndex: 0,
        options: [
          {
            label: 'Haulage Jebel Ali → Al Quoz',
            totalMinor: 257_000,
            currency: 'AED',
            costLines: [
              {
                chargeCode: 'TRANSPORT_LOCAL',
                description: 'Haulage',
                amountMinor: 240_000,
                currency: 'AED',
              },
              {
                chargeCode: 'PORT_FEES',
                description: 'Port gate pass',
                amountMinor: 17_000,
                currency: 'AED',
              },
            ],
          },
        ],
      });
    const invoice = await supplierInvoice(id, 'INV-20931', [
      ['Haulage Jebel Ali → Al Quoz', 'TRANSPORT_LOCAL', 240_000],
      ['Waiting time at port', 'WAITING', 60_000],
      ['Port gate pass', 'PORT_FEES', 17_000],
    ]);
    await customerInvoice(id, 'KCS-INV-26453', [
      ['Haulage Jebel Ali → Al Quoz', 'TRANSPORT_LOCAL', 276_000],
      ['Port gate pass', 'PORT_FEES', 19_000],
    ]);

    const outcome = await reviewShipment(deps(), id);
    expect(outcome).toMatchObject({ kind: 'reviewed', unbilled: 1, belowFloor: true });
    if (outcome.kind !== 'reviewed') return;
    const approval = await approvalsRepo.getApproval(scope, outcome.proposed[0]!);
    expect(approval).toMatchObject({
      kind: 'bill_unbilled_cost',
      status: 'pending',
      amountMinor: 60_000,
      title: 'Bill AED 600 of waiting time at port to Al Noor Trading',
    });
    expect(approval!.payload).toMatchObject({
      chargeCode: 'WAITING',
      costIds: [invoice],
      customerInvoiceId: expect.any(String),
    });
    const money = await costControlRepo.shipmentMoney(scope, id);
    expect(money.financials).toMatchObject({
      costTotalMinor: 317_000,
      billedTotalMinor: 295_000,
      marginMinor: -22_000,
    });
    expect(money.findings.map((f) => f.kind).sort()).toEqual(['margin_floor', 'unbilled_cost']);

    // Again: the same findings, no second approval.
    const again = await reviewShipment(deps(), id);
    expect(again).toMatchObject({ kind: 'reviewed', proposed: [] });
    const open = await rawDb(db)
      .select()
      .from(schema.checks)
      .where(and(eq(schema.checks.subjectId, id), eq(schema.checks.status, 'open')));
    expect(open).toHaveLength(2);
  });

  it('an all-in quote that priced the storage in never flags it', async () => {
    const id = await shipment('KCS-20001');
    await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-2001',
        customerId: alNoor,
        shipmentId: id,
        status: 'won',
        selectedOptionIndex: 0,
        options: [
          {
            label: 'All-in',
            totalMinor: 500_000,
            currency: 'AED',
            lines: [
              { code: 'FRT', label: 'Freight', costMinor: 300_000, sellMinor: 340_000 },
              { code: 'STORAGE', label: 'Storage', costMinor: 50_000, sellMinor: 60_000 },
            ],
          },
        ],
      });
    await supplierInvoice(id, 'INV-3001', [
      ['Ocean freight', 'FREIGHT', 300_000],
      ['Storage 5 days', 'STORAGE', 50_000],
    ]);
    await customerInvoice(id, 'KCS-INV-30001', [['All-in freight', 'FREIGHT', 500_000]]);
    expect(await reviewShipment(deps(), id)).toMatchObject({
      kind: 'reviewed',
      unbilled: 0,
      belowFloor: false,
    });
  });

  it('not invoiced and delivered 3 days ago: wait; a credit note nets the cost', async () => {
    const early = await shipment('KCS-20002', { ata: new Date(now.getTime() - 3 * DAY) });
    await supplierInvoice(early, 'INV-3002', [['Storage', 'STORAGE', 80_000]]);
    expect(await reviewShipment(deps(), early)).toEqual({ kind: 'not_due' });

    const netted = await shipment('KCS-20003', { stage: 'closed', closedAt: new Date(now.getTime() - DAY) });
    await supplierInvoice(netted, 'INV-3003', [['Storage', 'STORAGE', 80_000]]);
    await supplierInvoice(netted, 'CN-3003', [['Storage refund', 'STORAGE', 80_000]], {
      documentKind: 'credit_note',
    });
    await customerInvoice(netted, 'KCS-INV-30003', [['Freight', 'FREIGHT', 100_000]]);
    expect(await reviewShipment(deps(), netted)).toMatchObject({ kind: 'reviewed', unbilled: 0 });
  });

  it('a rejected billing is not proposed again', async () => {
    const id = await shipment('KCS-20004', { stage: 'closed', closedAt: new Date(now.getTime() - DAY) });
    await supplierInvoice(id, 'INV-3004', [['Inspection', 'INSPECTION', 45_000]]);
    await customerInvoice(id, 'KCS-INV-30004', [['Freight', 'FREIGHT', 200_000]]);
    const first = await reviewShipment(deps(), id);
    if (first.kind !== 'reviewed') throw new Error('expected a review');
    await rawDb(db)
      .update(schema.approvals)
      .set({ status: 'rejected' })
      .where(eq(schema.approvals.id, first.proposed[0]!));
    // A person chose not to bill it: no second proposal, and no finding coming back every day.
    expect(await reviewShipment(deps(), id)).toMatchObject({ kind: 'reviewed', unbilled: 0, proposed: [] });
    expect((await costControlRepo.shipmentMoney(scope, id)).findings).toEqual([]);
  });

  it('a billing that went out counts as billed: the finding does not come back', async () => {
    const id = await shipment('KCS-20006', { stage: 'closed', closedAt: new Date(now.getTime() - DAY) });
    await supplierInvoice(id, 'INV-3006', [['Storage', 'STORAGE', 80_000]]);
    await customerInvoice(id, 'KCS-INV-30006', [['Freight', 'FREIGHT', 200_000]]);
    const first = await reviewShipment(deps(), id);
    if (first.kind !== 'reviewed') throw new Error('expected a review');
    await rawDb(db)
      .update(schema.approvals)
      .set({ status: 'executed' })
      .where(eq(schema.approvals.id, first.proposed[0]!));
    expect(await reviewShipment(deps(), id)).toMatchObject({ kind: 'reviewed', unbilled: 0, proposed: [] });
    const money = await costControlRepo.shipmentMoney(scope, id);
    expect(money.findings).toEqual([]);
    expect(money.financials).toMatchObject({ billedTotalMinor: 280_000 });
  });

  it('a carrier charge above the quoted cost line is a finding', async () => {
    const id = await shipment('KCS-20005', { stage: 'closed', closedAt: new Date(now.getTime() - DAY) });
    await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-2005',
        customerId: alNoor,
        shipmentId: id,
        status: 'won',
        selectedOptionIndex: 0,
        options: [
          {
            label: 'Haulage',
            totalMinor: 300_000,
            currency: 'AED',
            costLines: [
              {
                chargeCode: 'TRANSPORT_LOCAL',
                description: 'Haulage',
                amountMinor: 240_000,
                currency: 'AED',
              },
            ],
          },
        ],
      });
    await supplierInvoice(id, 'INV-3005', [['Haulage', 'TRANSPORT_LOCAL', 310_000]]);
    await customerInvoice(id, 'KCS-INV-30005', [['Haulage', 'TRANSPORT_LOCAL', 360_000]]);
    await reviewShipment(deps(), id);
    const money = await costControlRepo.shipmentMoney(scope, id);
    expect(money.findings.map((f) => f.kind)).toEqual(['invoice_vs_expected_cost']);
    expect(money.findings[0]!.details).toMatchObject({
      chargeCode: 'TRANSPORT_LOCAL',
      differenceMinor: 70_000,
    });
  });

  it('the daily scan looks at delivered and closed shipments of the last 30 days', async () => {
    const out = await scanClosing(deps());
    expect(out.reviewed).toBeGreaterThanOrEqual(4);
  });
});
