import { CREW } from '@marsa/core/crew';
import { isUlid } from '@marsa/core/trace';
import { opsConsoleRepo } from '@marsa/db';
import { isJobName, jobDefinition } from '@marsa/jobs';
import { Breadcrumbs, Button, DataTable, EmptyState, FilterMenu, Panel, Section, StatusDot } from '@marsa/ui';
import { Search } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { CopyButton } from '../../_components/copy-button';
import { OpsHead } from '../../_components/ops-head';
import { opsContext, param, type SearchParams } from '../../_lib/context';
import { ms, opsClock, opsTime, pretty, shortTrace, usd } from '../../_lib/format';
import { pinTraceAction, rerunJobAction } from '../actions';

export const metadata: Metadata = { title: 'Trace' };

// Trace view (07 §4.2, design/screens/OpsTraces): everything one unit of work did, in time order (the
// request, job runs, AI calls, audit rows, errors and approvals), a waterfall of where the time went, the
// selected AI call beside the timeline, and links to related traces.

type Tone = 'info' | 'ok' | 'warn' | 'crit' | 'accent' | 'muted';

type Entry = {
  at: Date;
  kind: 'request' | 'job' | 'ai' | 'audit' | 'error' | 'approval';
  step: ReactNode;
  detail: ReactNode;
  durationMs: number | null;
  status: { tone: Tone; label: string };
  /** One line for "Copy as Markdown". */
  text: string;
  key: string;
};

const KIND_LABEL = {
  request: 'Request',
  job: 'Job',
  ai: 'AI call',
  audit: 'Audit',
  error: 'Error',
  approval: 'Approval',
} as const;

const JOB_STATUS: Record<string, { tone: Tone; label: string }> = {
  started: { tone: 'info', label: 'Started' },
  succeeded: { tone: 'ok', label: 'Done' },
  retrying: { tone: 'warn', label: 'Retrying' },
  failed: { tone: 'crit', label: 'Failed' },
};

