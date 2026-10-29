import { agoLabel } from '@marsa/core/metrics';
import { bandLevel } from '@marsa/core/ops/health';
import { parseTraceRef } from '@marsa/core/trace';
import { opsConsoleRepo } from '@marsa/db';
import {
  Button,
  ConfirmButton,
  DataTable,
  Fact,
  FactsStrip,
  FilterMenu,
  Notice,
  Panel,
  SearchField,
  Section,
  StatusDot,
  Tabs,
  type Tone,
} from '@marsa/ui';
import { AlertTriangle, Check } from 'lucide-react';
import type { Metadata } from 'next';
import { OpsHead } from '../_components/ops-head';
import { opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ms, opsClock, OPS_TIME_ZONE, opsShort, pretty, shortTrace } from '../_lib/format';
import { LEVEL_TONE, thresholds } from '../_lib/overview';
import { cancelJobAction, retryJobsAction } from './actions';

export const metadata: Metadata = { title: 'Jobs' };

// Jobs (07 §4.4, design/screens/OpsJobs): each queue's state and health, then the jobs by state from
// pg-boss with one opened in place (its error, payload and the retry). Failed jobs can be retried (one, or
// the filtered set after a dialog with the count), queued ones cancelled.

const TABS = [
  { key: 'queued', label: 'Queued' },
  { key: 'active', label: 'Active' },
  { key: 'failed', label: 'Failed' },
  { key: 'completed', label: 'Completed · 24 h' },
  { key: 'scheduled', label: 'Scheduled' },
] as const;

type Tab = (typeof TABS)[number]['key'];

