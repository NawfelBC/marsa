import { Writable } from 'node:stream';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createLogger, getContext } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { wrapHandler, type JobPayload } from './job-runner';

// The job wrapper's records (07 §3): job_events per run and error_events per failure, carrying the
// job's trace and tenant.

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db = connect(TEST_DATABASE_URL, { max: 2 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, done) => done() }),
});
const deps = { log, system: () => asSystem(db) };

function job(data: JobPayload, retryCount = 0): Job<JobPayload> {
  return {
    id: crypto.randomUUID(),
    name: 'test.job',
    data,
    retryCount,
    expireInSeconds: 60,
    heartbeatSeconds: null,
    signal: new AbortController().signal,
  };
}

const eventsOf = (traceId: string) =>
  rawDb(db).select().from(schema.jobEvents).where(eq(schema.jobEvents.traceId, traceId));
const errorsOf = (traceId: string) =>
  rawDb(db).select().from(schema.errorEvents).where(eq(schema.errorEvents.traceId, traceId));

describe('job runner records', () => {
  it('records started and succeeded with the duration, inside the job context', async () => {
    const traceId = newTraceId();
    let seen: string | undefined;
    const run = wrapHandler('test.job', deps, { retryLimit: 2 }, async () => {
      seen = getContext()?.traceId;
    });
    await run([job({ traceId, parentJobId: 'parent-1' })]);
    expect(seen).toBe(traceId);
    const events = await eventsOf(traceId);
    expect(events.map((e) => e.status).sort()).toEqual(['started', 'succeeded']);
    const succeeded = events.find((e) => e.status === 'succeeded')!;
    expect(succeeded).toMatchObject({ jobName: 'test.job', attempt: 1, parentJobId: 'parent-1' });
    expect(succeeded.durationMs).toBeGreaterThanOrEqual(0);
    expect(await errorsOf(traceId)).toEqual([]);
  });

  it('a failure below the retry limit is "retrying", at the limit "failed", each with an error event', async () => {
    const traceId = newTraceId();
    const run = wrapHandler('test.job', deps, { retryLimit: 1 }, async () => {
      throw new Error(`Carrier 4711 unreachable for ${crypto.randomUUID()}`);
    });
    await expect(run([job({ traceId }, 0)])).rejects.toThrow(/unreachable/);
    await expect(run([job({ traceId }, 1)])).rejects.toThrow(/unreachable/);
    const events = await eventsOf(traceId);
    expect(events.filter((e) => e.status !== 'started').map((e) => [e.status, e.attempt])).toEqual(
      expect.arrayContaining([
        ['retrying', 1],
        ['failed', 2],
      ]),
    );
    expect(events.find((e) => e.status === 'failed')?.error).toMatch(/Carrier 4711 unreachable/);
    const errors = await errorsOf(traceId);
    expect(errors).toHaveLength(2);
    // Different ids in the message, same bug: one group.
    expect(new Set(errors.map((e) => e.fingerprint)).size).toBe(1);
    expect(errors[0]).toMatchObject({ service: 'worker', kind: 'job' });
    expect(errors.map((e) => e.context.final).sort()).toEqual([false, true]);
  });

  it('carries the tenant of the job, and quiet jobs record failures only', async () => {
    const [tenant] = await rawDb(db).select({ id: schema.tenants.id }).from(schema.tenants).limit(1);
    const traceId = newTraceId();
    const ok = wrapHandler('test.quiet', deps, { retryLimit: 0, recordSuccess: false }, async () => {});
    await ok([job({ traceId, tenantId: tenant?.id ?? null })]);
    expect(await eventsOf(traceId)).toEqual([]);
    const failing = wrapHandler('test.quiet', deps, { retryLimit: 0, recordSuccess: false }, async () => {
      throw new Error('boom');
    });
    await expect(failing([job({ traceId, tenantId: tenant?.id ?? null })])).rejects.toThrow('boom');
    const events = await eventsOf(traceId);
    expect(events.map((e) => [e.status, e.tenantId])).toEqual([['failed', tenant?.id ?? null]]);
  });

  it('a failed record never hides the job outcome', async () => {
    const unreachable = connect('postgres://nobody@127.0.0.1:1/none', { max: 1 });
    const run = wrapHandler(
      'test.job',
      { log, system: () => asSystem(unreachable) },
      { retryLimit: 0 },
      async () => {},
    );
    await expect(run([job({ traceId: newTraceId() })])).resolves.toBeUndefined();
    await unreachable.close();
  });
});

describe('a paused demo crew (09 §3.4)', () => {
  it('holds the paused tenant’s job for later and runs everyone else’s', async () => {
    const deferred: Array<{ name: string; data: JobPayload }> = [];
    const ran: string[] = [];
    const paused = crypto.randomUUID();
    const other = crypto.randomUUID();
    const run = wrapHandler(
      'test.job',
      {
        ...deps,
        hold: {
          paused: async (tenantId) => (tenantId === paused ? 'demo_crew_paused' : null),
          defer: async (name, data, jobId) => {
            expect(jobId).toEqual(expect.any(String));
            deferred.push({ name, data });
          },
        },
      },
      { retryLimit: 2 },
      async (j) => {
        ran.push(String(j.data.tenantId ?? 'none'));
      },
    );
    const traceId = newTraceId();
    await run([job({ traceId, tenantId: paused }), job({ tenantId: other }), job({})]);
    expect(ran).toEqual([other, 'none']);
    expect(deferred).toEqual([{ name: 'test.job', data: { traceId, tenantId: paused } }]);
    // A held job is not a run: nothing recorded for it.
    expect(await eventsOf(traceId)).toEqual([]);
  });
});
