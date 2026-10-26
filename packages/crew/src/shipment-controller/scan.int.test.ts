import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  documentsRepo,
  forTenant,
  organizationsRepo,
  shipmentsRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '@marsa/db/testing';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { scanRequirements, type ControllerDeps } from './scan-requirements';

// The Shipment Controller (02 §3.3) end to end with recorded Gemini answers: the KCS-10318 chase to
// Ningbo Hengda (the mockup's content structure), never twice, one combined chase per contact, withdrawn
// when the document arrives (D10), and a person takes over after three chases or with no one to ask.
// Set MARSA_RECORD=1 (with GEMINI_API_KEY) to record new answers.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 300_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;

const db = testDb();
afterAll(() => db.close());
// Tuesday 27 October 2026, 09:46 Dubai.
const now = new Date('2026-10-27T05:46:00Z');
const sent: InternalMessage[] = [];
const notifier: Notifier = {
  notify: async (m) => {
    sent.push(m);
    return { emailed: [], notified: [] };
  },
};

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
let ningbo: string;
const deps = (): ControllerDeps => ({ scope, ai: runtime, notifier, rules: DEFAULT_RULES, now });
const scan = (shipmentId?: string) =>
  scanRequirements(deps(), { timeZone: 'Asia/Dubai', ...(shipmentId ? { shipmentId } : {}) });

async function shipment(ref: string, over: Partial<Parameters<typeof shipmentsRepo.createShipment>[1]> = {}) {
  return shipmentsRepo.createShipment(scope, {
    ref,
    mode: 'sea_fcl',
    direction: 'import',
    stage: 'in_transit',
    shipperId: ningbo,
    originCode: 'CNNGB',
    originName: 'Ningbo',
    destinationCode: 'AEJEA',
    destinationName: 'Jebel Ali',
    containers: [{ number: 'MSCU6612083', type: '40HC' }],
    etd: new Date('2026-10-12T04:00:00Z'),
    eta: new Date('2026-10-29T04:00:00Z'),
    ...over,
  });
}

async function missing(
  shipmentId: string,
  docType: 'commercial_invoice' | 'packing_list' | 'certificate_of_origin',
  label: string,
  over: Record<string, unknown> = {},
) {
  const [r] = await rawDb(db)
    .insert(schema.documentRequirements)
    .values({
      tenantId: t.id,
      shipmentId,
      docType,
      label,
      requiredForStage: 'customs',
      status: 'missing',
      ...over,
    })
    .returning({ id: schema.documentRequirements.id });
  return r!.id;
}

const chasesOf = (shipmentId: string) =>
  rawDb(db)
    .select()
    .from(schema.approvals)
    .where(and(eq(schema.approvals.shipmentId, shipmentId), eq(schema.approvals.kind, 'send_chase')));

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Bahar Freight Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'shipment_controller'));
  await rawDb(db).update(schema.tenants).set({ refPrefix: 'KCS' }).where(eq(schema.tenants.id, t.id));
  const org = await organizationsRepo.createOrganization(scope, {
    name: 'Ningbo Hengda Export Co.',
    kind: 'shipper',
    country: 'CN',
    emails: ['export@ningbohengda.example'],
  });
  ningbo = org.id;
  await organizationsRepo.createContact(scope, {
    organizationId: ningbo,
    name: 'Chen Li',
    salutation: 'Ms. Chen',
    email: 'chen@ningbohengda.example',
    isPrimary: true,
  });
});

