import { createHmac, timingSafeEqual } from 'node:crypto';

// The Outlook add-in's bearer token (D24): no cookies inside Outlook. Signed with the app secret, bound to
// the user, the tenant and the user's session version (a sign-out everywhere or a password change kills
// it), and valid for 15 minutes. Pure functions, so they are tested without a server.

export const ADDIN_TOKEN_SECONDS = 15 * 60;

export interface AddinClaims {
  userId: string;
  tenantId: string;
  sessionVersion: number;
  /** Expiry, seconds since the epoch. */
  exp: number;
}

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');
const mac = (body: string, secret: string) => createHmac('sha256', secret).update(`addin.${body}`).digest();

export function signAddinToken(claims: Omit<AddinClaims, 'exp'>, secret: string, nowMs: number): string {
  const body = b64(
    JSON.stringify({
      u: claims.userId,
      t: claims.tenantId,
      v: claims.sessionVersion,
      e: Math.floor(nowMs / 1000) + ADDIN_TOKEN_SECONDS,
    }),
  );
  return `${body}.${b64(mac(body, secret))}`;
}

export type VerifyResult =
  { ok: true; claims: AddinClaims } | { ok: false; reason: 'malformed' | 'signature' | 'expired' };

export function verifyAddinToken(token: string, secret: string, nowMs: number): VerifyResult {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return { ok: false, reason: 'malformed' };
  const expected = mac(body, secret);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, reason: 'signature' };
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  const c = raw as { u?: unknown; t?: unknown; v?: unknown; e?: unknown };
  if (
    typeof c.u !== 'string' ||
    typeof c.t !== 'string' ||
    typeof c.v !== 'number' ||
    typeof c.e !== 'number'
  )
    return { ok: false, reason: 'malformed' };
  if (c.e * 1000 <= nowMs) return { ok: false, reason: 'expired' };
  return { ok: true, claims: { userId: c.u, tenantId: c.t, sessionVersion: c.v, exp: c.e } };
}
