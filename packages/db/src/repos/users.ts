import type { ClientRole, Department } from '@marsa/core/enums';
import { normalizeEmail } from '@marsa/core/names';
import { asc, count, eq, isNull, ne, sql } from 'drizzle-orm';
import { withAudit } from '../audit';
import { newToken } from '../passwords';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { contacts, users, userTokens } from '../schema';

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
  | { ok: true; userId: string; rawToken: string; expiresAt: Date }
  | { ok: false; error: 'on_team' | 'email_unavailable' };

/**
 * Creates the user (no password yet) and a 7-day invite token. The caller emails the raw token through
 * internalNotify; only its hash is stored.
 */
export async function inviteUser(scope: TenantDb, input: InviteInput, now: Date): Promise<InviteResult> {
  const email = normalizeEmail(input.email);
  // cross-tenant: emails are unique across Marsa, so the check spans every tenant (nothing is returned
  // but whether it is this tenant).
  const existing = await unwrap(scope)
    .select({ tenantId: users.tenantId })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  // Emails are unique across Marsa. Only "already on your team" is said plainly; any other account is
  // reported without naming where it lives.
  if (existing[0]) {
    return { ok: false, error: existing[0].tenantId === scope.tenantId ? 'on_team' : 'email_unavailable' };
  }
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
          tenantWhere(
            tx,
            userTokens.tenantId,
            eq(userTokens.userId, userId),
            eq(userTokens.purpose, 'invite'),
            isNull(userTokens.usedAt),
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

class LastOwner extends Error {}

/**
 * Serialises owner changes per tenant: the "at least one active owner" check and the write happen in one
 * transaction under a tenant-wide advisory lock, so two owners demoting each other cannot both succeed.
 */
async function lockOwners(tx: TenantDb, userId: string) {
  await unwrap(tx).execute(sql`select pg_advisory_xact_lock(hashtext(${'owners:' + tx.tenantId}))`);
  if ((await activeOwnersExcept(tx, userId)) === 0) throw new LastOwner();
}

async function guardLastOwner(fn: () => Promise<void>): Promise<UpdateUserResult> {
  try {
    await fn();
    return { ok: true };
  } catch (error) {
    if (error instanceof LastOwner) return { ok: false, error: 'last_owner' };
    throw error;
  }
}

/** Updates a team member. A role change signs them out everywhere (permissions are re-read). */
export async function updateUser(
  scope: TenantDb,
  userId: string,
  patch: UserPatch,
): Promise<UpdateUserResult> {
  const user = await getUser(scope, userId);
  if (!user) return { ok: false, error: 'not_found' };
  const changes = Object.fromEntries(
    Object.entries(patch).filter(
      ([key, value]) => value !== undefined && value !== user[key as keyof typeof user],
    ),
  ) as UserPatch;
  if (Object.keys(changes).length === 0) return { ok: true };
  const roleChanged = changes.role !== undefined;
  const demotesOwner = user.role === 'owner' && roleChanged && changes.role !== 'owner';
  return guardLastOwner(() =>
    withAudit(
      scope,
      {
        action: 'user.updated',
        summary: roleChanged ? `Changed ${user.name}'s role to ${changes.role}` : `Updated ${user.name}`,
        subjectType: 'user',
        subjectId: userId,
        details: {
          changes: Object.fromEntries(
            Object.entries(changes).map(([key, to]) => [key, { from: user[key as keyof typeof user], to }]),
          ),
        },
      },
      async (tx) => {
        if (demotesOwner) await lockOwners(tx, userId);
        await unwrap(tx)
          .update(users)
          .set({ ...changes, ...(roleChanged ? { sessionVersion: sql`${users.sessionVersion} + 1` } : {}) })
          .where(tenantWhere(tx, users.tenantId, eq(users.id, userId)));
      },
    ),
  );
}

/**
 * Deactivates a user, ends all their sessions and revokes their outstanding email links (02 §2.1). The
 * last active owner cannot be removed.
 */
export async function setUserActive(
  scope: TenantDb,
  userId: string,
  active: boolean,
): Promise<UpdateUserResult> {
  const user = await getUser(scope, userId);
  if (!user) return { ok: false, error: 'not_found' };
  if (user.isActive === active) return { ok: true };
  return guardLastOwner(() =>
    withAudit(
      scope,
      {
        action: active ? 'user.reactivated' : 'user.deactivated',
        summary: `${active ? 'Reactivated' : 'Deactivated'} ${user.name}`,
        subjectType: 'user',
        subjectId: userId,
      },
      async (tx) => {
        if (!active && user.role === 'owner') await lockOwners(tx, userId);
        await unwrap(tx)
          .update(users)
          .set({ isActive: active, sessionVersion: sql`${users.sessionVersion} + 1` })
          .where(tenantWhere(tx, users.tenantId, eq(users.id, userId)));
        if (!active) {
          await unwrap(tx)
            .update(userTokens)
            .set({ usedAt: new Date() })
            .where(
              tenantWhere(tx, userTokens.tenantId, eq(userTokens.userId, userId), isNull(userTokens.usedAt)),
            );
        }
      },
    ),
  );
}

/**
 * Whether a WhatsApp number already belongs to another person of the company: a colleague, or a contact
 * of a customer or partner. A user's number routes the owner's replies and the brief (02 §3.5), so it must
 * never be someone else's (final review #7). Numbers compare without spaces, brackets or dashes.
 */
export async function whatsappInUse(
  scope: TenantDb,
  phone: string,
  exceptUserId: string,
): Promise<'colleague' | 'contact' | null> {
  const bare = sql`regexp_replace(${phone}, '[\\s()-]', '', 'g')`;
  const [colleague] = await unwrap(scope)
    .select({ id: users.id })
    .from(users)
    .where(
      tenantWhere(
        scope,
        users.tenantId,
        ne(users.id, exceptUserId),
        sql`regexp_replace(${users.whatsappPhone}, '[\\s()-]', '', 'g') = ${bare}`,
      ),
    )
    .limit(1);
  if (colleague) return 'colleague';
  const [contact] = await unwrap(scope)
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      tenantWhere(
        scope,
        contacts.tenantId,
        sql`regexp_replace(${contacts.whatsappPhone}, '[\\s()-]', '', 'g') = ${bare}`,
      ),
    )
    .limit(1);
  return contact ? 'contact' : null;
}
