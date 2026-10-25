import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Connection credentials at rest (04 §8, rule 7): AES-256-GCM with ENCRYPTION_KEY (32 bytes, base64).
// Layout: 12-byte IV | 16-byte tag | ciphertext.

function keyFrom(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return key;
}

export function encryptCredentials(base64Key: string, value: Record<string, unknown>): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(base64Key), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptCredentials(base64Key: string, blob: Uint8Array): Record<string, unknown> {
  const data = Buffer.from(blob);
  if (data.length < 29) throw new Error('Encrypted credentials are too short');
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(base64Key), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  const plain = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as Record<string, unknown>;
}
