import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { createLogger } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { approvalsExpireJob } from './jobs/approvals-housekeeping';

// An expired quote approval (02 §2.5.3): the quote becomes expired and the sales team is told, with a
// link to price it again.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
const sent: InternalMessage[] = [];
const notifier: Notifier = { notify: async (m) => (sent.push(m), { emailed: [], notified: [] }) };

describe('approvals.expire', () => {
  it('an expired quote draft tells the sales team, with a link to re-price it', async () => {
    const suffix = newTraceId().slice(-8).toLowerCase();
    const [t] = await rawDb(db)
      .insert(schema.tenants)
      .values({ name: `Expire ${suffix}`, slug: `expire-${suffix}`, refPrefix: 'EXP' })
      .returning({ id: schema.tenants.id });
    const [sales] = await rawDb(db)
      .insert(schema.users)
      .values({
        tenantId: t!.id,
        email: `sales-${suffix}@exp.test`,
        name: 'Sara Sales',
        role: 'staff',
        department: 'sales',
      })
      .returning({ id: schema.users.id });
    await rawDb(db)
      .insert(schema.users)
      .values({
        tenantId: t!.id,
        email: `ops-${suffix}@exp.test`,
        name: 'Omar Ops',
        role: 'staff',
        department: 'operations',
      });
    const [quote] = await rawDb(db)
      .insert(schema.quotes)
      .values({ tenantId: t!.id, number: 'Q-3001', status: 'pending_approval', sourceChannel: 'email' })
      .returning({ id: schema.quotes.id });
    const payload = { quoteId: quote!.id };
    await rawDb(db)
      .insert(schema.approvals)
      .values({
        tenantId: t!.id,
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Quote ready: Air DXB → FRA',
        payload,
        originalPayload: payload,
        idempotencyKey: newTraceId(),
        traceId: newTraceId(),
        expiresAt: new Date('2000-01-01T00:00:00Z'),
      });
    await approvalsExpireJob({
      db,
      system: () => asSystem(db),
      clock: fixedClock(new Date()),
      log,
      notifier,
    })();
    const [q] = await rawDb(db)
      .select({ status: schema.quotes.status })
      .from(schema.quotes)
      .where(eq(schema.quotes.id, quote!.id));
    expect(q!.status).toBe('expired');
    const notice = sent.find((m) => m.tenantId === t!.id);
    expect(notice).toMatchObject({
      title: '“Quote ready: Air DXB → FRA” expired before anyone sent it',
      link: `/app/quotes/${quote!.id}`,
      recipients: [{ userId: sales!.id }],
    });
  });
});