const STATE: Record<string, { label: string; tone: Tone }> = {
  created: { label: 'Queued', tone: 'info' },
  retry: { label: 'Retrying', tone: 'warn' },
  active: { label: 'Active', tone: 'info' },
  failed: { label: 'Failed', tone: 'crit' },
  completed: { label: 'Completed', tone: 'ok' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

const MAX_BULK = 200;

function errorText(output: unknown): string {
  if (!output || typeof output !== 'object') return '';
  const o = output as { message?: unknown; reason?: unknown; stack?: unknown };
  return String(o.stack ?? o.message ?? o.reason ?? '');
}

export default async function JobsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, tenants, now } = await opsContext(sp);
  const raw = param(sp, 'tab');
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'failed';
  const name = param(sp, 'name') ?? null;
  const q = param(sp, 'q')?.trim() || null;
  const ref = q ? parseTraceRef(q) : null;
  const search = ref ? ref.value : q;
  const [counts, jobs, stats, schedules, queues] = await Promise.all([
    opsConsoleRepo.queueJobCounts(op, now, tenantId),
    tab === 'scheduled' ? [] : opsConsoleRepo.listQueueJobs(op, { tab, now, tenantId, name, search }),
    opsConsoleRepo.jobEventsByName(op, new Date(now.getTime() - 86_400_000), tenantId),
    opsConsoleRepo.listSchedules(op),
    opsConsoleRepo.queueByName(op, { now, tenantId }),
  ]);
  const band = thresholds().overview.queueOldestMinutes;
  const tenantName = (id: unknown) => tenants.find((t) => t.id === id)?.name ?? 'System';
  const clean = { done: undefined, error: undefined, open: undefined };
  const back = withParams('/ops/jobs', sp, clean);
  const done = param(sp, 'done');
  const error = param(sp, 'error');
  const tenantSchedules = schedules.tenants.filter((s) => !tenantId || s.tenantId === tenantId);

  const failedByName = new Map(stats.map((s) => [s.jobName, s]));
  const queueRows = queues.map((qu) => {
    const waited = qu.oldestQueuedAt ? (now.getTime() - qu.oldestQueuedAt.getTime()) / 60_000 : null;
    return { ...qu, failed: failedByName.get(qu.name)?.failed ?? 0, level: bandLevel(waited, band) };
  });
  const oldest = queues
    .map((qu) => qu.oldestQueuedAt)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const names = [...new Set([...queues.map((qu) => qu.name), ...stats.map((s) => s.jobName)])].sort();

  // The failed job opened in place: the one asked for, else the newest failure (design/screens/OpsJobs).
  const openId = param(sp, 'open') ?? (tab === 'failed' ? jobs[0]?.id : undefined);
  const retryable = jobs
    .filter((j) => j.state === 'failed' && j.name !== 'approval.execute')
    .slice(0, MAX_BULK);

  return (
    <>
      <OpsHead
        title="Jobs"
        meta={`pg-boss queues · ${tenantId ? tenantName(tenantId) : 'All tenants'} · ${OPS_TIME_ZONE}`}
        actions={
          tab === 'failed' && retryable.length > 1 ? (
            <form action={retryJobsAction}>
              {retryable.map((j) => (
                <input key={j.id} type="hidden" name="jobId" value={j.id} />
              ))}
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="confirm" value={retryable.length} />
              <ConfirmButton
                variant="secondary"
                title={`Retry ${retryable.length} failed jobs?`}
                description="Every failed job in this list runs again now. Approval executions are left out: each needs its approval reference typed."
                confirmLabel={`Retry ${retryable.length}`}
              >
                Retry filtered
              </ConfirmButton>
            </form>
          ) : null
        }
      />
      {done ? <Notice icon={<Check size={16} aria-hidden />} tone="ok" title={`${done}.`} /> : null}
      {error ? (
        <Notice icon={<AlertTriangle size={16} aria-hidden />} tone="crit" title={`${error}.`} />
      ) : null}

      <FactsStrip>
        <Fact label="Queued" value={counts.queued} />
        <Fact label="Active" value={counts.active} />
        <Fact label="Failed · 24 h" value={stats.reduce((n, s) => n + s.failed, 0)} />
        <Fact label="Oldest queued" value={oldest ? agoLabel(oldest, now) : 'None'} />
        <Fact label="Scheduled per tenant" value={tenantSchedules.filter((s) => s.enabled).length} />
      </FactsStrip>

      <Section
        title="Queues"
        action={
          <span className="meta">
            Amber when the oldest job waits over {band.amber} min, red over {band.red} min
          </span>
        }
      >
        <Panel>
          <DataTable
            caption="Queues"
            rows={queueRows}
            rowKey={(qu) => qu.name}
            rowHref={(qu) => withParams('/ops/jobs', sp, { ...clean, name: qu.name })}
            selectedKey={name ?? undefined}
            empty="No queue yet: start the worker once."
            columns={[
              { key: 'name', header: 'Job name', mono: true, strong: true, render: (qu) => qu.name },
              { key: 'queued', header: 'Queued', align: 'right', render: (qu) => qu.queued },
              { key: 'active', header: 'Active', align: 'right', render: (qu) => qu.active },
              { key: 'retry', header: 'Retry', align: 'right', render: (qu) => qu.retry },
              { key: 'failed', header: 'Failed · 24 h', align: 'right', render: (qu) => qu.failed },
              {
                key: 'oldest',
                header: 'Oldest queued',
                render: (qu) => (qu.oldestQueuedAt ? agoLabel(qu.oldestQueuedAt, now) : '—'),
              },
              {
                key: 'completed',
                header: 'Last completed',
                render: (qu) => opsShort(qu.lastCompletedAt, now),
              },
              {
                key: 'health',
                header: 'Health',
                render: (qu) => (
                  <StatusDot tone={LEVEL_TONE[qu.level]}>
                    {qu.level === 'ok' ? 'Healthy' : qu.level === 'warn' ? 'Slow' : 'Stalled'}
                  </StatusDot>
                ),
              },
            ]}
          />
        </Panel>
      </Section>

      <Section title="Last 24 hours by job" action={<span className="meta">Runs from job_events</span>}>
        <Panel>
          <DataTable
            caption="Runs by job in the last 24 hours"
            rows={stats}
            rowKey={(st) => st.jobName}
            empty="No job has run in the last day."
            columns={[
              { key: 'name', header: 'Job', mono: true, strong: true, render: (st) => st.jobName },
              { key: 'ok', header: 'Succeeded', align: 'right', render: (st) => st.succeeded },
              { key: 'retry', header: 'Retrying', align: 'right', render: (st) => st.retrying },
              { key: 'fail', header: 'Failed', align: 'right', render: (st) => st.failed },
              {
                key: 'p95',
                header: 'p95',
                align: 'right',
                render: (st) => (st.p95 === null ? '—' : ms(Math.round(Number(st.p95)))),
              },
            ]}
          />
        </Panel>
      </Section>

      <section className="sec" aria-label="Jobs by state">
        <Tabs
          label="Job states"
          size="sm"
          value={tab}
          items={TABS.map((t) => ({
            id: t.key,
            label: t.label,
            href: withParams('/ops/jobs', sp, { ...clean, tab: t.key }),
            count: t.key === 'scheduled' ? tenantSchedules.length + schedules.system.length : counts[t.key],
          }))}
        />

        {tab === 'scheduled' ? (
          <>
            <Section
              title="System schedules"
              action={<span className="meta">Cron in UTC, run by the worker</span>}
            >
              <Panel>
                <DataTable
                  caption="System schedules"
                  rows={schedules.system}
                  rowKey={(s) => s.name}
                  empty="No system schedule yet: start the worker once."
                  columns={[
                    { key: 'name', header: 'Job', mono: true, strong: true, render: (s) => s.name },
                    { key: 'cron', header: 'Cron', mono: true, render: (s) => s.cron },
                    { key: 'tz', header: 'Zone', render: (s) => s.timezone },
                  ]}
                />
              </Panel>
            </Section>
            <Section
              title="Tenant schedules"
              action={<span className="meta">In each tenant&rsquo;s time zone</span>}
            >
              <Panel>
                <DataTable
                  caption="Tenant schedules"
                  rows={tenantSchedules}
                  rowKey={(s) => s.id}
                  empty="No tenant schedules yet."
                  columns={[
                    { key: 'tenant', header: 'Tenant', strong: true, render: (s) => s.tenantName ?? '—' },
                    { key: 'job', header: 'Job', mono: true, render: (s) => s.jobKey },
                    { key: 'cron', header: 'Cron', mono: true, render: (s) => s.cron },
                    { key: 'tz', header: 'Zone', render: (s) => s.timezone },
                    {
                      key: 'on',
                      header: 'State',
                      render: (s) =>
                        s.enabled ? (
                          <StatusDot tone="ok">On</StatusDot>
                        ) : (
                          <StatusDot tone="muted">Off</StatusDot>
                        ),
                    },
                  ]}
                />
              </Panel>
            </Section>
          </>
        ) : (
          <>
            <div className="ops-filters">
              <form method="get" role="search" aria-label="Jobs" className="ops-search">
                <input type="hidden" name="tab" value={tab} />
                {name ? <input type="hidden" name="name" value={name} /> : null}
                <SearchField
                  label="Search jobs"
                  name="q"
                  defaultValue={q ?? ''}
                  placeholder="Job id, trace code or payload text"
                />
              </form>
              <FilterMenu
                label="Job name"
                size="sm"
                options={[
                  {
                    label: 'All jobs',
                    href: withParams('/ops/jobs', sp, { ...clean, name: undefined }),
                  },
                  ...names.map((n) => ({
                    label: n,
                    href: withParams('/ops/jobs', sp, { ...clean, name: n }),
                    active: n === name,
                  })),
                ]}
              />
              <span className="meta ops-filters-note">Bulk retry asks you to confirm the count first</span>
            </div>
            <Panel>
              <div className="tbl-wrap" tabIndex={0}>
                <table className="tbl ops-jobs">
                  <caption className="sr-only">{`${TABS.find((t) => t.key === tab)!.label} jobs`}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Job</th>
                      <th scope="col">Tenant</th>
                      <th scope="col">Trace</th>
                      <th scope="col">Created</th>
                      <th scope="col">Started</th>
                      <th scope="col" className="r">
                        Attempt
                      </th>
                      <th scope="col">State</th>
                      <th scope="col" className="r">
                        Duration
                      </th>
                      <th scope="col" className="r">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.length === 0 ? (
                      <tr className="tbl-empty">
                        <td colSpan={9}>{tab === 'failed' ? 'No failed jobs.' : 'No jobs here.'}</td>
                      </tr>
                    ) : (
                      jobs.flatMap((j) => {
                        const open = j.id === openId;
                        const traceId = typeof j.data.traceId === 'string' ? j.data.traceId : null;
                        const state = STATE[j.state] ?? { label: j.state, tone: 'muted' as const };
                        const row = (
                          <tr key={j.id} className={open ? 'open' : undefined}>
                            <td className="mono strong">
                              <a href={withParams('/ops/jobs', sp, { ...clean, open: j.id })}>{j.name}</a>
                            </td>
                            <td>{tenantName(j.data.tenantId)}</td>
                            <td className="mono">
                              {traceId ? (
                                <a href={`/ops/traces/${traceId}`} className="lnk">
                                  {shortTrace(traceId)}
                                </a>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="num">{opsClock(j.createdOn)}</td>
                            <td className="num">{j.startedOn ? opsClock(j.startedOn) : '—'}</td>
                            <td className="r num">
                              {j.retryCount + 1} / {j.retryLimit + 1}
                            </td>
                            <td>
                              <StatusDot tone={state.tone}>{state.label}</StatusDot>
                            </td>
                            <td className="r num">
                              {j.startedOn && j.completedOn
                                ? ms(j.completedOn.getTime() - j.startedOn.getTime())
                                : '—'}
                            </td>
                            <td className="r">{open ? null : <JobAction job={j} back={back} />}</td>
                          </tr>
                        );
                        if (!open) return [row];
                        const err = errorText(j.output);
                        return [
                          row,
                          <tr key={`${j.id}-detail`} className="detail">
                            <td colSpan={9}>
                              <div className="ops-job-detail">
                                <dl className="kv left">
                                  <dt>Job id</dt>
                                  <dd className="mono">{j.id}</dd>
                                  <dt>Attempts</dt>
                                  <dd className="num">
                                    {j.retryCount + 1} of {j.retryLimit + 1}
                                    {j.state === 'failed' ? ', then stopped' : ''}
                                  </dd>
                                  {typeof j.data.approvalId === 'string' ? (
                                    <>
                                      <dt>Approval</dt>
                                      <dd className="mono">{j.data.approvalId}</dd>
                                    </>
                                  ) : null}
                                  <dt>Start after</dt>
                                  <dd className="num">{opsShort(j.startAfter, now)}</dd>
                                </dl>
                                <div className="ops-job-code">
                                  <span className="meta">{err ? 'Error · last attempt' : 'Output'}</span>
                                  <pre className="code">{err || pretty(j.output)}</pre>
                                </div>
                                <div className="ops-job-code">
                                  <span className="meta">Payload</span>
                                  <pre className="code">{pretty(j.data)}</pre>
                                </div>
                              </div>
                              <div className="ops-job-actions">
                                <JobAction job={j} back={back} primary />
                                {traceId ? (
                                  <Button href={`/ops/traces/${traceId}`} variant="secondary" size="sm">
                                    Open trace
                                  </Button>
                                ) : null}
                                <Button href={`/ops/jobs/${j.id}`} variant="ghost" size="sm">
                                  Job page
                                </Button>
                                {j.name === 'approval.execute' ? (
                                  <span className="meta ops-filters-note">
                                    Retrying a send asks you to type the approval reference. The idempotency
                                    key stops a second send.
                                  </span>
                                ) : null}
                              </div>
                            </td>
                          </tr>,
                        ];
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
            <span className="meta num">
              Showing {jobs.length} {TABS.find((t) => t.key === tab)!.label.toLowerCase()} jobs
            </span>
          </>
        )}
      </section>
    </>
  );
}

/** Retry (failed) or Cancel (queued); an approval execution needs its reference typed (07 §4.4). */
function JobAction({
  job,
  back,
  primary = false,
}: {
  job: opsConsoleRepo.QueueJob;
  back: string;
  primary?: boolean;
}) {
  if (job.state === 'failed')
    return (
      <form action={retryJobsAction} className="ops-form inline ops-job-retry">
        <input type="hidden" name="jobId" value={job.id} />
        <input type="hidden" name="back" value={back} />
        {job.name === 'approval.execute' ? (
          <label className="field sm">
            <span className="sr-only">Approval reference</span>
            <input name={`ref-${job.id}`} placeholder="Approval id" required />
          </label>
        ) : null}
        <Button type="submit" variant={primary ? 'primary' : 'ghost'} size="sm">
          {primary ? 'Retry now' : 'Retry'}
        </Button>
      </form>
    );
  if (job.state === 'created' || job.state === 'retry')
    return (
      <form action={cancelJobAction} className="ops-form inline ops-job-retry">
        <input type="hidden" name="jobId" value={job.id} />
        <ConfirmButton
          variant="ghost"
          size="sm"
          title={`Cancel ${job.name}?`}
          description="The job will not run. Its work is not done unless something queues it again."
          confirmLabel="Cancel the job"
        >
          Cancel
        </ConfirmButton>
      </form>
    );
  return null;
}
