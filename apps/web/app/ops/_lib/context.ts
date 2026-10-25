import 'server-only';
import { asOperator, opsRepo, type OperatorDb } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { cookies } from 'next/headers';
import { z } from 'zod';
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

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** One query parameter as a trimmed string, or undefined. */
export function param(sp: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const value = sp[key];
  const first = Array.isArray(value) ? value[0] : value;
  const trimmed = first?.trim();
  return trimmed ? trimmed.slice(0, 500) : undefined;
}

export function numberParam(sp: Record<string, string | string[] | undefined>, key: string): number | null {
  const raw = param(sp, key);
  if (raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A yyyy-mm-dd parameter as the start of that day in the operator time zone. */
export function dateParam(sp: Record<string, string | string[] | undefined>, key: string): Date | null {
  const raw = param(sp, key);
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00+04:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The current query with some keys replaced (undefined removes), for filter and paging links. */
export function withParams(
  path: string,
  sp: Record<string, string | string[] | undefined>,
  changes: Record<string, string | undefined | null>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(sp)) {
    const v = Array.isArray(value) ? value[0] : value;
    if (v !== undefined && v !== '' && !(key in changes)) query.set(key, v);
  }
  for (const [key, value] of Object.entries(changes)) if (value) query.set(key, value);
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}
