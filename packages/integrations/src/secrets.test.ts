import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptCredentials, encryptCredentials } from './secrets';

const key = randomBytes(32).toString('base64');

describe('connection credentials (AES-256-GCM)', () => {
  it('round-trips and never stores the plain text', () => {
    const blob = encryptCredentials(key, { accessToken: 'secret-token-123' });
    expect(blob.toString('utf8')).not.toContain('secret-token-123');
    expect(decryptCredentials(key, blob)).toEqual({ accessToken: 'secret-token-123' });
  });

  it('uses a fresh IV each time and refuses tampering, a wrong key or a bad key size', () => {
    const a = encryptCredentials(key, { x: 1 });
    expect(a.equals(encryptCredentials(key, { x: 1 }))).toBe(false);
    const tampered = Buffer.from(a);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => decryptCredentials(key, tampered)).toThrow();
    expect(() => decryptCredentials(randomBytes(32).toString('base64'), a)).toThrow();
    expect(() => encryptCredentials(randomBytes(16).toString('base64'), {})).toThrow(/32 bytes/);
    expect(() => decryptCredentials(key, Buffer.alloc(5))).toThrow(/too short/);
  });
});
