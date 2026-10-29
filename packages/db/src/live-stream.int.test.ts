import type { CrewEvent } from '@marsa/core/live';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { TEST_DATABASE_URL } from '../test/db';
import { createLiveListener, openLiveStream, type LiveListener } from './live-listener';
import { liveRepo } from './repos';

// The /api/live stream (FEATURES-WOW §0.1): NOTIFY fan-out, Last-Event-ID resume, and no event of one
// tenant ever reaching another tenant's stream.

const db = testDb();
let a: TestTenant;
let b: TestTenant;
let listener: LiveListener;

beforeAll(async () => {
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  listener = createLiveListener(TEST_DATABASE_URL, { reconnectMs: 200 });
  await listener.ready();
});

afterAll(async () => {
  await listener.close();
  await db.close();
});

/** Reads a stream's events until `count` arrived or `ms` passed. */
async function collect(stream: ReadableStream, count: number, ms = 2500) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const events: CrewEvent[] = [];
  let hello: { trace: string } | null = null;
  let buffer = '';
  const deadline = Date.now() + ms;
  while (events.length < count && Date.now() < deadline) {
    const next = await Promise.race([
      reader.read(),
      new Promise<null>((r) => setTimeout(() => r(null), deadline - Date.now())),
    ]);
    if (!next || next.done) break;
    buffer += decoder.decode(next.value);
    let i: number;
    while ((i = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      const data = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (!data) continue;
      const json = JSON.parse(data.slice(6)) as CrewEvent | { trace: string };
      if (chunk.includes('event: hello')) hello = json as { trace: string };
      else events.push(json as CrewEvent);
    }
  }
  reader.releaseLock();
  return { events, hello };
}

describe('live stream', () => {
  it('streams new events of its own tenant in commit order, and nothing of another tenant', async () => {
    const ctrlA = new AbortController();
    const ctrlB = new AbortController();
    const after = await liveRepo.lastEventId(a.scope);
    const streamA = openLiveStream(a.scope, listener, { after, signal: ctrlA.signal, traceId: 'tr-a' });
    const streamB = openLiveStream(b.scope, listener, {
      after: await liveRepo.lastEventId(b.scope),
      signal: ctrlB.signal,
      traceId: 'tr-b',
    });
    const gotA = collect(streamA, 4);
    const gotB = collect(streamB, 1, 1500);
    await new Promise((r) => setTimeout(r, 100));

    const task = await liveRepo.startTask(a.scope, {
      roleKey: 'pricing_officer',
      kind: 'quote.draft',
      title: 'Q-1 · A only',
      planned: 5,
    });
    await liveRepo.addStep(a.scope, task, { seq: 1, label: 'Reading the email', stage: 'read' });
    await liveRepo.addStep(a.scope, task, { seq: 2, label: 'Found 3 pallets · 420 kg', stage: 'extract' });
    await liveRepo.emitCounter(a.scope, { roleKey: 'pricing_officer', deltas: { tasks: 1 } });

    const resultA = await gotA;
    expect(resultA.hello).toEqual({ trace: 'tr-a' });
    expect(resultA.events.map((e) => e.type)).toEqual(['task.started', 'step', 'step', 'counter']);
    expect(resultA.events.map((e) => Number(e.id))).toEqual(
      [...resultA.events.map((e) => Number(e.id))].sort((x, y) => x - y),
    );
    expect((await gotB).events).toEqual([]);
    ctrlA.abort();
    ctrlB.abort();
  });

  it('resumes after Last-Event-ID with the missed events only', async () => {
    const task = await liveRepo.startTask(a.scope, {
      roleKey: 'documentation_officer',
      kind: 'document.check',
      title: 'KCS-1 · A',
      planned: 5,
    });
    const seen = await liveRepo.lastEventId(a.scope);
    await liveRepo.addStep(a.scope, task, { seq: 1, label: 'missed while away', stage: 'read' });
    await liveRepo.finishTask(a.scope, task, { status: 'done', summary: 'Checked' });

    const ctrl = new AbortController();
    const { events } = await collect(
      openLiveStream(a.scope, listener, { after: seen, signal: ctrl.signal, traceId: 't' }),
      2,
    );
    expect(
      events.map((e) => e.type),
      JSON.stringify(events),
    ).toEqual(['step', 'task.done']);
    ctrl.abort();

    // Tenant B resuming from 0 reads none of A's history.
    const ctrlB = new AbortController();
    const fromB = await collect(
      openLiveStream(b.scope, listener, { after: 0, signal: ctrlB.signal, traceId: 't' }),
      1,
      800,
    );
    expect(fromB.events).toEqual([]);
    ctrlB.abort();
  });
});
