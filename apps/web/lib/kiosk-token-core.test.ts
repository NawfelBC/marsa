import { describe, expect, it } from 'vitest';
import { KIOSK_TOKEN_SECONDS, signKioskToken, verifyKioskToken } from './kiosk-token-core';

const secret = 'kiosk-test-secret';
const now = Date.UTC(2026, 9, 27, 5, 0);
const claims = { tenantId: 't-1', operatorId: 'op-1' };

describe('kiosk link token (09 §3.8)', () => {
  it('round-trips within a demo day and expires after it', () => {
    const token = signKioskToken(claims, secret, now);
    expect(verifyKioskToken(token, secret, now + 60_000)).toMatchObject({ ok: true, claims });
    expect(verifyKioskToken(token, secret, now + KIOSK_TOKEN_SECONDS * 1000)).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('refuses another secret, a changed body, the add-in token shape and junk', () => {
    const token = signKioskToken(claims, secret, now);
    expect(verifyKioskToken(token, 'other', now)).toEqual({ ok: false, reason: 'signature' });
    const [, sig] = token.split('.');
    const forged = `${Buffer.from(JSON.stringify({ t: 't-2', o: 'op-1', e: 9e9 })).toString('base64url')}.${sig}`;
    expect(verifyKioskToken(forged, secret, now)).toEqual({ ok: false, reason: 'signature' });
    expect(verifyKioskToken('a.b.c', secret, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyKioskToken('', secret, now)).toEqual({ ok: false, reason: 'malformed' });
  });
});
