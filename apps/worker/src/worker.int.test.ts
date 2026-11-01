import { Writable } from 'node:stream';
import { createLogger } from '@marsa/observability';
import { handleOf, rawDb } from '@marsa/db/admin';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HEARTBEAT_JOB } from './jobs/heartbeat';
import { createWorker, type Worker } from './worker';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const lines: Record<string, unknown>[] = [];
const destination = new Writable({
  write(chunk: Buffer, _enc, done) {
    for (const line of chunk.toString().split('\n').filter(Boolean))
      lines.push(JSON.parse(line) as Record<string, unknown>);
    done();
  },
});

let worker: Worker;

beforeAll(async () => {
  worker = createWorker({
    databaseUrl: TEST_DATABASE_URL,
    log: createLogger({ service: 'test', env: 'test', level: 'debug', destination }),
    version: 'test',
    healthPort: 0,
    heartbeatIntervalMs: 200,
    pollingIntervalSeconds: 0.5,
  });
  await worker.start();
});

afterAll(async () => {
  await worker.stop();
});

async function heartbeatRow() {
  const result = await rawDb(worker.db).execute<{ last_beat_at: Date; last_job_at: Date | null }>(
    sql`select last_beat_at, last_job_at from worker_heartbeats where instance_id = ${worker.instanceId}`,
  );
  return result.rows[0];
}

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('worker', () => {
  it('writes its heartbeat row on start and keeps it fresh', async () => {
    const first = await waitFor(heartbeatRow);
    const later = await waitFor(async () => {
      const row = await heartbeatRow();
      return row && new Date(row.last_beat_at) > new Date(first.last_beat_at) ? row : null;
    });
    expect(new Date(later.last_beat_at).getTime()).toBeGreaterThan(new Date(first.last_beat_at).getTime());
  });

  it('processes the heartbeat job through pg-boss with the trace carried into logs', async () => {
    const traceId = '01JBCDEFGHJKMNPQRS7K2Q9XH4';
    const jobId = await worker.boss.send(HEARTBEAT_JOB, { traceId });
    expect(jobId).toBeTruthy();
    const row = await waitFor(async () => {
      const r = await heartbeatRow();
      return r?.last_job_at ? r : null;
    });
    expect(row.last_job_at).not.toBeNull();
    const succeeded = await waitFor(async () =>
      lines.find((l) => l.event === 'job.succeeded' && l.traceId === traceId),
    );
    expect(succeeded).toMatchObject({ job: { name: HEARTBEAT_JOB, id: jobId, attempt: 1 } });
  });

  it('reports healthy once heartbeats flow', () => {
    expect(worker.healthy()).toBe(true);
  });

  it('refuses to start against a database without the schema', async () => {
    const admin = handleOf(worker.db).pool;
    // Named per process: two sessions running this suite on one Postgres must not share it.
    const name = `marsa_empty_${process.pid}`;
    await admin.query(`drop database if exists ${name}`);
    await admin.query(`create database ${name}`);
    const empty = createWorker({
      // Whatever the test database is called (a session may run on its own copy).
      databaseUrl: TEST_DATABASE_URL.replace(/\/[^/?]+(\?|$)/, `/${name}$1`),
      log: createLogger({ service: 'test', env: 'test', level: 'fatal', destination }),
      version: 'test',
      healthPort: 0,
    });
    await expect(empty.start()).rejects.toThrow(/pnpm db:migrate/);
    await empty.db.close();
    await admin.query(`drop database if exists ${name}`);
  });

  it('registers the heartbeat schedule', async () => {
    const schedules = await worker.boss.getSchedules();
    expect(schedules.map((s) => s.name)).toContain(HEARTBEAT_JOB);
  });
});
