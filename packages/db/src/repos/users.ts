import type { ClientRole, Department } from '@marsa/core/enums';
import { normalizeEmail } from '@marsa/core/names';
import { and, asc, count, eq, ne, sql } from 'drizzle-orm';
import { withAudit } from '../audit';
import { newToken } from '../passwords';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { users, userTokens } from '../schema';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const publicColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  department: users.department,
  title: users.title,
  whatsappPhone: users.whatsappPhone,
  approvalLimitMinor: users.approvalLimitMinor,
  salutation: users.salutation,
  isActive: users.isActive,
  hasPassword: sql<boolean>`${users.passwordHash} is not null`,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
};

export type TeamMember = Awaited<ReturnType<typeof listUsers>>[number];

export async function listUsers(scope: TenantDb) {
  return unwrap(scope)
    .select(publicColumns)
    .from(users)
    .where(tenantWhere(scope, users.tenantId))
    .orderBy(asc(users.name));
}

export async function getUser(scope: TenantDb, userId: string) {
  const rows = await unwrap(scope)
    .select(publicColumns)
    .from(users)
    .where(tenantWhere(scope, users.tenantId, eq(users.id, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export interface InviteInput {
  email: string;
  name: string;
  role: ClientRole;
  department: Department | null;
  title?: string | null;
}

export type InviteResult =
  { ok: true; userId: string; rawToken: string; expiresAt: Date } | { ok: false; error: 'email_taken' };

/**
 * Creates the user (no password yet) and a 7-day invite token. The caller emails the raw token through
 * internalNotify; only its hash is stored.
 */
export async function inviteUser(scope: TenantDb, input: InviteInput, now: Date): Promise<InviteResult> {
  const email = normalizeEmail(input.email);
  const existing = await unwrap(scope)
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  if (existing[0]) return { ok: false, error: 'email_taken' };
  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  const userId = await withAudit(
    scope,
    (id: string) => ({
      action: 'user.invited',
      summary: `Invited ${input.name} as ${input.role}`,
      subjectType: 'user',
      subjectId: id,
      details: { role: input.role, department: input.department },
    }),
    async (tx) => {
      const [row] = await unwrap(tx)
        .insert(users)
        .values({
          tenantId: scope.tenantId,
          email,
          name: input.name.trim(),
          role: input.role,
          department: input.department,
          title: input.title ?? null,
        })
        .returning({ id: users.id });
      await unwrap(tx).insert(userTokens).values({
        userId: row!.id,
        tenantId: scope.tenantId,
        purpose: 'invite',
        tokenHash: token.hash,
        expiresAt,
        createdBy: scope.ctx.actor.userId,
      });
      return row!.id;
    },
  );
  return { ok: true, userId, rawToken: token.raw, expiresAt };
}

/** A fresh invite link for a user who has not accepted yet (the previous link stops working). */
export async function reissueInvite(
  scope: TenantDb,
  userId: string,
  now: Date,
): Promise<{ rawToken: string; expiresAt: Date } | null> {
  const user = await getUser(scope, userId);
  if (!user || user.hasPassword || !user.isActive) return null;
  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  await withAudit(
    scope,
    {
      action: 'user.invite_resent',
      summary: `Resent the invite to ${user.name}`,
      subjectType: 'user',
      subjectId: userId,
    },
    async (tx) => {
      await unwrap(tx)
        .update(userTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(userTokens.userId, userId),
            eq(userTokens.purpose, 'invite'),
            sql`${userTokens.usedAt} is null`,
          ),
        );
      await unwrap(tx).insert(userTokens).values({
        userId,
        tenantId: scope.tenantId,
        purpose: 'invite',
        tokenHash: token.hash,
        expiresAt,
        createdBy: scope.ctx.actor.userId,
      });
    },
  );
  return { rawToken: token.raw, expiresAt };
}

export interface UserPatch {
  name?: string;
  role?: ClientRole;
  department?: Department | null;
  title?: string | null;
  approvalLimitMinor?: number | null;
  whatsappPhone?: string | null;
  salutation?: string | null;
}

export type UpdateUserResult = { ok: true } | { ok: false; error: 'not_found' | 'last_owner' };

async function activeOwnersExcept(scope: TenantDb, userId: string): Promise<number> {
  const rows = await unwrap(scope)
    .select({ n: count() })
    .from(users)
    .where(
      tenantWhere(
        scope,
        users.tenantId,
        eq(users.role, 'owner'),
        eq(users.isActive, true),
        ne(users.id, userId),
      ),
    );
  return rows[0]?.n ?? 0;
}

/** Updates a team member. A role change signs them out everywhere (permissions are re-read). */
export async function updateUser(
  scope: TenantDb,
  userId: string,
  patch: UserPatch,
): Promise<UpdateUserResult> {
  const user = await getUser(scope, userId);
  if (!user) return { ok: false, error: 'not_found' };
  if (
    user.role === 'owner' &&
    patch.role &&
    patch.role !== 'owner' &&
    (await activeOwnersExcept(scope, userId)) === 0
  ) {
    return { ok: false, error: 'last_owner' };
  }
  const roleChanged = patch.role !== undefined && patch.role !== user.role;
  await withAudit(
    scope,
    {
      action: 'user.updated',
      summary: roleChanged ? `Changed ${user.name}'s role to ${patch.role}` : `Updated ${user.name}`,
      subjectType: 'user',
      subjectId: userId,
      details: { patch },
    },
    async (tx) => {
      await unwrap(tx)
        .update(users)
        .set({ ...patch, ...(roleChanged ? { sessionVersion: sql`${users.sessionVersion} + 1` } : {}) })
        .where(tenantWhere(scope, users.tenantId, eq(users.id, userId)));
    },
  );
  return { ok: true };
}

/** Deactivates a user and ends all their sessions (02 §2.1). The last active owner cannot be removed. */
export async function setUserActive(
  scope: TenantDb,
  userId: string,
  active: boolean,
): Promise<UpdateUserResult> {
  const user = await getUser(scope, userId);
  if (!user) return { ok: false, error: 'not_found' };
  if (!active && user.role === 'owner' && (await activeOwnersExcept(scope, userId)) === 0) {
    return { ok: false, error: 'last_owner' };
  }
  await withAudit(
    scope,
    {
      action: active ? 'user.reactivated' : 'user.deactivated',
      summary: `${active ? 'Reactivated' : 'Deactivated'} ${user.name}`,
      subjectType: 'user',
      subjectId: userId,
    },
    async (tx) => {
      await unwrap(tx)
        .update(users)
        .set({ isActive: active, sessionVersion: sql`${users.sessionVersion} + 1` })
        .where(tenantWhere(scope, users.tenantId, eq(users.id, userId)));
    },
  );
  return { ok: true };
}
