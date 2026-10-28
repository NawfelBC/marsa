import { opsConsoleRepo } from '@marsa/db';
import { Button, Card, CardHeader, Chip, ConfirmButton, DataTable, Input, Label, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ms, opsAgo, opsTime, shortTrace } from '../_lib/format';
import { cancelJobAction, retryJobsAction } from './actions';

export const metadata: Metadata = { title: 'Jobs' };

// Jobs (07 §4.4): the queue by state from pg-boss, the last day's runs per job from job_events, and the
// schedules. Failed jobs can be retried, queued ones cancelled.

const TABS = [
  { key: 'queued', label: 'Queued' },
  { key: 'active', label: 'Active' },
  { key: 'failed', label: 'Failed' },
  { key: 'completed', label: 'Completed (24 h)' },
  { key: 'scheduled', label: 'Scheduled' },
] as const;

type Tab = (typeof TABS)[number]['key'];

const STATE_TONE: Record<string, 'info' | 'warn' | 'crit' | 'ok' | 'muted'> = {
  created: 'info',
  retry: 'warn',
  active: 'info',
  failed: 'crit',
  completed: 'ok',
  cancelled: 'muted',
};

function errorText(output: unknown): string {
  if (!output || typeof output !== 'object') return '';
  const o = output as { message?: unknown; reason?: unknown };
  return String(o.message ?? o.reason ?? '');
}

