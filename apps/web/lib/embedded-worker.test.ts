import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLogger } from '@marsa/observability';
import { describe, expect, it } from 'vitest';
import { createEmbeddedWorker, defaultWorkerEntry } from './embedded-worker';

const log = createLogger({ service: 'test', env: 'test', level: 'fatal' });

// A stand-in worker bundle: records each start, and on SIGTERM records a clean stop after a short delay
// (pg-boss finishing its jobs), unless told to crash on start.
function fakeWorker(behaviour: 'graceful' | 'crash' | 'stubborn') {
  const dir = mkdtempSync(path.join(tmpdir(), 'marsa-worker-'));
  const logFile = path.join(dir, 'events.log');
  const entry = path.join(dir, 'dist', 'index.js');
  const script = `
    const fs = require('node:fs');
    fs.appendFileSync(${JSON.stringify(logFile)}, 'start\\n');
    ${behaviour === 'crash' ? 'process.exit(3);' : ''}
    process.on('SIGTERM', () => {
      ${behaviour === 'stubborn' ? '' : `setTimeout(() => { fs.appendFileSync(${JSON.stringify(logFile)}, 'stopped\\n'); process.exit(0); }, 50);`}
    });
    setInterval(() => {}, 1000);
  `;
  mkdirSync(path.dirname(entry), { recursive: true });
  writeFileSync(entry, script);
  const events = () => readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean);
  return { entry, events };
}

const waitFor = async (check: () => boolean, ms = 3000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

const safeEvents = (events: () => string[]) => () => {
  try {
    return events();
  } catch {
    return [];
  }
};

describe('embedded worker (RUN_WORKER_IN_WEB)', () => {
  it('finds the worker bundle next to the web app', () => {
    expect(defaultWorkerEntry('/app/apps/web')).toBe('/app/apps/worker/dist/index.js');
  });

  it('starts the worker and waits for its graceful stop on SIGTERM', async () => {
    const fake = fakeWorker('graceful');
    const events = safeEvents(fake.events);
    const worker = createEmbeddedWorker({ log, entry: fake.entry });
    expect(worker.start()).toBe(true);
    await waitFor(() => events().includes('start'));
    await worker.stop();
    expect(events()).toEqual(['start', 'stopped']);
  });

  it('restarts a worker that crashes, and stops restarting once stopped', async () => {
    const fake = fakeWorker('crash');
    const events = safeEvents(fake.events);
    const worker = createEmbeddedWorker({ log, entry: fake.entry, restartDelayMs: 10 });
    worker.start();
    await waitFor(() => events().length >= 3);
    await worker.stop();
    const count = events().length;
    await new Promise((r) => setTimeout(r, 100));
    expect(events().length).toBe(count);
  });

  it('kills a worker that ignores SIGTERM after the timeout', async () => {
    const fake = fakeWorker('stubborn');
    const events = safeEvents(fake.events);
    const worker = createEmbeddedWorker({ log, entry: fake.entry, stopTimeoutMs: 100 });
    worker.start();
    await waitFor(() => events().includes('start'));
    const started = Date.now();
    await worker.stop();
    expect(Date.now() - started).toBeGreaterThanOrEqual(90);
    expect(events()).toEqual(['start']);
  });

  it('does not start when the bundle is missing, and stop is then a no-op', async () => {
    const worker = createEmbeddedWorker({ log, entry: '/nonexistent/worker/dist/index.js' });
    expect(worker.start()).toBe(false);
    await worker.stop();
  });
});
