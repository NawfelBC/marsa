import 'server-only';
import { allow } from './rate-limit';
import { asSystem, authRepo, forTenant, type TenantDb } from '@marsa/db';
import { annotateContext, currentTraceId } from '@marsa/observability';
import { NextResponse } from 'next/server';
import { signAddinToken, verifyAddinToken } from './addin-token-core';
import { env, db } from './server';
import { getSignedInUser } from './session';

// The Outlook add-in's identity (D24): the sign-in dialog turns the browser session into a bearer token,
// and every /api/addin call turns the token back into the user and their company. Operators have no
// company and never get a token.

export interface AddinUser {
  id: string;
  name: string;
  role: 'owner' | 'manager' | 'staff';
  tenantId: string;
  approvalLimitMinor: number | null;
}

/** The token for the signed-in client user (the dialog page), or null. */
export async function issueAddinToken(): Promise<string | null> {
  const user = await getSignedInUser();
  if (!user || !user.tenantId || user.role === 'operator') return null;
  const full = await authRepo.findUserById(asSystem(db(), currentTraceId()), user.id);
  if (!full || !full.tenantId) return null;
  return signAddinToken(
    { userId: full.id, tenantId: full.tenantId, sessionVersion: full.sessionVersion },
    env().AUTH_SECRET,
    Date.now(),
  );
}

/** The bearer's user and company scope, or a 401 the task pane answers by signing in again. */
export async function requireAddinUser(
  request: Request,
): Promise<{ user: AddinUser; scope: TenantDb } | { response: NextResponse }> {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const unauthorized = { response: NextResponse.json({ error: 'Sign in again' }, { status: 401 }) };
  const verified = verifyAddinToken(token, env().AUTH_SECRET, Date.now());
  if (!verified.ok) return unauthorized;
  const { claims } = verified;
  const user = await authRepo.findUserById(asSystem(db(), currentTraceId()), claims.userId);
  if (
    !user ||
    !user.isActive ||
    user.role === 'operator' ||
    user.tenantId !== claims.tenantId ||
    user.sessionVersion !== claims.sessionVersion
  )
    return unauthorized;
  if (!allow('addin', user.id))
    return { response: NextResponse.json({ error: 'Too many requests: wait a minute.' }, { status: 429 }) };
  annotateContext({ userId: user.id, tenantId: claims.tenantId });
  return {
    user: {
      id: user.id,
      name: user.name,
      role: user.role,
      tenantId: claims.tenantId,
      approvalLimitMinor: user.approvalLimitMinor,
    },
    scope: forTenant(db(), {
      tenantId: claims.tenantId,
      traceId: currentTraceId(),
      actor: { type: 'user', userId: user.id, role: user.role, operatorId: null },
    }),
  };
}
