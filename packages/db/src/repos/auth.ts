import type { Theme, UserTokenPurpose } from '@marsa/core/enums';
import { normalizeEmail } from '@marsa/core/names';
import { and, count, eq, gt, isNull, sql } from 'drizzle-orm';
import { hashToken } from '../passwords';
import type { Database } from '../client';
import { rewrap, unwrap, type SystemDb } from '../scope';
import { loginAttempts, tenants, users, userTokens } from '../schema';

// Authentication happens before a tenant is known, so these functions take a SystemDb. They return only
// what sign-in and the per-request session check need.

export interface AuthUser {
  id: string;
  tenantId: string | null;
  email: string;
  name: string;
  role: (typeof users.$inferSelect)['role'];
  department: (typeof users.$inferSelect)['department'];
  title: string | null;
  passwordHash: string | null;
  entraOid: string | null;
  sessionVersion: number;
  isActive: boolean;
  approvalLimitMinor: number | null;
  whatsappPhone: string | null;
  theme: Theme | null;
  tenantName: string | null;
  tenantSlug: string | null;
  tenantIsDemo: boolean;
}

const authColumns = {
  id: users.id,
  tenantId: users.tenantId,
  email: users.email,
  name: users.name,
  role: users.role,
  department: users.department,
  title: users.title,
  passwordHash: users.passwordHash,
  entraOid: users.entraOid,
  sessionVersion: users.sessionVersion,
  // A company scheduled for deletion (B225) locks its users out: sign-in, sessions and add-in tokens.
  isActive: sql<boolean>`${users.isActive} and ${tenants.deletionScheduledAt} is null`,
  approvalLimitMinor: users.approvalLimitMinor,
  whatsappPhone: users.whatsappPhone,
  theme: users.theme,
  tenantName: tenants.name,
  tenantSlug: tenants.slug,
  tenantIsDemo: sql<boolean>`coalesce(${tenants.isDemo}, false)`,
};

