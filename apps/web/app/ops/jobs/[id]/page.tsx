import { opsConsoleRepo } from '@marsa/db';
import { Button, Card, CardHeader, Field, FieldGrid, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { opsContext } from '../../_lib/context';
import { opsTime, pretty, shortTrace } from '../../_lib/format';

export const metadata: Metadata = { title: 'Job' };

// One queue job: its state, attempts, payload and output (07 §4.4 "view payload").
export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { op, tenants } = await opsContext();
  const job = await opsConsoleRepo.getQueueJob(op, id);
  if (!job) notFound();
  const traceId = typeof job.data.traceId === 'string' ? job.data.traceId : null;
  return (
    <>
      <PageHead
        eyebrow="Job"
        title={<span className="m-mono m-title-mono">{job.name}</span>}
        sub={<span className="m-mono">{job.id}</span>}
        actions={
          traceId ? (
            <Button href={`/ops/traces/${traceId}`} variant="secondary">
              Trace {shortTrace(traceId)}
            </Button>
          ) : null
        }
      />
      <Card style={{ marginBottom: 16 }}>
        <FieldGrid>
          <Field label="State" value={job.state} />
          <Field label="Tenant" value={tenants.find((t) => t.id === job.data.tenantId)?.name ?? 'System'} />
          <Field label="Attempt" value={`${job.retryCount + 1} of ${job.retryLimit + 1}`} />
          <Field label="Created" value={opsTime(job.createdOn)} mono />
          <Field label="Start after" value={opsTime(job.startAfter)} mono />
          <Field label="Started" value={opsTime(job.startedOn)} mono />
          <Field label="Completed" value={opsTime(job.completedOn)} mono />
        </FieldGrid>
      </Card>
      <Card style={{ marginBottom: 16 }}>
        <CardHeader title="Payload" />
        <pre className="m-code m-code--tall">{pretty(job.data)}</pre>
      </Card>
      <Card>
        <CardHeader title="Output" />
        <pre className="m-code m-code--tall">{pretty(job.output)}</pre>
      </Card>
    </>
  );
}