describe('Shipment Controller (02 §3.3)', () => {
  let kcs10318: string;
  let invoiceReq: string;

  it('KCS-10318: one chase to Ms. Chen at Ningbo Hengda for the commercial invoice, urgent before arrival', async () => {
    kcs10318 = (await shipment('KCS-10318')).id;
    invoiceReq = await missing(kcs10318, 'commercial_invoice', 'Signed commercial invoice');
    const outcome = await scan(kcs10318);
    expect(outcome.drafted).toHaveLength(1);
    const approval = await approvalsRepo.getApproval(scope, outcome.drafted[0]!);
    expect(approval).toMatchObject({
      kind: 'send_chase',
      crewRoleKey: 'shipment_controller',
      title: 'Chase: signed commercial invoice missing',
      priority: 'urgent',
    });
    const message = approval!.payload.message as {
      to: Array<{ email: string; name: string }>;
      subject: string;
      body: string;
    };
    expect(message.to[0]).toMatchObject({ email: 'chen@ningbohengda.example', name: 'Ms. Chen' });
    expect(message.subject).toContain('KCS-10318');
    expect(message.body).toContain('Ms. Chen');
    expect(message.body).toContain('MSCU6612083');
    expect(message.body.toLowerCase()).toContain('commercial invoice');
    expect(message.body).toContain('29 October');
    // Arriving within 48 hours with a document missing blocks the shipment.
    expect((await shipmentsRepo.getShipment(scope, kcs10318))?.statusFlag).toBe('blocked');
    const timeline = await rawDb(db)
      .select()
      .from(schema.shipmentEvents)
      .where(
        and(eq(schema.shipmentEvents.shipmentId, kcs10318), eq(schema.shipmentEvents.kind, 'chase_drafted')),
      );
    expect(timeline).toHaveLength(1);
  });

  it('a second scan the same hour drafts nothing more (one open chase per requirement)', async () => {
    expect((await scan(kcs10318)).drafted).toEqual([]);
    expect(await chasesOf(kcs10318)).toHaveLength(1);
  });

  it('the document arriving withdraws the chase waiting for approval (D10)', async () => {
    const [file] = await rawDb(db)
      .insert(schema.files)
      .values({
        tenantId: t.id,
        storageKey: `test/${t.id}/${newTraceId()}.pdf`,
        filename: 'ci.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: newTraceId(),
        source: 'upload',
      })
      .returning({ id: schema.files.id });
    const [doc] = await documentsRepo.createDocuments(scope, {
      fileId: file!.id,
      messageId: null,
      shipmentId: null,
      segments: [
        {
          docType: 'commercial_invoice',
          docTypeConfidence: 0.97,
          isDraft: false,
          pageStart: 1,
          pageEnd: 1,
          status: 'extracted',
          extracted: {},
        },
      ],
    });
    await documentsRepo.attachToShipment(scope, { documentId: doc!.id, shipmentId: kcs10318, now });
    const [chase] = await chasesOf(kcs10318);
    expect(chase).toMatchObject({ status: 'cancelled', decisionNote: 'document received' });
    const [req] = await rawDb(db)
      .select()
      .from(schema.documentRequirements)
      .where(eq(schema.documentRequirements.id, invoiceReq));
    expect(req?.status).toBe('received');
  });

  it('one contact, several shipments: one combined chase, and never more than two a day', async () => {
    const a = (await shipment('KCS-10330', { containers: [{ number: 'MSCU7781120', type: '40HC' }] })).id;
    const b = (
      await shipment('KCS-10331', {
        containers: [{ number: 'TGHU8812340', type: '40HC' }],
        eta: new Date('2026-10-28T04:00:00Z'),
      })
    ).id;
    await missing(a, 'packing_list', 'Packing list');
    await missing(b, 'commercial_invoice', 'Commercial invoice');
    const outcome = await scan();
    expect(outcome.drafted).toHaveLength(1);
    const approval = await approvalsRepo.getApproval(scope, outcome.drafted[0]!);
    expect(approval?.payload.alsoRequirementIds).toHaveLength(1);
    const body = (approval!.payload.message as { body: string }).body;
    expect(body).toContain('KCS-10330');
    expect(body).toContain('KCS-10331');
    // A third shipment for the same contact the same day: already one chase today, a second is allowed...
    const c = (await shipment('KCS-10332', { containers: [{ number: 'OOLU8823411', type: '40HC' }] })).id;
    await missing(c, 'certificate_of_origin', 'Certificate of origin');
    expect((await scan(c)).drafted).toHaveLength(1);
    // ...a third is held back until tomorrow.
    const d = (await shipment('KCS-10333', { containers: [{ number: 'MRKU2290815', type: '40HC' }] })).id;
    await missing(d, 'packing_list', 'Packing list');
    expect(await scan(d)).toMatchObject({ drafted: [], heldBack: 1 });
  });

  it('after three chases a person takes over: attention, one notification', async () => {
    const e = (
      await shipment('KCS-10340', {
        containers: [{ number: 'MSKU4821930', type: '40HC' }],
        eta: new Date('2026-10-30T04:00:00Z'),
      })
    ).id;
    await missing(e, 'commercial_invoice', 'Commercial invoice', {
      chaseCount: 3,
      lastChasedAt: new Date('2026-10-22T06:00:00Z'),
    });
    const ops = await createTestUser(db, t.id, {
      role: 'staff',
      department: 'operations',
      email: `ops-${newTraceId().slice(-6)}@bahar.test`,
    });
    sent.length = 0;
    const outcome = await scan(e);
    expect(outcome).toMatchObject({ drafted: [], escalated: [e] });
    expect((await shipmentsRepo.getShipment(scope, e))?.statusFlag).toBe('attention');
    const notes = sent.filter((m) => m.kind === 'escalation');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      title: 'KCS-10340: documents still missing',
      recipients: [{ userId: ops.id }],
    });
    // Once only.
    expect((await scan(e)).escalated).toEqual([]);
  });

  it('a party with no address is handed to staff instead of chased', async () => {
    const nobody = await organizationsRepo.createOrganization(scope, {
      name: 'Silent Shipper Ltd',
      kind: 'shipper',
    });
    const f = (
      await shipment('KCS-10350', {
        shipperId: nobody.id,
        containers: [{ number: 'CMAU4471190', type: '40HC' }],
      })
    ).id;
    await missing(f, 'packing_list', 'Packing list');
    expect(await scan(f)).toMatchObject({ drafted: [], escalated: [f] });
  });
});

