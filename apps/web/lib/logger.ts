import 'server-only';
import { createLogger, type Logger } from '@marsa/observability';
import { env } from './env';

let instance: Logger | undefined;

export function logger(): Logger {
  if (!instance) {
    const e = env();
    instance = createLogger({
      service: 'web',
      env: e.APP_ENV,
      level: e.LOG_LEVEL,
      pretty: e.APP_ENV === 'development',
    });
  }
  return instance;
}
