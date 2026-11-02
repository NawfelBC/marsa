import 'server-only';
import { jwtVerify, SignJWT } from 'jose';
import { cookies } from 'next/headers';
import { asOperator, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { requestIp } from './request-context';
import { db, env } from './server';

// Operator "View as" (02 §2.1, 07 §4.8): a signed, httpOnly cookie naming the user the operator views
// the app as. It is bound to the operator who created it and expires after 2 hours.

export const IMPERSONATION_COOKIE = 'mr_imp';
export const IMPERSONATION_TTL_SECONDS = 2 * 60 * 60;

function secret(): Uint8Array {
  return new TextEncoder().encode(`impersonation:${env().AUTH_SECRET}`);
}

export interface Impersonation {
  operatorId: string;
  userId: string;
  tenantId: string;
  startedAt: number;
}

export async function startImpersonation(imp: Omit<Impersonation, 'startedAt'>): Promise<void> {
  const token = await new SignJWT({ uid: imp.userId, tid: imp.tenantId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(imp.operatorId)
    .setIssuedAt()
    .setExpirationTime(`${IMPERSONATION_TTL_SECONDS}s`)
    .sign(secret());
  (await cookies()).set(IMPERSONATION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env().APP_URL.startsWith('https:'),
    path: '/',
    maxAge: IMPERSONATION_TTL_SECONDS,
  });
}

/** The active impersonation of this operator, or null (missing, expired, tampered or someone else's). */
export async function readImpersonation(operatorId: string): Promise<Impersonation | null> {
  const token = (await cookies()).get(IMPERSONATION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ['HS256'] });
    if (payload.sub !== operatorId || typeof payload.uid !== 'string' || typeof payload.tid !== 'string')
      return null;
    return { operatorId, userId: payload.uid, tenantId: payload.tid, startedAt: (payload.iat ?? 0) * 1000 };
  } catch {
    return null;
  }
}

export async function stopImpersonation(): Promise<void> {
  (await cookies()).delete(IMPERSONATION_COOKIE);
}

/**
 * Ends this operator's impersonation, if any, and records it. Expiry needs no row of its own: the start
 * row carries `expiresAt`, and no request is guaranteed to arrive after the cookie lapses.
 */
export async function endImpersonation(
  operator: { id: string; name: string },
  reason: 'ended' | 'signed_out',
): Promise<Impersonation | null> {
  const imp = await readImpersonation(operator.id);
  await stopImpersonation();
  if (!imp) return null;
  const op = asOperator(db(), { userId: operator.id, role: 'operator' }, currentTraceId());
  // The company may have been deleted meanwhile (B224): the row then names no tenant, or the insert fails.
  const tenant = await opsRepo.getTenantForOps(op, imp.tenantId);
  await opsRepo.writeOperatorAudit(op, {
    tenantId: tenant ? imp.tenantId : null,
    action: 'operator.impersonation_ended',
    summary:
      reason === 'signed_out'
        ? `${operator.name} signed out while viewing as a client user`
        : `${operator.name} stopped viewing as a client user`,
    subjectType: 'user',
    subjectId: imp.userId,
    details: { impersonatedUserId: imp.userId, durationMs: Date.now() - imp.startedAt, reason },
    ip: await requestIp(),
  });
  return imp;
}
