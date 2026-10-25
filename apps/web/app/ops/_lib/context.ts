import 'server-only';
import { asOperator, opsRepo, type OperatorDb } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { param } from './query';
import { clock, db } from '@/lib/server';
import { requireOperator, type SessionUser } from '@/lib/session';

// Everything an operator page needs: the operator, an OperatorDb handle, the tenant picked in the
// header's switcher ("All tenants" when none) and the real time.

export const OPS_TENANT_COOKIE = 'mr_ops_tenant';

export interface OpsContext {
  operator: SessionUser;
  op: OperatorDb;
  tenantId: string | null;
  tenants: Array<{ id: string; name: string }>;
  now: Date;
}

/** `?tenant=` (links from other pages) wins over the header's switcher. */
export async function opsContext(
  sp: Record<string, string | string[] | undefined> = {},
): Promise<OpsContext> {
  const operator = await requireOperator();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const tenants = (await opsRepo.listTenantsForOps(op)).map((t) => ({ id: t.id, name: t.name }));
  const picked = param(sp, 'tenant') ?? (await cookies()).get(OPS_TENANT_COOKIE)?.value;
  const tenantId =
    z.uuid().safeParse(picked).success && tenants.some((t) => t.id === picked) ? picked! : null;
  return { operator, op, tenantId, tenants, now: clock.now() };
}

export { dateParam, numberParam, param, withParams, type SearchParams } from './query';
