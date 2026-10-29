import { opsConsoleRepo } from '@marsa/db';
import { Breadcrumbs, Button, Panel, Section, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { OpsHead } from '../../_components/ops-head';
import { opsContext } from '../../_lib/context';
import { opsTime, pretty, shortTrace } from '../../_lib/format';

export const metadata: Metadata = { title: 'Job' };

// One queue job: its state, attempts, payload and output (07 §4.4 "view payload"), in OpsJobs' opened row.
export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { op, tenants } = await opsContext();
  const job = await opsConsoleRepo.getQueueJob(op, id);
  if (!job) notFound();
  const traceId = typeof job.data.traceId === 'string' ? job.data.traceId : null;
  return (
    <>
      <OpsHead
        above={<Breadcrumbs items={[{ label: 'Jobs', href: '/ops/jobs' }, { label: job.name }]} />}
        title={<span className="mono">{job.name}</span>}
        meta={<span className="mono">{job.id}</span>}
        actions={
          traceId ? (
            <Button href={`/ops/traces/${traceId}`} variant="secondary">
              Trace {shortTrace(traceId)}
            </Button>
          ) : null
        }
      />
      <Panel padded>
        <dl className="kv left">
          <dt>State</dt>
          <dd>
            <StatusDot tone={job.state === 'failed' ? 'crit' : job.state === 'completed' ? 'ok' : 'info'}>
              {job.state}
            </StatusDot>
          </dd>
          <dt>Tenant</dt>
          <dd>{tenants.find((t) => t.id === job.data.tenantId)?.name ?? 'System'}</dd>
          <dt>Attempt</dt>
          <dd className="num">
            {job.retryCount + 1} of {job.retryLimit + 1}
          </dd>
          <dt>Created</dt>
          <dd className="mono">{opsTime(job.createdOn)}</dd>
          <dt>Start after</dt>
          <dd className="mono">{opsTime(job.startAfter)}</dd>
          <dt>Started</dt>
          <dd className="mono">{opsTime(job.startedOn)}</dd>
          <dt>Completed</dt>
          <dd className="mono">{opsTime(job.completedOn)}</dd>
        </dl>
      </Panel>
      <Section title="Payload">
        <pre className="code">{pretty(job.data)}</pre>
      </Section>
      <Section title="Output">
        <pre className="code">{pretty(job.output)}</pre>
      </Section>
    </>
  );
}
