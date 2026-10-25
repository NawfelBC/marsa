import 'server-only';
import { systemClock, type Clock } from '@marsa/core/clock';
import { connect, type Db } from '@marsa/db';
import { createNotifier, createStorage, type FileStorage, type Notifier } from '@marsa/integrations';
import { env } from './env';
import { logger } from './logger';

// Process-wide services for server components, actions and route handlers. Kept on globalThis so dev
// hot reloads reuse one pool instead of leaking connections.

interface Services {
  db: Db;
  notifier: Notifier;
  storage: FileStorage;
}

const globalForServices = globalThis as unknown as { __marsaServices?: Services };

function services(): Services {
  if (!globalForServices.__marsaServices) {
    const e = env();
    const database = connect(e.DATABASE_URL, { max: 10, applicationName: 'marsa-web' });
    globalForServices.__marsaServices = {
      db: database,
      notifier: createNotifier({ db: database, env: e, log: logger() }),
      storage: createStorage(e),
    };
  }
  return globalForServices.__marsaServices;
}

export function db(): Db {
  return services().db;
}

/** File storage (STORAGE_DRIVER). */
export function storage(): FileStorage {
  return services().storage;
}

/** internalNotify bound to the app's services (D4): the only way the web app sends anything. */
export function notifier(): Notifier {
  return services().notifier;
}

/** Real time: sign-in, sessions, tokens, rate limits. */
export const clock: Clock = systemClock;

/**
 * The business "now" for screens and metrics: real time, or the instant pinned by APP_NOW (E2E and
 * demo walkthroughs at the canonical anchor; refused in production by the env schema).
 */
export function appNow(): Date {
  const pinned = env().APP_NOW;
  return pinned ? new Date(pinned) : clock.now();
}

export { env, logger };