export default async function JobsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, tenants, now } = await opsContext(sp);
  const raw = param(sp, 'tab');
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'failed';
  const name = param(sp, 'name') ?? null;
  const [counts, jobs, stats, schedules] = await Promise.all([
    opsConsoleRepo.queueJobCounts(op, now),
    tab === 'scheduled' ? [] : opsConsoleRepo.listQueueJobs(op, { tab, now, tenantId, name }),
    opsConsoleRepo.jobEventsByName(op, new Date(now.getTime() - 86_400_000)),
    tab === 'scheduled' ? opsConsoleRepo.listSchedules(op) : null,
  ]);
  const tenantName = (id: unknown) => tenants.find((t) => t.id === id)?.name ?? 'System';
  const back = withParams('/ops/jobs', sp, { done: undefined, error: undefined });
  const done = param(sp, 'done');
  const error = param(sp, 'error');
  return (
    <>
      <PageHead
        eyebrow="Marsa operator"
        title="Jobs"
        sub={tenantId ? `For ${tenantName(tenantId)}` : 'All tenants'}
      />
      {done ? (
        <p className="m-sub" role="status">
          {done}.
        </p>
      ) : null}
      {error ? (
        <p className="m-field-error" role="alert">
          {error}.
        </p>
      ) : null}
      <nav
        className="m-pillnav m-opsnav"
        aria-label="Job states"
        style={{ marginBottom: 16, width: 'fit-content' }}
      >
        {TABS.map((t) => (
          <a
            key={t.key}
            className={t.key === tab ? 'm-pill is-on' : 'm-pill'}
            aria-current={t.key === tab ? 'page' : undefined}
            href={withParams('/ops/jobs', sp, { tab: t.key, done: undefined, error: undefined })}
          >
            {t.label}
            {t.key !== 'scheduled' ? ` · ${counts[t.key]}` : ''}
          </a>
        ))}
      </nav>
      {tab === 'scheduled' && schedules ? (
        <>
          <Card style={{ marginBottom: 16 }}>
            <CardHeader title="System schedules" subtitle="Cron in UTC, run by the worker" />
            <DataTable
              caption="System schedules"
              rows={schedules.system}
              rowKey={(s) => s.name}
              empty="No system schedule yet: start the worker once."
              columns={[
                { key: 'name', header: 'Job', mono: true, render: (s) => s.name },
                { key: 'cron', header: 'Cron', mono: true, render: (s) => s.cron },
                { key: 'tz', header: 'Zone', render: (s) => s.timezone },
              ]}
            />
          </Card>
          <Card>
            <CardHeader title="Tenant schedules" subtitle="In each tenant's time zone" />
            <DataTable
              caption="Tenant schedules"
              rows={schedules.tenants.filter((s) => !tenantId || s.tenantId === tenantId)}
              rowKey={(s) => s.id}
              empty="No tenant schedules yet."
              columns={[
                { key: 'tenant', header: 'Tenant', render: (s) => s.tenantName ?? '—' },
                { key: 'job', header: 'Job', mono: true, render: (s) => s.jobKey },
                { key: 'cron', header: 'Cron', mono: true, render: (s) => s.cron },
                { key: 'tz', header: 'Zone', render: (s) => s.timezone },
                {
                  key: 'on',
                  header: 'State',
                  render: (s) => (s.enabled ? <Chip tone="ok">On</Chip> : <Chip tone="muted">Off</Chip>),
                },
              ]}
            />
          </Card>
        </>
      ) : (
        <Card style={{ marginBottom: 16 }}>
          <form method="get" className="m-filters" style={{ marginBottom: 12 }}>
            <input type="hidden" name="tab" value={tab} />
            <Label label="Job name">
              <Input name="name" defaultValue={name ?? ''} placeholder="All jobs" />
            </Label>
            <span style={{ flex: '0 0 auto', minWidth: 0 }}>
              <Button type="submit" variant="secondary">
                Filter
              </Button>
            </span>
          </form>
          <DataTable
            caption={`${tab} jobs`}
            rows={jobs}
            rowKey={(j) => j.id}
            empty={tab === 'failed' ? 'No failed jobs.' : 'No jobs here.'}
            columns={[
              {
                key: 'name',
                header: 'Job',
                mono: true,
                render: (j) => <a href={`/ops/jobs/${j.id}`}>{j.name}</a>,
              },
              { key: 'tenant', header: 'Tenant', render: (j) => tenantName(j.data.tenantId) },
              {
                key: 'trace',
                header: 'Trace',
                mono: true,
                render: (j) =>
                  typeof j.data.traceId === 'string' ? (
                    <a href={`/ops/traces/${j.data.traceId}`}>{shortTrace(j.data.traceId)}</a>
                  ) : (
                    '—'
                  ),
              },
              { key: 'created', header: 'Created', mono: true, render: (j) => opsTime(j.createdOn) },
              { key: 'started', header: 'Started', render: (j) => opsAgo(j.startedOn, now) },
              {
                key: 'attempt',
                header: 'Attempt',
                render: (j) => `${j.retryCount + 1} / ${j.retryLimit + 1}`,
              },
              {
                key: 'state',
                header: 'State',
                render: (j) => <Chip tone={STATE_TONE[j.state] ?? 'muted'}>{j.state}</Chip>,
              },
              {
                key: 'duration',
                header: 'Duration',
                align: 'right',
                render: (j) =>
                  j.startedOn && j.completedOn ? ms(j.completedOn.getTime() - j.startedOn.getTime()) : '—',
              },
              {
                key: 'error',
                header: 'Error',
                render: (j) => <span className="m-sub">{errorText(j.output).slice(0, 100)}</span>,
              },
              {
                key: 'act',
                header: 'Action',
                render: (j) =>
                  j.state === 'failed' ? (
                    <form action={retryJobsAction} className="m-cluster" style={{ gap: 6 }}>
                      <input type="hidden" name="jobId" value={j.id} />
                      <input type="hidden" name="back" value={back} />
                      {j.name === 'approval.execute' ? (
                        <Label label="Approval reference" hideLabel>
                          <Input name={`ref-${j.id}`} placeholder="Approval id" required />
                        </Label>
                      ) : null}
                      <Button type="submit" variant="ghost">
                        Retry
                      </Button>
                    </form>
                  ) : j.state === 'created' || j.state === 'retry' ? (
                    <form action={cancelJobAction}>
                      <input type="hidden" name="jobId" value={j.id} />
                      <ConfirmButton
                        variant="ghost"
                        title={`Cancel ${j.name}?`}
                        description="The job will not run. Its work is not done unless something queues it again."
                        confirmLabel="Cancel the job"
                      >
                        Cancel
                      </ConfirmButton>
                    </form>
                  ) : null,
              },
            ]}
          />
          {tab === 'failed' && jobs.length > 1 ? (
            <form action={retryJobsAction} className="m-filters" style={{ marginTop: 12 }}>
              {jobs
                .filter((j) => j.name !== 'approval.execute')
                .slice(0, 200)
                .map((j) => (
                  <input key={j.id} type="hidden" name="jobId" value={j.id} />
                ))}
              <input type="hidden" name="back" value={back} />
              <Label
                label={`Type ${Math.min(200, jobs.filter((j) => j.name !== 'approval.execute').length)} to retry every failed job shown`}
              >
                <Input name="confirm" inputMode="numeric" required />
              </Label>
              <span style={{ flex: '0 0 auto', minWidth: 0 }}>
                <Button type="submit" variant="secondary">
                  Retry all shown
                </Button>
              </span>
            </form>
          ) : null}
        </Card>
      )}
      <Card>
        <CardHeader title="Last 24 hours by job" subtitle="From job_events" />
        <DataTable
          caption="Runs by job in the last 24 hours"
          rows={stats}
          rowKey={(s) => s.jobName}
          empty="No job has run in the last day."
          columns={[
            { key: 'name', header: 'Job', mono: true, render: (s) => s.jobName },
            { key: 'ok', header: 'Succeeded', align: 'right', render: (s) => s.succeeded },
            { key: 'retry', header: 'Retrying', align: 'right', render: (s) => s.retrying },
            { key: 'fail', header: 'Failed', align: 'right', render: (s) => s.failed },
            {
              key: 'p95',
              header: 'p95',
              align: 'right',
              render: (s) => (s.p95 === null ? '—' : ms(Math.round(Number(s.p95)))),
            },
          ]}
        />
      </Card>
    </>
  );
}
