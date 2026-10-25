import { runWithContext } from '@marsa/observability';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createQueue, jobContext } from './queue';
import { JOBS } from './registry';

// The queue client (07 §1.2): payloads carry the context's trace, tenant and parent job; the tenant
// never comes from the caller.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const admin = new PgBoss({ connectionString: url, supervise: false, schedule: false });
const queue = createQueue({ connectionString: url, applicationName: 'marsa-jobs-test' });
const TENANT = '0b6f2a1e-4c3d-4e5f-9a8b-7c6d5e4f3a2b';

beforeAll(async () => {
  await admin.start();
  await admin.createQueue('eval.run', { retryLimit: JOBS['eval.run'].retryLimit });
});
afterAll(async () => {
  await queue.stop();
  await admin.stop({ graceful: false, timeout: 2000 });
});

describe('queue', () => {
  it('adds the trace, tenant and parent job of the context and ignores a payload tenant', async () => {
    const id = await runWithContext(
      {
        traceId: '01JBX4T7QK2Z9P8M7N6V5C4D3E',
        tenantId: TENANT,
        job: { name: 'p', id: 'parent', attempt: 1 },
      },
      () => queue.send('eval.run', { suite: 'smoke', tenantId: 'forged' }),
    );
    const job = await admin.getJobById('eval.run', id!);
    expect(job?.data).toEqual({
      suite: 'smoke',
      traceId: '01JBX4T7QK2Z9P8M7N6V5C4D3E',
      tenantId: TENANT,
      parentJobId: 'parent',
    });
    // A failed job (no retries left) can be retried, then cancelled while queued.
    const [fetched] = await admin.fetch('eval.run', { batchSize: 1 });
    expect(fetched?.id).toBe(id);
    await admin.fail('eval.run', id!, { reason: 'test' });
    expect((await admin.getJobById('eval.run', id!))?.state).toBe('failed');
    expect(await queue.retry('eval.run', [id!])).toBe(1);
    expect(await queue.cancel('eval.run', [id!])).toBe(1);
    expect(await queue.cancel('eval.run', [id!])).toBe(0);
  });

  it('passes a priority only when given, so a person’s job runs before housekeeping', async () => {
    const ctx = { traceId: '01JBX4T7QK2Z9P8M7N6V5C4D3E', tenantId: TENANT };
    const plain = await runWithContext(ctx, () => queue.send('eval.run', { suite: 'a' }));
    const urgent = await runWithContext(ctx, () => queue.send('eval.run', { suite: 'b' }, { priority: 10 }));
    expect((await admin.getJobById('eval.run', plain!))?.priority).toBe(0);
    expect((await admin.getJobById('eval.run', urgent!))?.priority).toBe(10);
    await queue.cancel('eval.run', [plain!, urgent!]);
  });

  it('a new trace links back to the trace that caused it', () => {
    const ctx = runWithContext({ traceId: '01JBX4T7QK2Z9P8M7N6V5C4D3E', tenantId: TENANT }, () =>
      jobContext({ newTrace: { traceId: '01JBX4T7QK2Z9P8M7N6V5C4D3F', causedByTraceId: 'old' } }),
    );
    expect(ctx).toEqual({
      traceId: '01JBX4T7QK2Z9P8M7N6V5C4D3F',
      causedByTraceId: 'old',
      tenantId: TENANT,
      parentJobId: null,
    });
  });

  it('refuses to send outside a context', async () => {
    await expect(queue.send('eval.run', {})).rejects.toThrow(/inside a request or job context/);
  });
});
