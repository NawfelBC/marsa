import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { forTenant, systemContext } from '@marsa/db';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { afterAll, describe, expect, it } from 'vitest';
import { proposeApproval } from './propose';

// A crew draft becomes one approval and notifies the department's deciders (M4).
const db = testDb();
afterAll(() => db.close());

describe('proposeApproval', () => {
  it('creates once and notifies the people who may decide it, in its department', async () => {
    const t = await createTestTenant(db);
    const sales = await createTestUser(db, t.id, { role: 'staff', department: 'sales' });
    await createTestUser(db, t.id, { role: 'staff', department: 'operations' });
    const sent: InternalMessage[] = [];
    const notifier: Notifier = { notify: async (m) => (sent.push(m), { emailed: [], notified: [] }) };
    const deps = {
      scope: forTenant(db, systemContext(t.id, newTraceId(), 'pricing_officer')),
      notifier,
      rules: DEFAULT_RULES,
      now: new Date(),
    };
    const input = {
      crewRoleKey: 'sales_coordinator' as const,
      kind: 'send_email' as const,
      title: 'Check in with Al Fajr',
      summary: 'No orders for 60 days',
      payload: {
        message: { channel: 'email', to: [{ email: 'ops@alfajr.ae' }], subject: 'Hello', body: 'Hi' },
      },
      idempotencyKey: `checkin:${newTraceId()}`,
    };
    const first = await proposeApproval(deps, input);
    expect(first.created).toBe(true);
    expect(first.notified).toEqual([sales.id]);
    expect(sent[0]).toMatchObject({
      kind: 'approval_assigned',
      channels: ['in_app'],
      link: `/app/approvals/${first.id}`,
    });
    const again = await proposeApproval(deps, input);
    expect(again).toEqual({ id: first.id, created: false, notified: [] });
    expect(sent).toHaveLength(1);
  });
});
