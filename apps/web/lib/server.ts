import 'server-only';
import { systemClock, type Clock } from '@marsa/core/clock';
import { connect, type Db } from '@marsa/db';
import { createSystemMailer, type SystemMailer } from '@marsa/integrations';
import { env } from './env';
import { logger } from './logger';

// Process-wide services for server components, actions and route handlers. Kept on globalThis so dev
// hot reloads reuse one pool instead of leaking connections.

interface Services {
  db: Db;
  mailer: SystemMailer;
}

const globalForServices = globalThis as unknown as { __marsaServices?: Services };

function services(): Services {
  if (!globalForServices.__marsaServices) {
    const e = env();
    globalForServices.__marsaServices = {
      db: connect(e.DATABASE_URL, { max: 10, applicationName: 'marsa-web' }),
      mailer: createSystemMailer(e),
    };
  }
  return globalForServices.__marsaServices;
}

export function db(): Db {
  return services().db;
}

export function mailer(): SystemMailer {
  return services().mailer;
}

export const clock: Clock = systemClock;

export { env, logger };
