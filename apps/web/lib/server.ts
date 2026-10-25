import 'server-only';
import { systemClock, type Clock } from '@marsa/core/clock';
import { connect, type Db } from '@marsa/db';
import { createNotifier, type Notifier } from '@marsa/integrations';
import { env } from './env';
import { logger } from './logger';

// Process-wide services for server components, actions and route handlers. Kept on globalThis so dev
// hot reloads reuse one pool instead of leaking connections.

interface Services {
  db: Db;
  notifier: Notifier;
}

const globalForServices = globalThis as unknown as { __marsaServices?: Services };

function services(): Services {
  if (!globalForServices.__marsaServices) {
    const e = env();
    const database = connect(e.DATABASE_URL, { max: 10, applicationName: 'marsa-web' });
    globalForServices.__marsaServices = {
      db: database,
      notifier: createNotifier({ db: database, env: e, log: logger() }),
    };
  }
  return globalForServices.__marsaServices;
}

export function db(): Db {
  return services().db;
}

/** internalNotify bound to the app's services (D4): the only way the web app sends anything. */
export function notifier(): Notifier {
  return services().notifier;
}

export const clock: Clock = systemClock;

export { env, logger };
