'use server';

import { asOperator, asSystem, authRepo, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { readImpersonation, startImpersonation, stopImpersonation } from '@/lib/impersonation';
import { db } from '@/lib/server';
import { requireOperator } from '@/lib/session';

async function ip(): Promise<string | null> {
  const forwarded = (await headers()).get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0]!.trim() : null;
}

/** "View as": an operator opens the client app as one of the tenant's users (audited). */
export async function startImpersonationAction(formData: FormData) {
  const operator = await requireOperator();
  const userId = z.uuid().parse(formData.get('userId'));
  const target = await authRepo.findUserById(asSystem(db()), userId);
  if (!target || !target.tenantId || target.role === 'operator' || !target.isActive) notFound();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  await opsRepo.writeOperatorAudit(op, {
    tenantId: target.tenantId,
    action: 'operator.impersonation_started',
    summary: `${operator.name} started viewing as ${target.name}`,
    subjectType: 'user',
    subjectId: target.id,
    details: { impersonatedUserId: target.id },
    ip: await ip(),
  });
  await startImpersonation({ operatorId: operator.id, userId: target.id, tenantId: target.tenantId });
  redirect('/app');
}

export async function stopImpersonationAction() {
  const operator = await requireOperator();
  const imp = await readImpersonation(operator.id);
  await stopImpersonation();
  if (imp) {
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    await opsRepo.writeOperatorAudit(op, {
      tenantId: imp.tenantId,
      action: 'operator.impersonation_ended',
      summary: `${operator.name} stopped viewing as a client user`,
      subjectType: 'user',
      subjectId: imp.userId,
      details: { impersonatedUserId: imp.userId, durationMs: Date.now() - imp.startedAt },
      ip: await ip(),
    });
    redirect(`/ops/tenants/${imp.tenantId}`);
  }
  redirect('/ops');
}
