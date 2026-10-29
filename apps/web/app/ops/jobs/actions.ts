'use server';

import { asOperator, opsConsoleRepo, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { requestIp, tracedAction } from '@/lib/request-context';
import { db } from '@/lib/server';
import { requireOperator } from '@/lib/session';
import { backTo } from '../_lib/back';

// Jobs actions (07 §4.4): retry failed jobs (one or a confirmed filtered set), cancel queued ones. A retry
// of the approval executor needs the approval reference typed in, and its idempotency key prevents a
// second send regardless.

const MAX_BULK = 200;

export const retryJobsAction = tracedAction(async (formData: FormData) => {
  const operator = await requireOperator();
  const ids = z.array(z.uuid()).min(1).max(MAX_BULK).safeParse(formData.getAll('jobId'));
  if (!ids.success) notFound();
  const back = backTo(formData.get('back'), '/ops/jobs', '/ops/jobs?tab=failed');
  if (ids.data.length > 1 && formData.get('confirm') !== String(ids.data.length)) {
    redirect(
      `${back}${back.includes('?') ? '&' : '?'}error=${encodeURIComponent('Confirm the number of jobs to retry')}`,
    );
  }
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const jobs = (await Promise.all(ids.data.map((id) => opsConsoleRepo.getQueueJob(op, id)))).filter(
    (j): j is opsConsoleRepo.QueueJob => j !== null && j.state === 'failed',
  );
  for (const job of jobs) {
    if (job.name === 'approval.execute') {
      const typed = String(formData.get(`ref-${job.id}`) ?? '').trim();
      if (ids.data.length > 1 || !typed || typed !== String(job.data.approvalId ?? '')) {
        redirect(
          `${back}${back.includes('?') ? '&' : '?'}error=${encodeURIComponent('Type the approval reference to retry an approval execution')}`,
        );
      }
    }
  }
  const byName = new Map<string, string[]>();
  for (const job of jobs) byName.set(job.name, [...(byName.get(job.name) ?? []), job.id]);
  let retried = 0;
  for (const [name, list] of byName) retried += await queue().retry(name, list);
  await opsRepo.writeOperatorAudit(op, {
    tenantId: jobs.length === 1 && typeof jobs[0]!.data.tenantId === 'string' ? jobs[0]!.data.tenantId : null,
    action: 'operator.jobs_retried',
    summary: `${operator.name} retried ${retried} failed ${retried === 1 ? 'job' : 'jobs'}`,
    details: { jobIds: jobs.map((j) => j.id), names: [...byName.keys()] },
    ip: await requestIp(),
  });
  redirect(`${back}${back.includes('?') ? '&' : '?'}done=${encodeURIComponent(`Retried ${retried}`)}`);
});

export const cancelJobAction = tracedAction(async (formData: FormData) => {
  const operator = await requireOperator();
  const id = z.uuid().safeParse(formData.get('jobId'));
  if (!id.success) notFound();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const job = await opsConsoleRepo.getQueueJob(op, id.data);
  if (!job || !['created', 'retry'].includes(job.state)) notFound();
  const cancelled = await queue().cancel(job.name, [job.id]);
  await opsRepo.writeOperatorAudit(op, {
    tenantId: typeof job.data.tenantId === 'string' ? job.data.tenantId : null,
    action: 'operator.job_cancelled',
    summary: `${operator.name} cancelled ${job.name}`,
    subjectType: 'job',
    subjectId: job.id,
    ip: await requestIp(),
  });
  redirect(`/ops/jobs?tab=queued&done=${encodeURIComponent(cancelled ? 'Cancelled' : 'Already started')}`);
});