export default async function TracePage({
  params,
  searchParams,
}: {
  params: Promise<{ traceId: string }>;
  searchParams: SearchParams;
}) {
  const { traceId } = await params;
  if (!isUlid(traceId)) notFound();
  const sp = await searchParams;
  const { op, tenants } = await opsContext();
  const t = await opsConsoleRepo.traceRecords(op, traceId);
  const tenantName = (id: string | null) => tenants.find((x) => x.id === id)?.name ?? 'System';

  // Job runs: one bar per job id from its first event to its last.
  const runs = new Map<string, { name: string; start: Date; end: Date; failed: boolean }>();
  for (const e of t.jobs) {
    const run = runs.get(e.jobId) ?? { name: e.jobName, start: e.createdAt, end: e.createdAt, failed: false };
    if (e.createdAt < run.start) run.start = e.createdAt;
    const end = e.durationMs !== null && e.status !== 'started' ? e.createdAt : run.end;
    if (end > run.end) run.end = end;
    if (e.status === 'failed') run.failed = true;
    runs.set(e.jobId, run);
  }
  const bars = [
    ...[...runs.values()].map((r) => ({
      kind: 'Job',
      label: r.name,
      start: r.start,
      end: r.end,
      tone: r.failed ? 'fail' : 'job',
      callId: null as string | null,
    })),
    ...t.aiCalls.map((c) => ({
      kind: 'AI',
      label: c.promptKey,
      start: new Date(c.createdAt.getTime() - (c.latencyMs ?? 0)),
      end: c.createdAt,
      tone: c.errorKind ? 'fail' : 'ai',
      callId: c.id as string | null,
    })),
  ].sort((a, b) => a.start.getTime() - b.start.getTime());
  const allTimes = [
    ...bars.flatMap((b) => [b.start.getTime(), b.end.getTime()]),
    ...t.requests.map((r) => r.createdAt.getTime()),
    ...t.audit.map((r) => r.createdAt.getTime()),
  ];
  const first = allTimes.length ? Math.min(...allTimes) : 0;
  const span = Math.max(1, (allTimes.length ? Math.max(...allTimes) : 0) - first);

  // The span shown beside the timeline: the AI call asked for, else the slowest one.
  const picked = param(sp, 'call');
  const selected =
    t.aiCalls.find((c) => c.id === picked) ??
    [...t.aiCalls].sort((a, b) => (b.latencyMs ?? 0) - (a.latencyMs ?? 0))[0] ??
    null;

  const entries: Entry[] = [
    ...t.requests.map((r, i) => ({
      key: `request-${i}`,
      at: r.createdAt,
      kind: 'request' as const,
      step: (
        <span className="mono">
          {r.method} {r.path} → {r.status}
        </span>
      ),
      detail: `${r.userName ?? 'signed out'} · ${tenantName(r.tenantId)}`,
      durationMs: r.durationMs,
      status:
        r.status >= 500 ? { tone: 'crit' as const, label: 'Failed' } : { tone: 'ok' as const, label: 'OK' },
      text: `${r.method} ${r.path} → ${r.status} (${ms(r.durationMs)}) by ${r.userName ?? 'anonymous'}`,
    })),
    ...t.jobs.map((e, i) => ({
      key: `job-${i}`,
      at: e.createdAt,
      kind: 'job' as const,
      step: <span className="mono">{e.jobName}</span>,
      detail: (
        <>
          attempt {e.attempt} · job <span className="mono">{e.jobId.slice(0, 8)}</span>
          {e.error ? <span className="ops-cell-err"> · {e.error.slice(0, 160)}</span> : null}
        </>
      ),
      durationMs: e.durationMs,
      status: JOB_STATUS[e.status] ?? { tone: 'muted' as const, label: e.status },
      text: `${e.jobName} ${e.status} (attempt ${e.attempt}${e.durationMs !== null ? `, ${ms(e.durationMs)}` : ''})${e.error ? `: ${e.error}` : ''}`,
    })),
    ...t.aiCalls.map((c) => ({
      key: `ai-${c.id}`,
      at: c.createdAt,
      kind: 'ai' as const,
      step: (
        <a className="mono" href={`/ops/ai-calls/${c.id}`}>
          {c.promptKey} v{c.promptVersion}
        </a>
      ),
      detail: `${c.tier} · ${c.model} · ${c.tokensIn ?? 0}/${c.tokensOut ?? 0} tokens · ${usd(c.costUsd)}`,
      durationMs: c.latencyMs,
      status: c.errorKind
        ? { tone: 'crit' as const, label: c.errorKind.replaceAll('_', ' ') }
        : c.schemaValid
          ? { tone: 'ok' as const, label: 'Valid' }
          : { tone: 'warn' as const, label: 'Schema invalid' },
      text: `${c.promptKey} v${c.promptVersion} on ${c.model} (${c.tier}): ${c.tokensIn ?? 0} in / ${c.tokensOut ?? 0} out, ${usd(c.costUsd)}, ${ms(c.latencyMs)}${c.errorKind ? `, error ${c.errorKind}` : c.schemaValid ? '' : ', schema invalid'}`,
    })),
    ...t.audit.map((r, i) => ({
      key: `audit-${i}`,
      at: r.createdAt,
      kind: 'audit' as const,
      step: <span className="mono">{r.action}</span>,
      detail: `${r.summary} · ${r.actorName ?? (r.actorRoleKey ? CREW[r.actorRoleKey].title : r.actorType)}${r.ip ? ` · ${r.ip}` : ''}`,
      durationMs: null,
      status:
        r.actorType === 'operator'
          ? { tone: 'warn' as const, label: 'Operator' }
          : { tone: 'muted' as const, label: 'Written' },
      text: `${r.summary} [${r.action}]`,
    })),
    ...t.errors.map((e, i) => ({
      key: `error-${i}`,
      at: e.createdAt,
      kind: 'error' as const,
      step: (
        <a className="mono" href={`/ops/errors/${encodeURIComponent(e.fingerprint)}`}>
          {e.service} · {e.kind}
        </a>
      ),
      detail: e.message,
      durationMs: null,
      status: { tone: 'crit' as const, label: 'Error' },
      text: `${e.message} (${e.service} ${e.kind})${e.stack ? `\n${e.stack}` : ''}`,
    })),
    ...t.approvals.map((a, i) => ({
      key: `approval-${i}`,
      at: a.createdAt,
      kind: 'approval' as const,
      step: <span className="mono">{a.kind}</span>,
      detail: `${a.title}${a.executionError ? ` · ${a.executionError}` : ''}`,
      durationMs: null,
      status: a.executionError
        ? { tone: 'crit' as const, label: 'Execution failed' }
        : { tone: 'info' as const, label: a.status },
      text: `Approval "${a.title}" (${a.kind}) is ${a.status}${a.executionError ? `: ${a.executionError}` : ''}`,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const markdown = [
    `# Trace ${shortTrace(traceId)} (${traceId})`,
    '',
    t.tenantIds.length ? `Tenant: ${t.tenantIds.map(tenantName).join(', ')}` : 'Tenant: none',
    t.causedBy ? `Caused by trace ${t.causedBy}` : null,
    '',
    ...entries.map((e) => `- ${opsTime(e.at)} · ${KIND_LABEL[e.kind]} · ${e.text}`),
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
  const pinned = t.aiCalls.length > 0 && t.aiCalls.every((c) => c.pinned);
  const rerunnable = t.queued.filter(
    (j) =>
      isJobName(j.name) &&
      !jobDefinition(j.name)?.noRerun &&
      ['completed', 'failed', 'cancelled'].includes(j.state),
  );

  const failed = entries.some((e) => e.status.tone === 'crit');
  const running = t.queued.some((j) => ['created', 'retry', 'active'].includes(j.state));
  const state = failed
    ? { tone: 'crit' as const, label: 'Failed' }
    : running
      ? { tone: 'info' as const, label: 'Running' }
      : { tone: 'ok' as const, label: 'Completed' };
  // Every failure in full: recorded errors with their stack, and job runs that failed or retried.
  const failures = [
    ...t.errors
      .filter((e) => e.stack)
      .map((e) => ({
        key: `e-${e.fingerprint}-${e.createdAt.getTime()}`,
        title: e.message,
        at: e.createdAt,
        text: e.stack!,
      })),
    ...t.jobs
      .filter((e) => e.error)
      .map((e, i) => ({
        key: `j-${e.jobId}-${i}`,
        title: `${e.jobName} · attempt ${e.attempt}`,
        at: e.createdAt,
        text: e.error!,
      })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ms(Math.round(span * f)));

  return (
    <>
      <OpsHead
        stacked
        above={
          <Breadcrumbs
            items={[{ label: 'Overview', href: '/ops' }, { label: <span className="mono">{traceId}</span> }]}
          />
        }
        title={
          <>
            Trace <span className="mono ops-code">{shortTrace(traceId)}</span>
          </>
        }
        meta={
          <>
            <StatusDot tone={state.tone}>{state.label}</StatusDot>
            {t.tenantIds.length ? ` · ${t.tenantIds.map(tenantName).join(', ')}` : ''}
            {entries.length ? ` · started ${opsTime(entries[0]!.at)} · ${ms(span)}` : ''}
          </>
        }
        actions={
          <>
            {t.aiCalls.length > 0 ? (
              <form action={pinTraceAction}>
                <input type="hidden" name="traceId" value={traceId} />
                <input type="hidden" name="pinned" value={pinned ? 'false' : 'true'} />
                <Button type="submit" variant="ghost">
                  {pinned ? 'Unpin AI inputs' : 'Pin AI inputs'}
                </Button>
              </form>
            ) : null}
            <CopyButton text={markdown} label="Copy as Markdown" />
          </>
        }
      />
      {entries.length === 0 ? (
        <Panel padded>
          <EmptyState icon={<Search size={18} aria-hidden />} title="Nothing recorded for this trace">
            Reads that succeed are not logged. The trace may also be older than the retention period.
          </EmptyState>
        </Panel>
      ) : null}

      {bars.length > 0 ? (
        <section className="panel ops-wf" aria-label="Where time was spent">
          <div className="wf head">
            <span />
            <div className="axis" aria-hidden="true">
              {ticks.map((tick, i) => (
                <span key={i}>{tick}</span>
              ))}
            </div>
          </div>
          {bars.map((b, i) => {
            const left = ((b.start.getTime() - first) / span) * 100;
            const width = Math.max(0.5, ((b.end.getTime() - b.start.getTime()) / span) * 100);
            const on = b.callId !== null && b.callId === selected?.id;
            return (
              <div className={on ? 'wf on' : 'wf'} key={`${b.label}-${i}`}>
                <span className="lbl">
                  <b>{b.kind}</b> <span className="mono">{b.label}</span>
                </span>
                <div className="track">
                  <span
                    className={`bar ${b.tone}${on ? ' sel' : ''}`}
                    title={`${b.label} · ${ms(b.end.getTime() - b.start.getTime())}`}
                    style={{ left: `${Math.min(99.5, left)}%`, width: `${Math.min(100 - left, width)}%` }}
                  />
                </div>
              </div>
            );
          })}
          <div className="wf-keys">
            <span>
              <span className="key ai" />
              AI call
            </span>
            <span>
              <span className="key job" />
              Job
            </span>
            <span>
              <span className="key fail" />
              Failed
            </span>
          </div>
        </section>
      ) : null}

      {entries.length > 0 ? (
        <div className="ops-cols">
          <div className="ops-col-main">
            <Section
              title="Timeline"
              action={
                <span className="meta">
                  Merged from requests, jobs, AI calls, audit, errors and approvals
                </span>
              }
            >
              <Panel>
                <DataTable
                  caption="Timeline"
                  rows={entries}
                  rowKey={(e) => e.key}
                  selectedKey={selected ? `ai-${selected.id}` : undefined}
                  columns={[
                    { key: 'time', header: 'Time', render: (e) => opsClock(e.at) },
                    { key: 'kind', header: 'Kind', render: (e) => KIND_LABEL[e.kind] },
                    { key: 'step', header: 'Step', render: (e) => e.step },
                    { key: 'detail', header: 'Detail', wrap: true, render: (e) => e.detail },
                    {
                      key: 'duration',
                      header: 'Duration',
                      align: 'right',
                      render: (e) => (e.durationMs === null ? '—' : ms(e.durationMs)),
                    },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (e) => <StatusDot tone={e.status.tone}>{e.status.label}</StatusDot>,
                    },
                  ]}
                />
              </Panel>
              <div className="panel ops-strip">
                <span>
                  Linked traces · caused by{' '}
                  {t.causedBy ? (
                    <a className="lnk mono" href={`/ops/traces/${t.causedBy}`}>
                      {shortTrace(t.causedBy)}
                    </a>
                  ) : (
                    'none'
                  )}{' '}
                  · led to{' '}
                  {t.children.length
                    ? t.children.map((c, i) => (
                        <span key={c}>
                          {i ? ', ' : ''}
                          <a className="lnk mono" href={`/ops/traces/${c}`}>
                            {shortTrace(c)}
                          </a>
                        </span>
                      ))
                    : 'none'}
                </span>
                <span className="meta">
                  Re-run is never offered for jobs that send (<span className="mono">approval.execute</span>)
                </span>
              </div>
            </Section>

            {failures.length > 0 ? (
              <Section title="Errors in full">
                {failures.map((f) => (
                  <details className="panel sec" key={f.key}>
                    <summary>
                      <span>{f.title.slice(0, 120)}</span>
                      <span className="meta">{opsClock(f.at)}</span>
                    </summary>
                    <pre className="code flush">{f.text}</pre>
                  </details>
                ))}
              </Section>
            ) : null}

            {t.queued.length > 0 ? (
              <Section
                title="Queue jobs"
                action={<span className="meta">Payloads as the worker received them</span>}
              >
                <Panel>
                  {t.queued.map((j) => (
                    <details className="sec" key={j.id}>
                      <summary>
                        <span className="mono">
                          {j.name} · {j.state} · attempt {j.retryCount + 1}/{j.retryLimit + 1}
                        </span>
                        {rerunnable.includes(j) ? null : (
                          <span className="meta">Never re-run: it could send twice</span>
                        )}
                      </summary>
                      <pre className="code flush">{pretty(j.data)}</pre>
                      {rerunnable.includes(j) ? (
                        <form action={rerunJobAction} className="ops-ctl-form">
                          <input type="hidden" name="jobId" value={j.id} />
                          <Button type="submit" variant="secondary" size="sm">
                            Re-run in a new trace
                          </Button>
                        </form>
                      ) : null}
                    </details>
                  ))}
                </Panel>
              </Section>
            ) : null}
          </div>

          {selected ? (
            <div className="ops-col-side">
              <Section
                title="Selected span"
                action={
                  <a href={`/ops/ai-calls/${selected.id}`} className="lnk">
                    Open AI call
                  </a>
                }
              >
                {t.aiCalls.length > 1 ? (
                  <FilterMenu
                    label="AI call"
                    size="sm"
                    options={t.aiCalls.map((c) => ({
                      label: `${opsClock(c.createdAt)} ${c.promptKey}`,
                      href: `/ops/traces/${traceId}?call=${c.id}`,
                      active: c.id === selected.id,
                    }))}
                  />
                ) : null}
                <Panel>
                  <div className="ctl">
                    <div>
                      <b className="mono">{selected.promptKey}</b>
                      <span className="d">
                        {selected.crewRoleKey ? `${CREW[selected.crewRoleKey].title} · ` : ''}prompt v
                        {selected.promptVersion}
                      </span>
                    </div>
                    {selected.errorKind ? (
                      <StatusDot tone="crit">{selected.errorKind.replaceAll('_', ' ')}</StatusDot>
                    ) : selected.schemaValid ? (
                      <StatusDot tone="ok">Valid</StatusDot>
                    ) : (
                      <StatusDot tone="warn">Invalid</StatusDot>
                    )}
                  </div>
                  <div className="ctl">
                    <div>
                      <b>Model</b>
                      <span className="d">{selected.tier} tier</span>
                    </div>
                    <span className="mono">{selected.model}</span>
                  </div>
                  <div className="ctl">
                    <b>Tokens in / out</b>
                    <span className="num">
                      {selected.tokensIn ?? '—'} / {selected.tokensOut ?? '—'}
                    </span>
                  </div>
                  <div className="ctl">
                    <b>Latency</b>
                    <span className="num">{ms(selected.latencyMs)}</span>
                  </div>
                  <div className="ctl">
                    <b>Cost</b>
                    <span className="num">{usd(selected.costUsd)}</span>
                  </div>
                  <div className="ctl">
                    <b>Subject</b>
                    <span className="mono">{selected.subjectType ?? '—'}</span>
                  </div>
                </Panel>
              </Section>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
