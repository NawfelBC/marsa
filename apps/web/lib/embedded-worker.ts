import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '@marsa/observability';

// RUN_WORKER_IN_WEB (the demo's single container): the web server starts the worker's own bundle
// (apps/worker/dist, built into the same image) as a child process. A child rather than the same process
// keeps job work (PDFs, workbooks, AI calls) off the request thread and the worker's native modules out of
// the Next.js bundle; the handlers are the worker's, unchanged.

export interface EmbeddedWorkerOptions {
  log: Logger;
  /** The worker bundle; by default apps/worker/dist/index.js next to this app. */
  entry?: string;
  restartDelayMs?: number;
  stopTimeoutMs?: number;
}

export interface EmbeddedWorker {
  start(): boolean;
  /** Sends SIGTERM, waits for the worker to finish its jobs (pg-boss graceful stop), then kills it. */
  stop(): Promise<void>;
}

export function defaultWorkerEntry(cwd = process.cwd()): string {
  return path.resolve(cwd, '../worker/dist/index.js');
}

export function createEmbeddedWorker(options: EmbeddedWorkerOptions): EmbeddedWorker {
  const { log } = options;
  const entry = options.entry ?? defaultWorkerEntry();
  const restartDelayMs = options.restartDelayMs ?? 5_000;
  const stopTimeoutMs = options.stopTimeoutMs ?? 20_000;
  let child: ChildProcess | undefined;
  let stopping = false;
  let restartTimer: NodeJS.Timeout | undefined;

  const run = () => {
    // The worker finds the fixtures from its working directory, like in its own container.
    const started = spawn(process.execPath, [entry], {
      cwd: path.resolve(path.dirname(entry), '..'),
      env: process.env,
      stdio: 'inherit',
    });
    child = started;
    log.info({ event: 'web.worker_started', pid: started.pid }, 'Worker started inside the web container');
    started.on('exit', (code, signal) => {
      if (child === started) child = undefined;
      if (stopping) return;
      // A crash must not take the web app down with it; jobs wait in the queue meanwhile.
      log.error({ event: 'web.worker_exited', code, signal }, 'Worker exited; restarting');
      restartTimer = setTimeout(run, restartDelayMs);
    });
  };

  return {
    start() {
      if (!existsSync(entry)) {
        log.error(
          { event: 'web.worker_missing', entry },
          'RUN_WORKER_IN_WEB is on but the worker bundle is missing',
        );
        return false;
      }
      run();
      return true;
    },
    async stop() {
      stopping = true;
      if (restartTimer) clearTimeout(restartTimer);
      const running = child;
      if (!running || running.exitCode !== null || running.signalCode !== null) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          log.warn({ event: 'web.worker_kill' }, 'Worker did not stop in time; killing it');
          running.kill('SIGKILL');
        }, stopTimeoutMs);
        running.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        running.kill('SIGTERM');
      });
    },
  };
}
