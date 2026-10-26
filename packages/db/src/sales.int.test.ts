import { newTraceId } from '@marsa/core/trace';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { salesRepo } from './repos';
import { forTenant, systemContext, unwrap } from './scope';
import { approvals, connections, messages, organizations, quotes } from './schema';

// The Sales Coordinator's follow-up candidates (02 §3.8): a step whose follow-up exists in any state
// is not drafted again (a rejected one never comes back every hour), and a quote requested on WhatsApp
// has nobody to email.

const db = testDb();
afterAll(() => db.close());
let t: TestTenant;
let customerId: string;
let connectionId: string;
const scope = () => forTenant(db, systemContext(t.id, newTraceId()));

async function quote(number: string, over: Partial<typeof quotes.$inferInsert> = {}) {
  const [row] = await unwrap(db)
    .insert(quotes)
    .values({ tenantId: t.id, number, customerId, status: 'sent', sentAt: new Date(), ...over })
    .returning({ id: quotes.id });
  return row!.id;
}

async function followup(
  quoteId: string,
  step: number,
  status: 'pending' | 'rejected' | 'executed' | 'copied',
) {
  await unwrap(db)
    .insert(approvals)
    .values({
      tenantId: t.id,
      crewRoleKey: 'sales_coordinator',
      kind: 'send_followup',
      title: 'Follow-up',
      status,
      payload: {},
      originalPayload: {},
      requiredRole: 'staff',
      subjectType: 'quote',
      subjectId: quoteId,
      idempotencyKey: `send_followup:${quoteId}:${step}`,
      traceId: newTraceId(),
    });
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Follow-up Forwarding' });
  const [org] = await unwrap(db)
    .insert(organizations)
    .values({ tenantId: t.id, name: 'Kite Imports', nameNormalized: 'kite imports', kind: 'customer' })
    .returning({ id: organizations.id });
  customerId = org!.id;
  const [conn] = await unwrap(db)
    .insert(connections)
    .values({ tenantId: t.id, kind: 'whatsapp_simulator', status: 'connected', displayName: 'WhatsApp' })
    .returning({ id: connections.id });
  connectionId = conn!.id;
});

describe('follow-up candidates', () => {
  it("a step's follow-up in any state blocks that step; an executed one lets the next step come", async () => {
    const rejected = await quote('Q-7001');
    await followup(rejected, 1, 'rejected');
    const copied = await quote('Q-7002');
    await followup(copied, 1, 'copied');
    const moved = await quote('Q-7003', { followupCount: 1, lastFollowupAt: new Date() });
    await followup(moved, 1, 'executed');
    const fresh = await quote('Q-7004');
    const byNumber = new Map((await salesRepo.followupCandidates(scope())).map((c) => [c.number, c]));
    expect(byNumber.get('Q-7001')?.openFollowup).toBe(true);
    expect(byNumber.get('Q-7002')?.openFollowup).toBe(true);
    expect(byNumber.get('Q-7003')?.openFollowup).toBe(false);
    expect(byNumber.get('Q-7004')?.openFollowup).toBe(false);
    void fresh;
  });

  it('a quote requested on WhatsApp has no email to follow up and no thread to reply in', async () => {
    const [request] = await unwrap(db)
      .insert(messages)
      .values({
        tenantId: t.id,
        connectionId,
        channel: 'whatsapp',
        direction: 'inbound',
        externalId: `wa-${newTraceId()}`,
        fromAddress: '+971501234567',
        bodyText: 'Price for 2 pallets to Riyadh?',
        receivedAt: new Date(),
      })
      .returning({ id: messages.id });
    await quote('Q-7005', { requestMessageId: request!.id, sourceChannel: 'whatsapp' });
    const c = (await salesRepo.followupCandidates(scope())).find((x) => x.number === 'Q-7005')!;
    expect(c.contactEmail).toBeNull();
    expect(c.requestMessageId).toBeNull();
  });
});
