'use server';

import { ERROR_GROUP_STATUSES } from '@marsa/core/enums';
import { asOperator, opsConsoleRepo, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { requestIp, tracedAction } from '@/lib/request-context';
import { db } from '@/lib/server';
import { requireOperator } from '@/lib/session';

// Error triage (07 §4.5): an operator marks a group open, resolved or ignored, with a note.
const Form = z.object({
  fingerprint: z.string().regex(/^[\w-]{1,128}$/),
  status: z.enum(ERROR_GROUP_STATUSES),
  note: z
    .string()
    .trim()
    .max(1000)
    .transform((v) => (v === '' ? null : v)),
});

export const setErrorGroupAction = tracedAction(async (formData: FormData) => {
  const operator = await requireOperator();
  const parsed = Form.safeParse({
    fingerprint: formData.get('fingerprint'),
    status: formData.get('status'),
    note: formData.get('note') ?? '',
  });
  if (!parsed.success) notFound();
  const { fingerprint, ...input } = parsed.data;
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  await opsConsoleRepo.setErrorGroup(op, fingerprint, input);
  await opsRepo.writeOperatorAudit(op, {
    tenantId: null,
    action: 'operator.error_group_updated',
    summary: `${operator.name} marked error ${fingerprint} ${input.status}`,
    subjectType: 'error_group',
    subjectId: fingerprint,
    details: input,
    ip: await requestIp(),
  });
  // Back to the list the group was opened from, else to the group's own page.
  const back = z.string().startsWith('/ops/errors').max(2000).safeParse(formData.get('back'));
  redirect(back.success ? back.data : `/ops/errors/${fingerprint}`);
});
