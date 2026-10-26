import { describe, expect, it } from 'vitest';
import { ADDIN_TOKEN_SECONDS, signAddinToken, verifyAddinToken } from './addin-token-core';

const SECRET = 'x'.repeat(40);
const now = Date.parse('2026-10-27T05:46:00Z');
const claims = { userId: 'u1', tenantId: 't1', sessionVersion: 3 };

describe('add-in token (D24)', () => {
  it('round-trips and lasts 15 minutes', () => {
    const token = signAddinToken(claims, SECRET, now);
    expect(verifyAddinToken(token, SECRET, now)).toEqual({
      ok: true,
      claims: { ...claims, exp: now / 1000 + ADDIN_TOKEN_SECONDS },
    });
    expect(verifyAddinToken(token, SECRET, now + ADDIN_TOKEN_SECONDS * 1000)).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('a changed body, another secret or garbage is refused', () => {
    const token = signAddinToken(claims, SECRET, now);
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'u2', t: 't1', v: 3, e: now / 1000 + 60 })).toString(
      'base64url',
    );
    expect(verifyAddinToken(`${forged}.${sig}`, SECRET, now)).toEqual({ ok: false, reason: 'signature' });
    expect(verifyAddinToken(token, 'y'.repeat(40), now)).toEqual({ ok: false, reason: 'signature' });
    expect(verifyAddinToken(`${body}`, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyAddinToken('a.b.c', SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyAddinToken('', SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
  });
});
