import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { createLogger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { wrapHandler, type JobPayload } from './job-runner';
import { crewAttention } from './jobs/crew-attention';

// "A crew member needing attention" (02 §2.13): a crew job that fails for good tells the tenant's managers
// and owners, once in six hours; a retry, or a job of no crew member, tells nobody.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db = connect(url, { max: 2 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, done) => done() }),
});
const clock = fixedClock(new Date());
const sent: InternalMessage[] = [];
// Writes the in-app rows like internalNotify, so "once in six hours" sees them.
const notifier: Notifier = {
  notify: async (m) => {
    sent.push(m);
    await rawDb(db)
      .insert(schema.notifications)
      .values(
        m.recipients.map((r) => ({
          tenantId: m.tenantId!,
          userId: (r as { userId: string }).userId,
          kind: m.kind,
          title: m.title,
          link: m.link ?? null,
        })),
      );
    return { emailed: [], notified: [] };
  },
};

async function tenant() {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Attn ${suffix}`, slug: `attn-${suffix}`, refPrefix: 'ATT' })
    .returning({ id: schema.tenants.id });
  const people = await rawDb(db)
    .insert(schema.users)
    .values(
      (['owner', 'manager', 'staff'] as const).map((role) => ({
        tenantId: t!.id,
        email: `${role}-${suffix}@attn.test`,
        name: `${role} ${suffix}`,
        role,
      })),
    )
    .returning({ id: schema.users.id, role: schema.users.role });
  return { id: t!.id, people };
}

const job = (tenantId: string, retryCount: number): Job<JobPayload> =>
  ({
    id: crypto.randomUUID(),
    data: { tenantId, traceId: newTraceId() },
    retryCount,
  }) as unknown as Job<JobPayload>;

describe('crew attention notices', () => {
  const deps = { log, system: () => asSystem(db), attention: crewAttention({ db, notifier, clock, log }) };
  const failing = (name: string) =>
    wrapHandler(name, deps, { retryLimit: 1 }, async () => {
      throw new Error('The mailbox token expired');
    });

  it('the final failure of a crew job tells owners and managers, once in six hours', async () => {
    const t = await tenant();
    const run = failing('message.received');
    await expect(run([job(t.id, 0)])).rejects.toThrow();
    expect(sent.filter((m) => m.tenantId === t.id)).toEqual([]);
    await expect(run([job(t.id, 1)])).rejects.toThrow();
    await expect(run([job(t.id, 1)])).rejects.toThrow();
    const notices = sent.filter((m) => m.tenantId === t.id);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      kind: 'crew_attention',
      title: 'Operations Coordinator needs attention',
      link: '/app/crew/operations_coordinator',
    });
    const leads = t.people.filter((p) => p.role !== 'staff').map((p) => ({ userId: p.id }));
    expect(notices[0]!.recipients).toEqual(expect.arrayContaining(leads));
    expect(notices[0]!.recipients).toHaveLength(2);
  });

  it('a job that belongs to no crew member tells nobody', async () => {
    const t = await tenant();
    await expect(failing('ops.alerts_check')([job(t.id, 1)])).rejects.toThrow();
    expect(sent.filter((m) => m.tenantId === t.id)).toEqual([]);
  });
});
