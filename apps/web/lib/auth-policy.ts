// Session and sign-in lock rules (02 §2.1). Pure, so they are unit-tested with explicit times.

export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export const SESSION_MAX_MS = 30 * 24 * 60 * 60 * 1000;
/** Refresh the sliding timestamp at most this often (each refresh rewrites the cookie). */
export const SESSION_TOUCH_MS = 5 * 60 * 1000;

export const LOCK_FAILURES = 5;
export const LOCK_WINDOW_MS = 15 * 60 * 1000;

export interface SessionTimes {
  authTime: number;
  lastSeen: number;
}

export type SessionVerdict = { valid: false } | { valid: true; touch: boolean };

export function checkSession(times: SessionTimes, now: number): SessionVerdict {
  if (now - times.authTime > SESSION_MAX_MS) return { valid: false };
  if (now - times.lastSeen > SESSION_IDLE_MS) return { valid: false };
  return { valid: true, touch: now - times.lastSeen > SESSION_TOUCH_MS };
}

/** Locked when the failures inside the window reached the limit; the lock lifts 15 min after the oldest. */
export function lockState(
  failuresInWindow: number,
  oldestFailure: Date | null,
): { locked: false } | { locked: true; until: Date } {
  if (failuresInWindow < LOCK_FAILURES || !oldestFailure) return { locked: false };
  return { locked: true, until: new Date(oldestFailure.getTime() + LOCK_WINDOW_MS) };
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return (first + last).toUpperCase();
}

function hasControlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Only same-site paths are accepted as post-login destinations (no open redirects). The value is resolved
 * against a placeholder origin and must stay on it; control characters (which browsers strip, turning
 * "/\t/evil.com" into "//evil.com") and backslashes are refused outright.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/app'): string {
  if (!next || !next.startsWith('/') || next.includes('\\') || hasControlCharacter(next)) return fallback;
  const base = 'http://marsa.invalid';
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return fallback;
  }
  if (url.origin !== base || next.startsWith('//')) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The client IP from X-Forwarded-For. Each trusted proxy appends the address it saw, so the entry `hops`
 * from the right is the one the outermost trusted proxy recorded; anything to its left was sent by the
 * client and is not trusted.
 */
export function clientIpFrom(forwardedFor: string | null, hops: number): string | null {
  if (!forwardedFor) return null;
  const entries = forwardedFor
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  return entries[Math.max(0, entries.length - hops)] ?? null;
}
