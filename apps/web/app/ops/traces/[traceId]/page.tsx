import { CREW } from '@marsa/core/crew';
import { isUlid } from '@marsa/core/trace';
import { opsConsoleRepo } from '@marsa/db';
import { isJobName, jobDefinition } from '@marsa/jobs';
import { Button, Card, CardHeader, Chip, EmptyState, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { CopyButton } from '../../_components/copy-button';
import { opsContext } from '../../_lib/context';
import { ms, opsClock, opsTime, pretty, shortTrace, usd } from '../../_lib/format';
import { pinTraceAction, rerunJobAction } from '../actions';

export const metadata: Metadata = { title: 'Trace' };

// Trace view (07 §4.2): everything one unit of work did, in time order: the request, job runs, AI calls,
// audit rows, errors and approvals, with a strip showing where the time went and links to related traces.

type Entry = {
  at: Date;
  kind: 'request' | 'job' | 'ai' | 'audit' | 'error' | 'approval';
  tone: 'info' | 'ok' | 'warn' | 'crit' | 'accent' | 'muted';
  title: ReactNode;
  text: string;
  meta?: ReactNode;
  detail?: ReactNode;
};

const KIND_LABEL = {
  request: 'Request',
  job: 'Job',
  ai: 'AI call',
  audit: 'Audit',
  error: 'Error',
  approval: 'Approval',
} as const;

function Details({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details style={{ marginTop: 6 }}>
      <summary className="m-sub" style={{ cursor: 'pointer' }}>
        {summary}
      </summary>
      <div style={{ marginTop: 6 }}>{children}</div>
    </details>
  );
}

export default async function TracePage({ params }: { params: Promise<{ traceId: string }> }) {
  const { traceId } = await params;
  if (!isUlid(traceId)) notFound();
  const { op, tenants } = await opsContext();
  const t = await opsConsoleRepo.traceRecords(op, traceId);
  const tenantName = (id: string | null) => tenants.find((x) => x.id === id)?.name ?? 'System';

  // Job runs: one bar per job id from its first event to its last.
  const runs = new Map<string, { name: string; start: Date; end: Date; failed: boolean; attempts: number }>();
  for (const e of t.jobs) {
    const run = runs.get(e.jobId) ?? {
      name: e.jobName,
      start: e.createdAt,
      end: e.createdAt,
      failed: false,
      attempts: 0,
    };
    if (e.createdAt < run.start) run.start = e.createdAt;
    const end = e.durationMs !== null && e.status !== 'started' ? e.createdAt : run.end;
    if (end > run.end) run.end = end;
    if (e.status === 'started' && e.durationMs === null) run.attempts = Math.max(run.attempts, e.attempt);
    if (e.status === 'failed') run.failed = true;
    runs.set(e.jobId, run);
  }
  const bars = [
    ...[...runs.values()].map((r) => ({
      label: r.name,
      start: r.start,
      end: r.end,
      tone: r.failed ? 'fail' : 'job',
    })),
    ...t.aiCalls.map((c) => ({
      label: `${c.promptKey} v${c.promptVersion}`,
      start: new Date(c.createdAt.getTime() - (c.latencyMs ?? 0)),
      end: c.createdAt,
      tone: c.errorKind ? 'fail' : 'ai',
    })),
  ];
  const allTimes = [
    ...bars.flatMap((b) => [b.start.getTime(), b.end.getTime()]),
    ...t.requests.map((r) => r.createdAt.getTime()),
    ...t.audit.map((r) => r.createdAt.getTime()),
  ];
  const first = allTimes.length ? Math.min(...allTimes) : 0;
  const span = Math.max(1, (allTimes.length ? Math.max(...allTimes) : 0) - first);

  const entries: Entry[] = [
    ...t.requests.map((r) => ({
      at: r.createdAt,
      kind: 'request' as const,
      tone: r.status >= 500 ? ('crit' as const) : ('info' as const),
      title: (
        <span className="m-mono">
          {r.method} {r.path} → {r.status}
        </span>
      ),
      text: `${r.method} ${r.path} → ${r.status} (${ms(r.durationMs)}) by ${r.userName ?? 'anonymous'}`,
      meta: `${ms(r.durationMs)} · ${r.userName ?? 'signed out'} · ${tenantName(r.tenantId)}`,
    })),
    ...t.jobs.map((e) => ({
      at: e.createdAt,
      kind: 'job' as const,
      tone:
        e.status === 'failed'
          ? ('crit' as const)
          : e.status === 'retrying'
            ? ('warn' as const)
            : e.status === 'succeeded'
              ? ('ok' as const)
              : ('muted' as const),
      title: (
        <span className="m-mono">
          {e.jobName} {e.status}
        </span>
      ),
      text: `${e.jobName} ${e.status} (attempt ${e.attempt}${e.durationMs !== null ? `, ${ms(e.durationMs)}` : ''})${e.error ? `: ${e.error}` : ''}`,
      meta: `attempt ${e.attempt}${e.durationMs !== null ? ` · ${ms(e.durationMs)}` : ''} · job ${e.jobId.slice(0, 8)}`,
      detail: e.error ? <pre className="m-code">{e.error}</pre> : undefined,
    })),
    ...t.aiCalls.map((c) => ({
      at: c.createdAt,
      kind: 'ai' as const,
      tone: c.errorKind ? ('crit' as const) : c.schemaValid ? ('accent' as const) : ('warn' as const),
      title: (
        <a className="m-mono" href={`/ops/ai-calls/${c.id}`}>
          {c.promptKey} v{c.promptVersion}
        </a>
      ),
      text: `${c.promptKey} v${c.promptVersion} on ${c.model} (${c.tier}): ${c.tokensIn ?? 0} in / ${c.tokensOut ?? 0} out, ${usd(c.costUsd)}, ${ms(c.latencyMs)}${c.errorKind ? `, error ${c.errorKind}` : c.schemaValid ? '' : ', schema invalid'}`,
      meta: `${c.model} · ${c.tier} · ${c.tokensIn ?? 0}/${c.tokensOut ?? 0} tokens · ${usd(c.costUsd)} · ${ms(c.latencyMs)}${c.errorKind ? ` · ${c.errorKind}` : c.schemaValid ? '' : ' · schema invalid'}`,
    })),
    ...t.audit.map((r) => ({
      at: r.createdAt,
      kind: 'audit' as const,
      tone: r.actorType === 'operator' ? ('warn' as const) : ('muted' as const),
      title: r.summary,
      text: `${r.summary} [${r.action}]`,
      meta: (
        <>
          <span className="m-mono">{r.action}</span> ·{' '}
          {r.actorName ?? (r.actorRoleKey ? CREW[r.actorRoleKey].title : r.actorType)}
          {r.ip ? ` · ${r.ip}` : ''}
        </>
      ),
    })),
    ...t.errors.map((e) => ({
      at: e.createdAt,
      kind: 'error' as const,
      tone: 'crit' as const,
      title: <a href={`/ops/errors/${e.fingerprint}`}>{e.message}</a>,
      text: `${e.message} (${e.service} ${e.kind})${e.stack ? `\n${e.stack}` : ''}`,
      meta: `${e.service} · ${e.kind}`,
      detail: e.stack ? (
        <Details summary="Stack">
          <pre className="m-code">{e.stack}</pre>
        </Details>
      ) : undefined,
    })),
    ...t.approvals.map((a) => ({
      at: a.createdAt,
      kind: 'approval' as const,
      tone: a.executionError ? ('crit' as const) : ('info' as const),
      title: a.title,
      text: `Approval "${a.title}" (${a.kind}) is ${a.status}${a.executionError ? `: ${a.executionError}` : ''}`,
      meta: `${a.kind} · ${a.status}${a.executionError ? ` · ${a.executionError}` : ''}`,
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

  return (
    <>
      <PageHead
        eyebrow="Trace"
        title={<span className="m-mono m-title-mono">{shortTrace(traceId)}</span>}
        sub={
          <span className="m-mono" style={{ overflowWrap: 'anywhere' }}>
            {traceId}
            {t.tenantIds.length ? ` · ${t.tenantIds.map(tenantName).join(', ')}` : ''}
          </span>
        }
        actions={
          <span className="m-cluster" style={{ gap: 8 }}>
            <CopyButton text={markdown} label="Copy as Markdown" />
            {t.aiCalls.length > 0 ? (
              <form action={pinTraceAction}>
                <input type="hidden" name="traceId" value={traceId} />
                <input type="hidden" name="pinned" value={pinned ? 'false' : 'true'} />
                <Button type="submit" variant="ghost">
                  {pinned ? 'Unpin AI inputs' : 'Pin AI inputs'}
                </Button>
              </form>
            ) : null}
          </span>
        }
      />
      {entries.length === 0 ? (
        <Card>
          <EmptyState title="Nothing recorded for this trace">
            Reads that succeed are not logged. The trace may also be older than the retention period.
          </EmptyState>
        </Card>
      ) : null}
      {bars.length > 0 ? (
        <Card as="section" aria-label="Where the time went" style={{ marginBottom: 16 }}>
          <CardHeader title="Where the time went" subtitle={`${ms(span)} from first to last record`} />
          <div className="m-gantt">
            {bars.map((b, i) => {
              const left = ((b.start.getTime() - first) / span) * 100;
              const width = Math.max(0.5, ((b.end.getTime() - b.start.getTime()) / span) * 100);
              return (
                <div className="m-gantt-row" key={`${b.label}-${i}`}>
                  <span
                    className="m-mono"
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {b.label}
                  </span>
                  <span className="m-gantt-track" aria-hidden="true">
                    <span
                      className={`m-gantt-bar${b.tone === 'fail' ? ' m-gantt-bar--fail' : b.tone === 'ai' ? ' m-gantt-bar--ai' : ''}`}
                      style={{ left: `${Math.min(99.5, left)}%`, width: `${Math.min(100 - left, width)}%` }}
                    />
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}
      {entries.length > 0 ? (
        <Card as="section" aria-label="Timeline">
          <CardHeader title="Timeline" subtitle={`${entries.length} records`} />
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {entries.map((e, i) => (
              <li
                key={i}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'auto 1fr',
                  gap: 12,
                  padding: '10px 0',
                  borderTop: i ? '1px solid var(--line)' : undefined,
                }}
              >
                <span className="m-mono m-sub" style={{ margin: 0, fontSize: 12, paddingTop: 2 }}>
                  {opsClock(e.at)}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="m-cluster" style={{ gap: 8 }}>
                    <Chip tone={e.tone}>{KIND_LABEL[e.kind]}</Chip>
                    <span style={{ overflowWrap: 'anywhere' }}>{e.title}</span>
                  </div>
                  {e.meta ? (
                    <div className="m-sub" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                      {e.meta}
                    </div>
                  ) : null}
                  {e.detail}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
      {t.queued.length > 0 ? (
        <Card as="section" aria-label="Queue jobs" style={{ marginTop: 16 }}>
          <CardHeader title="Queue jobs" subtitle="Payloads as the worker received them" />
          {t.queued.map((j) => (
            <div key={j.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
              <div className="m-cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
                <span className="m-mono">
                  {j.name} · {j.state} · attempt {j.retryCount + 1}/{j.retryLimit + 1}
                </span>
                {rerunnable.includes(j) ? (
                  <form action={rerunJobAction}>
                    <input type="hidden" name="jobId" value={j.id} />
                    <Button type="submit" variant="ghost">
                      Re-run in a new trace
                    </Button>
                  </form>
                ) : (
                  <span className="m-sub" style={{ margin: 0 }}>
                    Never re-run: it could send twice
                  </span>
                )}
              </div>
              <Details summary="Payload">
                <pre className="m-code">{pretty(j.data)}</pre>
              </Details>
            </div>
          ))}
        </Card>
      ) : null}
      {t.causedBy || t.children.length > 0 ? (
        <Card as="section" aria-label="Linked traces" style={{ marginTop: 16 }}>
          <CardHeader title="Linked traces" />
          {t.causedBy ? (
            <p style={{ margin: '4px 0' }}>
              Caused by{' '}
              <a className="m-mono" href={`/ops/traces/${t.causedBy}`}>
                {shortTrace(t.causedBy)}
              </a>
            </p>
          ) : null}
          {t.children.map((c) => (
            <p key={c} style={{ margin: '4px 0' }}>
              Led to{' '}
              <a className="m-mono" href={`/ops/traces/${c}`}>
                {shortTrace(c)}
              </a>
            </p>
          ))}
        </Card>
      ) : null}
    </>
  );
}
