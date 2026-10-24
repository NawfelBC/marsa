import type { AppEnv } from '@marsa/core/env';

/** Developer pages (/dev/*) exist only in development and test, never in demo or production. */
export function devToolsEnabled(appEnv: AppEnv): boolean {
  return appEnv === 'development' || appEnv === 'test';
}