/** Case-insensitive lookup by email (Entra may send a different case). */
export async function findUserByEmail(system: SystemDb, email: string): Promise<AuthUser | null> {
  const rows = await unwrap(system)
    .select(authColumns)
    .from(users)
    .leftJoin(tenants, eq(tenants.id, users.tenantId))
    .where(sql`lower(${users.email}) = ${normalizeEmail(email)}`)
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserById(system: SystemDb, userId: string): Promise<AuthUser | null> {
  const rows = await unwrap(system)
    .select(authColumns)
    .from(users)
    .leftJoin(tenants, eq(tenants.id, users.tenantId))
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

export async function recordLoginAttempt(
  system: SystemDb,
  attempt: { email: string; ip: string | null; succeeded: boolean },
) {
  await unwrap(system)
    .insert(loginAttempts)
    .values({ email: normalizeEmail(attempt.email), ip: attempt.ip, succeeded: attempt.succeeded });
}

/**
 * Which failures count: every one for the email, or only those from one IP (`null` = no IP recorded).
 * The lock is per email and IP (B123), so a stranger's failures never lock the real user out.
 */
export interface FailureScope {
  ip?: string | null;
}

function failedFor(email: string, since: Date, scope: FailureScope) {
  return and(
    sql`lower(${loginAttempts.email}) = ${normalizeEmail(email)}`,
    eq(loginAttempts.succeeded, false),
    gt(loginAttempts.createdAt, since),
    scope.ip === undefined
      ? undefined
      : scope.ip === null
        ? isNull(loginAttempts.ip)
        : eq(loginAttempts.ip, scope.ip),
  );
}

/** Failed attempts for an email since a moment (the lock window), optionally from one IP only. */
export async function countFailedLogins(
  system: SystemDb,
  email: string,
  since: Date,
  scope: FailureScope = {},
): Promise<number> {
  const rows = await unwrap(system)
    .select({ n: count() })
    .from(loginAttempts)
    .where(failedFor(email, since, scope));
  return rows[0]?.n ?? 0;
}

/** The oldest failed attempt in the window, to tell the user when the lock ends. */
export async function oldestFailedLoginSince(
  system: SystemDb,
  email: string,
  since: Date,
  scope: FailureScope = {},
): Promise<Date | null> {
  const rows = await unwrap(system)
    .select({ at: sql<Date | null>`min(${loginAttempts.createdAt})` })
    .from(loginAttempts)
    .where(failedFor(email, since, scope));
  const at = rows[0]?.at;
  return at ? new Date(at) : null;
}

/** The person's own light/dark choice (operators have no tenant, so this is not tenant-scoped). */
export async function setTheme(system: SystemDb, userId: string, theme: Theme) {
  await unwrap(system).update(users).set({ theme }).where(eq(users.id, userId));
}

export async function markLoggedIn(system: SystemDb, userId: string, at: Date) {
  await unwrap(system).update(users).set({ lastLoginAt: at }).where(eq(users.id, userId));
}

/**
 * Runs a sign-in attempt under a per-email advisory lock, in one transaction: concurrent attempts for the
 * same email queue up, so each one sees the failures recorded before it and the lock limit holds.
 * Attempts must be recorded through the `locked` handle so they commit before the lock is released.
 */
export async function withLoginLock<T>(
  system: SystemDb,
  email: string,
  fn: (locked: SystemDb) => Promise<T>,
): Promise<T> {
  return unwrap(system).transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'login:' + normalizeEmail(email)}))`);
    return fn(rewrap(system, tx as unknown as Database));
  });
}

export type EntraLink = 'linked' | 'matches' | 'mismatch';

/**
 * Binds a user to one Microsoft Entra identity (the immutable object id). The first sign-in links it;
 * later sign-ins must present the same oid, so an Entra account that merely claims the email is refused.
 */
export async function linkEntraAccount(
  system: SystemDb,
  userId: string,
  entraOid: string,
): Promise<EntraLink> {
  const linked = await unwrap(system)
    .update(users)
    .set({ entraOid })
    .where(and(eq(users.id, userId), isNull(users.entraOid)))
    .returning({ id: users.id });
  if (linked.length > 0) return 'linked';
  const rows = await unwrap(system).select({ oid: users.entraOid }).from(users).where(eq(users.id, userId));
  return rows[0]?.oid === entraOid ? 'matches' : 'mismatch';
}

/** Email links of one purpose issued to a user since a moment (rate limit for reset requests). */
export async function countTokensSince(
  system: SystemDb,
  userId: string,
  purpose: UserTokenPurpose,
  since: Date,
): Promise<number> {
  const rows = await unwrap(system)
    .select({ n: count() })
    .from(userTokens)
    .where(
      and(eq(userTokens.userId, userId), eq(userTokens.purpose, purpose), gt(userTokens.createdAt, since)),
    );
  return rows[0]?.n ?? 0;
}

export async function createUserToken(
  system: SystemDb,
  input: {
    userId: string;
    tenantId: string | null;
    purpose: UserTokenPurpose;
    tokenHash: string;
    expiresAt: Date;
    createdBy: string | null;
  },
) {
  const database = unwrap(system);
  // A new token of the same purpose replaces older unused ones (only the latest email link works).
  await database
    .update(userTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(userTokens.userId, input.userId),
        eq(userTokens.purpose, input.purpose),
        isNull(userTokens.usedAt),
      ),
    );
  await database.insert(userTokens).values(input);
}

export type TokenProblem = 'unknown' | 'used' | 'expired' | 'inactive';

/** Looks a raw token up without consuming it (to render the form). */
export async function inspectUserToken(
  system: SystemDb,
  purpose: UserTokenPurpose,
  raw: string,
  now: Date,
): Promise<{ ok: true; user: AuthUser; tokenId: string } | { ok: false; problem: TokenProblem }> {
  const rows = await unwrap(system)
    .select({
      id: userTokens.id,
      userId: userTokens.userId,
      usedAt: userTokens.usedAt,
      expiresAt: userTokens.expiresAt,
    })
    .from(userTokens)
    .where(and(eq(userTokens.tokenHash, hashToken(raw)), eq(userTokens.purpose, purpose)))
    .limit(1);
  const token = rows[0];
  if (!token) return { ok: false, problem: 'unknown' };
  if (token.usedAt) return { ok: false, problem: 'used' };
  if (token.expiresAt <= now) return { ok: false, problem: 'expired' };
  const user = await findUserById(system, token.userId);
  if (!user || !user.isActive) return { ok: false, problem: 'inactive' };
  // An invite is for choosing the first password; once one is set, old invite links are dead.
  if (purpose === 'invite' && user.passwordHash) return { ok: false, problem: 'used' };
  return { ok: true, user, tokenId: token.id };
}

/**
 * Consumes a token and sets the user's password in one transaction. Single use: a concurrent second
 * request finds the token already used. Every other outstanding link of the user (any purpose) is
 * revoked too, and session_version is bumped so every old session ends (02 §2.1).
 */
export async function consumeTokenAndSetPassword(
  system: SystemDb,
  input: { purpose: UserTokenPurpose; raw: string; passwordHash: string; now: Date },
): Promise<{ ok: true; user: AuthUser } | { ok: false; problem: TokenProblem }> {
  const inspected = await inspectUserToken(system, input.purpose, input.raw, input.now);
  if (!inspected.ok) return inspected;
  const database = unwrap(system);
  const claimed = await database.transaction(async (tx) => {
    const updated = await tx
      .update(userTokens)
      .set({ usedAt: input.now })
      .where(and(eq(userTokens.id, inspected.tokenId), isNull(userTokens.usedAt)))
      .returning({ id: userTokens.id });
    if (updated.length === 0) return false;
    await tx
      .update(userTokens)
      .set({ usedAt: input.now })
      .where(and(eq(userTokens.userId, inspected.user.id), isNull(userTokens.usedAt)));
    await tx
      .update(users)
      .set({ passwordHash: input.passwordHash, sessionVersion: sql`${users.sessionVersion} + 1` })
      .where(eq(users.id, inspected.user.id));
    return true;
  });
  if (!claimed) return { ok: false, problem: 'used' };
  const user = await findUserById(system, inspected.user.id);
  return user ? { ok: true, user } : { ok: false, problem: 'inactive' };
}
