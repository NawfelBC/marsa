import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

// argon2id password hashing (04-architecture §2) and single-use tokens for invites and resets.

const ARGON_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const PASSWORD_MIN_LENGTH = 10;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON_OPTIONS);
}

/** Constant-time verification; a missing hash (Entra-only user, unaccepted invite) never verifies. */
export async function verifyPassword(passwordHash: string | null, password: string): Promise<boolean> {
  if (!passwordHash) return false;
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/** A URL-safe random token and the hash stored in the database (the raw token is only ever emailed). */
export function newToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString('base64url');
  return { raw, hash: hashToken(raw) };
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/** Reasons a password is refused, in plain words; empty when acceptable. */
export function passwordProblems(password: string, email?: string): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) problems.push(`Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  if (password.length > 200) problems.push('Use at most 200 characters.');
  if (email && password.toLowerCase().includes(email.split('@')[0]!.toLowerCase())) {
    problems.push("Don't use your email name in the password.");
  }
  return problems;
}
