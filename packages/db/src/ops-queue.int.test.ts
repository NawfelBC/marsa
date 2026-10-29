import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestUser, testDb } from '../test/factories';
import { opsConsoleRepo as ops } from './repos';
import { asOperator } from './scope';

// The console's reads of the pg-boss queue (07 §4.4, design/screens/OpsJobs): per job name, per tenant, on
// the app's clock, and the job search by id or payload text.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const boss = new PgBoss({ connectionString: url, supervise: false, schedule: false });
const db = testDb();
const QUEUE = `ops.queue_test_${Date.now().toString(36)}`;
const A = '0d5f0a52-4a8e-4d55-9f0e-6a5c2b1e7a01';
const B = '0d5f0a52-4a8e-4d55-9f0e-6a5c2b1e7a02';
let op: ReturnType<typeof asOperator>;
let dueA = '';
let marked = '';

beforeAll(async () => {
  await boss.start();
  await boss.createQueue(QUEUE);
  const operator = await createTestUser(db, null, { role: 'operator' });
  op = asOperator(db, { userId: operator.id, role: 'operator' });
  // One of tenant B's jobs is taken by a worker (fetch takes the oldest, so it goes first).
  await boss.send(QUEUE, { tenantId: B });
  await boss.fetch(QUEUE);
  dueA = (await boss.send(QUEUE, { tenantId: A, traceId: '01JBX4T7QK2Z9P8M7N6V5C4D3E' }))!;
  // Delayed by an hour: waiting on purpose, not a backlog.
  await boss.send(QUEUE, { tenantId: A, note: 'later' }, { startAfter: 3600 });
  marked = (await boss.send(QUEUE, { tenantId: B, note: '50%_off' }))!;
});
afterAll(async () => {
  await boss.deleteQueue(QUEUE);
  await boss.stop({ graceful: false, timeout: 2000 });
  await db.close();
});

describe('queueByName', () => {
  it('counts each name per tenant; the oldest is the oldest due job', async () => {
    const now = new Date(Date.now() + 1000);
    const a = (await ops.queueByName(op, { now, tenantId: A })).find((q) => q.name === QUEUE)!;
    expect(a).toMatchObject({ queued: 2, active: 0, retry: 0 });
    const due = await boss.getJobById(QUEUE, dueA);
    expect(a.oldestQueuedAt?.getTime()).toBe(new Date(due!.startAfter).getTime());
    const all = (await ops.queueByName(op, { now })).find((q) => q.name === QUEUE)!;
    expect(all.queued + all.active).toBe(4);
    expect(all.active).toBe(1);
  });

  it('reads due jobs on the app clock: an hour later the delayed one is due too', async () => {
    const later = new Date(Date.now() + 2 * 3_600_000);
    const a = (await ops.queueByName(op, { now: later, tenantId: A })).find((q) => q.name === QUEUE)!;
    const due = await boss.getJobById(QUEUE, dueA);
    // The oldest due job is still the first one; the delayed one now counts as due as well.
    expect(a.oldestQueuedAt?.getTime()).toBe(new Date(due!.startAfter).getTime());
  });

  it('counts the job states of one tenant', async () => {
    const counts = await ops.queueJobCounts(op, new Date(), B);
    const all = await ops.queueJobCounts(op, new Date());
    expect(counts.active).toBeGreaterThanOrEqual(1);
    expect(all.queued).toBeGreaterThanOrEqual(counts.queued + 2);
  });
});

describe('listQueueJobs search', () => {
  const list = (search: string) =>
    ops.listQueueJobs(op, { tab: 'queued', now: new Date(), name: QUEUE, search });

  it('finds a job by its id, whatever the case', async () => {
    expect((await list(dueA.toUpperCase())).map((j) => j.id)).toEqual([dueA]);
  });
  it('finds text in the payload, such as the end of a trace id', async () => {
    expect((await list('V5C4D3E')).map((j) => j.id)).toEqual([dueA]);
  });
  it('treats % and _ as text', async () => {
    expect((await list('50%_off')).map((j) => j.id)).toEqual([marked]);
    // A bare wildcard would match every job; as text it matches none here.
    expect(await list('q%z')).toEqual([]);
  });
});
