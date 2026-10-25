import 'server-only';
import { createQueue, type Queue } from '@marsa/jobs';
import { env } from './server';

// The web app's queue client (send, retry, cancel). One per process, kept on globalThis across hot
// reloads like the database pool.

const globalForQueue = globalThis as unknown as { __marsaQueue?: Queue };

export function queue(): Queue {
  globalForQueue.__marsaQueue ??= createQueue({
    connectionString: env().DATABASE_URL,
    applicationName: 'marsa-web-queue',
  });
  return globalForQueue.__marsaQueue;
}
