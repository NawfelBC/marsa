import 'server-only';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// State of the two-step Microsoft 365 connection (B52), kept in a signed httpOnly cookie bound to the
// tenant and user who started, valid 15 minutes. Step `signin` waits for Microsoft's sign-in, which
// proves the directory; step `consent` waits for the administrator's consent for that same directory.
// Each step has its own nonce, which must come back in the URL's `state`.

export const CONSENT_COOKIE = 'mr_ms_consent';
const TTL_MS = 15 * 60_000;

export interface ConsentState {
  stage: 'signin' | 'consent';
  nonce: string;
  tenantId: string;
  userId: string;
  expires: number;
  /** The directory the sign-in proved (consent step only). */
  directoryId?: string;
}

const sign = (secret: string, payload: string) =>
  createHmac('sha256', secret).update(payload).digest('base64url');

export function newConsentState(
  secret: string,
  state: Omit<ConsentState, 'nonce' | 'expires'>,
  now: Date,
): { nonce: string; cookie: string } {
  const full: ConsentState = {
    ...state,
    nonce: randomBytes(18).toString('base64url'),
    expires: now.getTime() + TTL_MS,
  };
  const payload = Buffer.from(JSON.stringify(full)).toString('base64url');
  return { nonce: full.nonce, cookie: `${payload}.${sign(secret, payload)}` };
}

/** The cookie's state when it is authentic, unexpired, for this tenant and user, and `state` matches. */
export function readConsentState(
  secret: string,
  cookie: string | undefined,
  urlState: string | null,
  who: { tenantId: string; userId: string },
  now: Date,
): ConsentState | null {
  if (!cookie || !urlState) return null;
  const [payload, signature] = cookie.split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(secret, payload));
  const got = Buffer.from(signature);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  let state: ConsentState;
  try {
    state = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as ConsentState;
  } catch {
    return null;
  }
  const ok =
    state.nonce === urlState &&
    state.tenantId === who.tenantId &&
    state.userId === who.userId &&
    state.expires > now.getTime();
  return ok ? state : null;
}