describe('the routine-chase policy (02 §2.5.3)', () => {
  it('unlocked and on: a first chase to a person on file goes to the executor without a person', async () => {
    // The same company, shipper and shipment as the first chase above, so the recorded draft answers.
    const other = await createTestTenant(db, { name: 'Bahar Freight Services' });
    await rawDb(db).update(schema.tenants).set({ refPrefix: 'KCS' }).where(eq(schema.tenants.id, other.id));
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: other.id, roleKey: 'shipment_controller', enabled: true, mode: 'normal' })
      .onConflictDoUpdate({
        target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
        set: { mode: 'normal' },
      });
    const crew = forTenant(db, systemContext(other.id, newTraceId(), 'shipment_controller'));
    const shipper = await organizationsRepo.createOrganization(crew, {
      name: 'Ningbo Hengda Export Co.',
      kind: 'shipper',
      country: 'CN',
      emails: ['export@ningbohengda.example'],
    });
    await organizationsRepo.createContact(crew, {
      organizationId: shipper.id,
      name: 'Chen Li',
      salutation: 'Ms. Chen',
      email: 'chen@ningbohengda.example',
      isPrimary: true,
    });
    const s = await shipmentsRepo.createShipment(crew, {
      ref: 'KCS-10318',
      mode: 'sea_fcl',
      direction: 'import',
      stage: 'in_transit',
      shipperId: shipper.id,
      originCode: 'CNNGB',
      originName: 'Ningbo',
      destinationCode: 'AEJEA',
      destinationName: 'Jebel Ali',
      containers: [{ number: 'MSCU6612083', type: '40HC' }],
      etd: new Date('2026-10-12T04:00:00Z'),
      eta: new Date('2026-10-29T04:00:00Z'),
    });
    await rawDb(db).insert(schema.documentRequirements).values({
      tenantId: other.id,
      shipmentId: s.id,
      docType: 'commercial_invoice',
      label: 'Signed commercial invoice',
      requiredForStage: 'customs',
      status: 'missing',
    });
    const rules = {
      ...DEFAULT_RULES,
      approvals: {
        ...DEFAULT_RULES.approvals,
        policies: {
          ...DEFAULT_RULES.approvals.policies,
          allowPolicyApprovals: true,
          autoSendRoutineChases: true,
        },
      },
    };
    const executed: string[] = [];
    sent.length = 0;
    const outcome = await scanRequirements(
      { scope: crew, ai: runtime, notifier, rules, now, execute: async (id) => void executed.push(id) },
      { timeZone: 'Asia/Dubai', shipmentId: s.id },
    );
    expect(outcome.drafted).toHaveLength(1);
    expect(executed).toEqual(outcome.drafted);
    expect(await approvalsRepo.getApproval(crew, outcome.drafted[0]!)).toMatchObject({
      status: 'approved',
      decisionNote: 'policy:autoSendRoutineChases',
    });
    // Nobody is asked to approve what a policy approved.
    expect(sent.filter((m) => m.kind === 'approval_assigned')).toEqual([]);
  });
});
