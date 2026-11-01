'use server';

import { asOperator, asSystem, authRepo, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { endImpersonation, IMPERSONATION_TTL_SECONDS, startImpersonation } from '@/lib/impersonation';
import { requestIp, tracedAction } from '@/lib/request-context';
import { clock, db, env } from '@/lib/server';
import { queue } from '@/lib/queue';
import { requireOperator } from '@/lib/session';
import { OPS_TENANT_COOKIE } from './_lib/context';

/** Where the browser goes next: loaded as a new page, not redirected to (see use-page-load.ts, B96). */
export interface PageLoadState {
  redirectTo?: string;
}

/** "View as": an operator opens the client app as one of the tenant's users (audited). */
export const startImpersonationAction = tracedAction(
  async (_previous: PageLoadState, formData: FormData): Promise<PageLoadState> => {
    const operator = await requireOperator();
    const parsed = z.uuid().safeParse(formData.get('userId'));
    if (!parsed.success) notFound();
    const target = await authRepo.findUserById(asSystem(db()), parsed.data);
    if (!target || !target.tenantId || target.role === 'operator' || !target.isActive) notFound();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    await opsRepo.writeOperatorAudit(op, {
      tenantId: target.tenantId,
      action: 'operator.impersonation_started',
      summary: `${operator.name} started viewing as ${target.name}`,
      subjectType: 'user',
      subjectId: target.id,
      details: {
        impersonatedUserId: target.id,
        expiresAt: new Date(clock.now().getTime() + IMPERSONATION_TTL_SECONDS * 1000).toISOString(),
      },
      ip: await requestIp(),
    });
    await startImpersonation({ operatorId: operator.id, userId: target.id, tenantId: target.tenantId });
    return { redirectTo: '/app' };
  },
);

// A redirect, not a page load (B170): clearing the cookie makes Next re-render the current /app page after
// the action, and that render sends an operator who no longer views as anyone to /ops, overriding a
// returned target. The tenant page does not depend on the cleared cookie, so B162's problem cannot occur.
export const stopImpersonationAction = tracedAction(async (): Promise<PageLoadState> => {
  const operator = await requireOperator();
  const imp = await endImpersonation(operator, 'ended');
  redirect(imp ? `/ops/tenants/${imp.tenantId}` : '/ops');
});

/** The header's tenant switcher: an empty value means all tenants. */
export const setOpsTenantAction = tracedAction(async (formData: FormData) => {
  await requireOperator();
  const parsed = z.uuid().safeParse(formData.get('tenantId'));
  const store = await cookies();
  if (!parsed.success) {
    store.delete(OPS_TENANT_COOKIE);
    return;
  }
  store.set(OPS_TENANT_COOKIE, parsed.data, {
    path: '/ops',
    httpOnly: true,
    sameSite: 'lax',
    secure: env().APP_URL.startsWith('https:'),
    maxAge: 60 * 60 * 12,
  });
});

/** B102: reads the shared forwarding mailbox now (the demo environment sleeps between visits). */
export const checkForwardingAction = tracedAction(
  async (_prev: { error: string | null; done?: string }, _formData: FormData) => {
    await requireOperator();
    if (!env().FORWARDING_IMAP_USER || !env().FORWARDING_IMAP_PASSWORD)
      return { error: 'Forwarding is not set up on this server (FORWARDING_IMAP_* variables).' };
    // No singleton key, like the cron's: the stately queue then never runs two readers at once.
    await queue().send('forwarding.sync', {});
    return { error: null, done: 'Checking now. New emails appear within a minute.' };
  },
);
