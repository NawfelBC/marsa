'use server';

import { asOperator, asSystem, authRepo, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { endImpersonation, IMPERSONATION_TTL_SECONDS, startImpersonation } from '@/lib/impersonation';
import { requestIp, tracedAction } from '@/lib/request-context';
import { clock, db } from '@/lib/server';
import { requireOperator } from '@/lib/session';

/** "View as": an operator opens the client app as one of the tenant's users (audited). */
export const startImpersonationAction = tracedAction(async (formData: FormData) => {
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
  redirect('/app');
});

export const stopImpersonationAction = tracedAction(async () => {
  const operator = await requireOperator();
  const imp = await endImpersonation(operator, 'ended');
  redirect(imp ? `/ops/tenants/${imp.tenantId}` : '/ops');
});
