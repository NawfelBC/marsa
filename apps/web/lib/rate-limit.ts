import 'server-only';
import { LIMITS, RateLimiter } from './rate-limit-core';
import { clock } from './server';

const globalForLimits = globalThis as unknown as { __marsaLimiter?: RateLimiter };

/** Counts one request of this kind for this key (a user, a kiosk link); false when over the limit. */
export function allow(kind: keyof typeof LIMITS, key: string): boolean {
  globalForLimits.__marsaLimiter ??= new RateLimiter();
  return globalForLimits.__marsaLimiter.take(`${kind}:${key}`, LIMITS[kind], clock.now().getTime()).ok;
}

/** Whether this kind of request has used its allowance for the key, without counting one. */
export function spent(kind: keyof typeof LIMITS, key: string): boolean {
  globalForLimits.__marsaLimiter ??= new RateLimiter();
  return globalForLimits.__marsaLimiter.spent(`${kind}:${key}`, LIMITS[kind], clock.now().getTime());
}
