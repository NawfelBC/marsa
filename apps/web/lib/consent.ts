import 'server-only';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// The OAuth `state` of the Microsoft admin consent (B50): a random nonce in the URL, and an httpOnly
// cookie binding it to the tenant and user who started, signed with AUTH_SECRET and valid 15 minutes.
// The callback accepts only the same browser, the same user and a fresh nonce.

export const CONSENT_COOKIE = 'mr_ms_consent';
const TTL_MS = 15 * 60_000;

const sign = (secret: string, payload: string) =>
  createHmac('sha256', secret).update(payload).digest('base64url');

export function newConsentState(secret: string, who: { tenantId: string; userId: string }, now: Date) {
  const nonce = randomBytes(18).toString('base64url');
  const payload = `${nonce}.${who.tenantId}.${who.userId}.${now.getTime() + TTL_MS}`;
  return { nonce, cookie: `${payload}.${sign(secret, payload)}` };
}

export function checkConsentState(
  secret: string,
  cookie: string | undefined,
  state: string | null,
  who: { tenantId: string; userId: string },
  now: Date,
): boolean {
  if (!cookie || !state) return false;
  const parts = cookie.split('.');
  if (parts.length !== 5) return false;
  const [nonce, tenantId, userId, expires, signature] = parts as [string, string, string, string, string];
  const expected = Buffer.from(sign(secret, `${nonce}.${tenantId}.${userId}.${expires}`));
  const got = Buffer.from(signature);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return false;
  return (
    nonce === state && tenantId === who.tenantId && userId === who.userId && Number(expires) > now.getTime()
  );
}
