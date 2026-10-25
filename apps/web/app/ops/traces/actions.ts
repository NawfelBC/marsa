'use server';

import { isUlid, newTraceId } from '@marsa/core/trace';
import { asOperator, opsConsoleRepo, opsRepo } from '@marsa/db';
import { isJobName, jobDefinition } from '@marsa/jobs';
import { currentTraceId, runWithContext } from '@marsa/observability';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { requestIp, tracedAction } from '@/lib/request-context';
import { db } from '@/lib/server';
import { requireOperator } from '@/lib/session';

// Trace view actions (07 §4.2): pin a trace's AI inputs against the retention purge, and re-run a job
// with the same payload in a new trace that links back to this one.

const traceIdSchema = z.string().refine(isUlid, 'not a trace id');

export const pinTraceAction = tracedAction(async (formData: FormData) => {
  const operator = await requireOperator();
  const traceId = traceIdSchema.safeParse(formData.get('traceId'));
  if (!traceId.success) notFound();
  const pinned = formData.get('pinned') === 'true';
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const count = await opsConsoleRepo.setTracePinned(op, traceId.data, pinned);
  await opsRepo.writeOperatorAudit(op, {
    tenantId: null,
    action: pinned ? 'operator.trace_pinned' : 'operator.trace_unpinned',
    summary: `${operator.name} ${pinned ? 'pinned' : 'unpinned'} ${count} AI calls of trace ${traceId.data}`,
    subjectType: 'trace',
    subjectId: traceId.data,
    ip: await requestIp(),
  });
  redirect(`/ops/traces/${traceId.data}`);
});

const CONTEXT_KEYS = new Set(['traceId', 'tenantId', 'parentJobId', 'causedByTraceId']);

export const rerunJobAction = tracedAction(async (formData: FormData) => {
  const operator = await requireOperator();
  const jobId = z.uuid().safeParse(formData.get('jobId'));
  if (!jobId.success) notFound();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const job = await opsConsoleRepo.getQueueJob(op, jobId.data);
  if (!job || !isJobName(job.name)) notFound();
  // Finished jobs only: re-running a queued or running job would run the same work twice.
  if (!['completed', 'failed', 'cancelled'].includes(job.state)) notFound();
  // Never for the approval executor: a re-run could send twice (07 §4.2).
  if (jobDefinition(job.name)?.noRerun) notFound();
  const oldTrace = typeof job.data.traceId === 'string' ? job.data.traceId : null;
  const tenantId = typeof job.data.tenantId === 'string' ? job.data.tenantId : null;
  const payload = Object.fromEntries(Object.entries(job.data).filter(([key]) => !CONTEXT_KEYS.has(key)));
  const traceId = newTraceId();
  const name = job.name;
  let queued = false;
  await runWithContext({ traceId, tenantId }, async () => {
    const sent = await queue().send(name, payload, {
      // One re-run of a job at a time: a double-click queues it once.
      singletonKey: `rerun:${job.id}`,
      singletonSeconds: 60,
      newTrace: { traceId, causedByTraceId: oldTrace ?? '' },
    });
    if (!sent) return;
    queued = true;
    await opsRepo.writeOperatorAudit(
      asOperator(db(), { userId: operator.id, role: operator.role }, traceId),
      {
        tenantId,
        action: 'operator.job_rerun',
        summary: `${operator.name} re-ran ${name} from trace ${oldTrace ?? 'unknown'}`,
        subjectType: 'job',
        subjectId: job.id,
        details: { causedByTraceId: oldTrace, jobName: name },
        ip: await requestIp(),
      },
    );
  });
  // A duplicate (double-click) lands back on the original trace.
  redirect(queued ? `/ops/traces/${traceId}` : oldTrace ? `/ops/traces/${oldTrace}` : '/ops/jobs');
});
