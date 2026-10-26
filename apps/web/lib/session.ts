import 'server-only';
import type { Department, Role } from '@marsa/core/enums';
import { asSystem, authRepo, forTenant, type TenantDb } from '@marsa/db';
import { annotateContext, currentTraceId } from '@marsa/observability';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { auth } from '@/auth';
import { initials } from './auth-policy';
import { tenantDebugging } from './debug-logging';
import { requestIp } from './request-context';
import { readImpersonation } from './impersonation';
import { db } from './server';

// The per-request user check (D23): the JWT names a user; the database decides whether that user is still
// active, which role and tenant they have, and whether their sessions were revoked (session_version).

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  initials: string;
  role: Role;
  department: Department | null;
  title: string | null;
  tenantId: string | null;
  tenantName: string | null;
  tenantIsDemo: boolean;
  approvalLimitMinor: number | null;
}

export interface CurrentUser extends SessionUser {
  /** Set while an operator views the app as this user (02 §2.1). */
  operator: { id: string; name: string } | null;
}

function toSessionUser(u: authRepo.AuthUser): SessionUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    initials: initials(u.name),
    role: u.role,
    department: u.department,
    title: u.title,
    tenantId: u.tenantId,
    tenantName: u.tenantName,
    tenantIsDemo: u.tenantIsDemo,
    approvalLimitMinor: u.approvalLimitMinor,
  };
}

/** The signed-in account itself (an operator stays an operator here), or null. Cached per request. */
export const getSignedInUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const user = await authRepo.findUserById(asSystem(db(), currentTraceId()), userId);
  if (!user || !user.isActive || user.sessionVersion !== session.sv) return null;
  annotateContext({ userId: user.id, tenantId: user.tenantId });
  return toSessionUser(user);
});

/** The user the app acts as: the signed-in client user, or the user an operator is viewing as. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const signedIn = await getSignedInUser();
  if (!signedIn) return null;
  if (signedIn.role !== 'operator') return { ...signedIn, operator: null };
  const imp = await readImpersonation(signedIn.id);
  if (!imp) return { ...signedIn, operator: null };
  const target = await authRepo.findUserById(asSystem(db(), currentTraceId()), imp.userId);
  if (!target || !target.isActive || !target.tenantId || target.role === 'operator')
    return { ...signedIn, operator: null };
  annotateContext({ tenantId: target.tenantId });
  return { ...toSessionUser(target), operator: { id: signedIn.id, name: signedIn.name } };
});

/** A tenant scope for the current user, with the actor recorded for audit. */
export async function scopeFor(user: CurrentUser): Promise<TenantDb> {
  if (!user.tenantId) throw new Error('scopeFor needs a tenant user');
  const scope = forTenant(db(), {
    tenantId: user.tenantId,
    traceId: currentTraceId(),
    ip: await requestIp(),
    actor: { type: 'user', userId: user.id, role: user.role, operatorId: user.operator?.id ?? null },
  });
  annotateContext({ debug: await tenantDebugging(scope) });
  return scope;
}

/**
 * For /app pages and actions: a client user (or an operator viewing as one). Signed-out visitors go to
 * the sign-in page; operators who are not viewing as anyone go to their console.
 */
export async function requireAppUser(nextPath = '/app'): Promise<{ user: CurrentUser; scope: TenantDb }> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  if (user.role === 'operator' || !user.tenantId) redirect('/ops');
  return { user, scope: await scopeFor(user) };
}

/** For /ops: operators only; everyone else gets a 404, never a 403 (02 §2.1). */
export async function requireOperator(): Promise<SessionUser> {
  const user = await getSignedInUser();
  if (!user || user.role !== 'operator') notFound();
  return user;
}
