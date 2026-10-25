import { newTraceId } from '@marsa/core/trace';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { chasesRepo } from './repos';
import { unwrap } from './scope';
import { approvals, connections, documentRequirements, messages, shipments } from './schema';

// What the Shipment Controller knows before drafting a chase (02 §3.3): a chase a person turned down is
// not drafted again straight away, and only the chased party's reply restarts the 24-hour wait.

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T05:46:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
let t: TestTenant;
let shipmentId: string;
let requirementId: string;
let connectionId: string;

const candidate = async () =>
  (await chasesRepo.chaseCandidates(t.scope, { shipmentId, now })).find(
    (c) => c.requirementId === requirementId,
  )!;

async function chase(status: string, decidedAt: Date) {
  const [row] = await unwrap(db)
    .insert(approvals)
    .values({
      tenantId: t.id,
      crewRoleKey: 'shipment_controller',
      kind: 'send_chase',
      title: 'Chase: commercial invoice missing',
      status: status as 'rejected',
      payload: {
        requirementId,
        alsoRequirementIds: [],
        message: {
          channel: 'email',
          to: [{ email: 'chen@shipper.example', name: 'Ms. Chen' }],
          subject: 'CI',
          body: 'x',
        },
      },
      originalPayload: {},
      idempotencyKey: newTraceId(),
      decidedAt,
      traceId: newTraceId(),
    })
    .returning({ id: approvals.id });
  return row!.id;
}

async function inbound(from: string, receivedAt: Date) {
  await unwrap(db).insert(messages).values({
    tenantId: t.id,
    connectionId,
    channel: 'email',
    direction: 'inbound',
    externalId: newTraceId(),
    fromAddress: from,
    shipmentId,
    receivedAt,
  });
}

beforeAll(async () => {
  t = await createTestTenant(db);
  const [s] = await unwrap(db)
    .insert(shipments)
    .values({ tenantId: t.id, ref: 'TC-1', mode: 'sea_fcl', direction: 'import', stage: 'in_transit' })
    .returning({ id: shipments.id });
  shipmentId = s!.id;
  const [r] = await unwrap(db)
    .insert(documentRequirements)
    .values({
      tenantId: t.id,
      shipmentId,
      docType: 'commercial_invoice',
      label: 'Commercial invoice',
      requiredForStage: 'customs',
      lastChasedAt: hoursAgo(30),
      chaseCount: 1,
    })
    .returning({ id: documentRequirements.id });
  requirementId = r!.id;
  const [c] = await unwrap(db)
    .insert(connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: connections.id });
  connectionId = c!.id;
});

describe('chase candidates (02 §3.3)', () => {
  it('a reply from someone else on the shipment does not restart the wait; the chased contact’s does', async () => {
    await chase('executed', hoursAgo(30));
    await inbound('tracking@carrier.example', hoursAgo(5));
    expect((await candidate()).lastReplyAt).toBeNull();
    await inbound('Chen@Shipper.example', hoursAgo(3));
    expect((await candidate()).lastReplyAt).toEqual(hoursAgo(3));
  });

  it('a chase turned down in the last 3 days covers the document; an older refusal does not', async () => {
    await unwrap(db).delete(approvals).where(eq(approvals.tenantId, t.id));
    const id = await chase('rejected', hoursAgo(10));
    expect((await candidate()).openChase).toBe(true);
    await unwrap(db)
      .update(approvals)
      .set({ decidedAt: hoursAgo(80) })
      .where(eq(approvals.id, id));
    expect((await candidate()).openChase).toBe(false);
  });

  it('a draft copied to send by hand covers it for a day', async () => {
    await unwrap(db).delete(approvals).where(eq(approvals.tenantId, t.id));
    const id = await chase('copied', hoursAgo(2));
    expect((await candidate()).openChase).toBe(true);
    await unwrap(db)
      .update(approvals)
      .set({ decidedAt: hoursAgo(25) })
      .where(eq(approvals.id, id));
    expect((await candidate()).openChase).toBe(false);
  });
});
