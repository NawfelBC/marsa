import { createHmac, timingSafeEqual } from 'node:crypto';

// The WhatsApp simulator's kiosk link (09 §3.8): the phone handed to the owner opens the simulator full
// screen without signing in. The link names one demo tenant, is signed with the app secret and lasts a
// demo day. Pure functions, so they are tested without a server.

export const KIOSK_TOKEN_SECONDS = 12 * 60 * 60;

export interface KioskClaims {
  tenantId: string;
  operatorId: string;
  /** Issued at and expiry, seconds since the epoch (a revocation ends links issued before it). */
  iat: number;
  exp: number;
}

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');
const mac = (body: string, secret: string) => createHmac('sha256', secret).update(`kiosk.${body}`).digest();

export function signKioskToken(
  claims: Omit<KioskClaims, 'exp' | 'iat'>,
  secret: string,
  nowMs: number,
): string {
  const iat = Math.floor(nowMs / 1000);
  const body = b64(
    JSON.stringify({ t: claims.tenantId, o: claims.operatorId, i: iat, e: iat + KIOSK_TOKEN_SECONDS }),
  );
  return `${body}.${b64(mac(body, secret))}`;
}

export type KioskVerifyResult =
  { ok: true; claims: KioskClaims } | { ok: false; reason: 'malformed' | 'signature' | 'expired' };

export function verifyKioskToken(token: string, secret: string, nowMs: number): KioskVerifyResult {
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
  const c = raw as { t?: unknown; o?: unknown; i?: unknown; e?: unknown };
  if (
    typeof c.t !== 'string' ||
    typeof c.o !== 'string' ||
    typeof c.i !== 'number' ||
    typeof c.e !== 'number'
  )
    return { ok: false, reason: 'malformed' };
  if (c.e * 1000 <= nowMs) return { ok: false, reason: 'expired' };
  return { ok: true, claims: { tenantId: c.t, operatorId: c.o, iat: c.i, exp: c.e } };
}
