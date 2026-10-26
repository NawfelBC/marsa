import { newTraceId } from '@marsa/core/trace';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { documentsRepo } from './repos';
import { unwrap } from './scope';
import { approvals, documentRequirements, documents, files, shipmentEvents, shipments } from './schema';

// The shipment's document viewer (02 §2.6): "Mark verified" confirms what was read; "Not needed" waives
// a missing document with a reason and withdraws the chase that waited only for it (02 §3.3).

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T05:46:00Z');
let t: TestTenant;
let shipmentId: string;

async function requirement(docType: 'commercial_invoice' | 'packing_list', status: 'missing' | 'received') {
  const [r] = await unwrap(db)
    .insert(documentRequirements)
    .values({
      tenantId: t.id,
      shipmentId,
      docType,
      label: docType === 'packing_list' ? 'Packing list' : 'Commercial invoice',
      requiredForStage: 'customs',
      status,
    })
    .returning({ id: documentRequirements.id });
  return r!.id;
}

async function chaseFor(requirementIds: string[]) {
  const [row] = await unwrap(db)
    .insert(approvals)
    .values({
      tenantId: t.id,
      crewRoleKey: 'shipment_controller',
      kind: 'send_chase',
      title: 'Chase: documents missing',
      payload: { requirementId: requirementIds[0], alsoRequirementIds: requirementIds.slice(1) },
      originalPayload: {},
      idempotencyKey: newTraceId(),
      traceId: newTraceId(),
    })
    .returning({ id: approvals.id });
  return row!.id;
}

const statusOf = async (id: string) =>
  (
    await unwrap(db)
      .select({ s: approvals.status, n: approvals.decisionNote })
      .from(approvals)
      .where(eq(approvals.id, id))
  )[0];

beforeAll(async () => {
  t = await createTestTenant(db);
  const [s] = await unwrap(db)
    .insert(shipments)
    .values({ tenantId: t.id, ref: 'DP-1', mode: 'sea_fcl', direction: 'import', stage: 'in_transit' })
    .returning({ id: shipments.id });
  shipmentId = s!.id;
});

const who = () => ({ userId: t.owner.id, userName: 'Sara Ahmed', now });

describe('waiving a missing document', () => {
  it('needs it missing; withdraws every chase asking for it (a combined one is drafted again for the rest)', async () => {
    const list = await requirement('packing_list', 'missing');
    const invoice = await requirement('commercial_invoice', 'missing');
    const alone = await chaseFor([list]);
    const combined = await chaseFor([list, invoice]);
    expect(
      await documentsRepo.waiveRequirement(t.scope, {
        shipmentId,
        requirementId: list,
        reason: 'Shipped without one',
        ...who(),
      }),
    ).toBe(true);
    expect(await statusOf(alone)).toEqual({ s: 'cancelled', n: 'not needed' });
    expect(await statusOf(combined)).toEqual({ s: 'cancelled', n: 'not needed' });
    const [req] = await unwrap(db)
      .select()
      .from(documentRequirements)
      .where(eq(documentRequirements.id, list));
    expect(req).toMatchObject({
      status: 'waived',
      waivedBy: t.owner.id,
      waivedReason: 'Shipped without one',
    });
    const events = await unwrap(db)
      .select()
      .from(shipmentEvents)
      .where(eq(shipmentEvents.shipmentId, shipmentId));
    expect(events.map((e) => e.title)).toContain('Packing list marked not needed by Sara Ahmed');
    // Twice is once.
    expect(
      await documentsRepo.waiveRequirement(t.scope, {
        shipmentId,
        requirementId: list,
        reason: 'again',
        ...who(),
      }),
    ).toBe(false);
  });
});

describe('Mark verified', () => {
  it('verifies the document and the requirement it satisfies; nothing read cannot be verified', async () => {
    const [file] = await unwrap(db)
      .insert(files)
      .values({
        tenantId: t.id,
        storageKey: `t/${newTraceId()}`,
        filename: 'ci.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: newTraceId(),
        source: 'upload',
      })
      .returning({ id: files.id });
    const [read, unread] = await unwrap(db)
      .insert(documents)
      .values([
        {
          tenantId: t.id,
          fileId: file!.id,
          shipmentId,
          docType: 'commercial_invoice',
          status: 'extracted',
          pageStart: 1,
          pageEnd: 1,
        },
        {
          tenantId: t.id,
          fileId: file!.id,
          shipmentId,
          docType: 'packing_list',
          status: 'received',
          pageStart: 2,
          pageEnd: 2,
        },
      ])
      .returning({ id: documents.id });
    const req = await requirement('commercial_invoice', 'received');
    await unwrap(db)
      .update(documentRequirements)
      .set({ documentId: read!.id })
      .where(eq(documentRequirements.id, req));
    expect(await documentsRepo.verifyDocument(t.scope, { shipmentId, documentId: read!.id, ...who() })).toBe(
      true,
    );
    const page = await documentsRepo.documentPage(t.scope, shipmentId, req);
    expect(page?.requirement?.status).toBe('verified');
    expect(page?.document).toMatchObject({ status: 'verified', verifiedBy: t.owner.id });
    expect(page?.file?.filename).toBe('ci.pdf');
    expect(
      await documentsRepo.verifyDocument(t.scope, { shipmentId, documentId: unread!.id, ...who() }),
    ).toBe(false);
  });
});
