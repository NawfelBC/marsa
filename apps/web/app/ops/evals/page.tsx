import { EVAL_THRESHOLDS, findRecordingsDir, goldenRoot, goldenSuites } from '@marsa/ai';
import { evalsRepo } from '@marsa/db';
import { Badge, Button, DataTable, Fact, FactsStrip, Panel, Section, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { OpsHead } from '../_components/ops-head';
import { opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ms, opsShort, usd } from '../_lib/format';
import { failedFields, pct, summaryOf } from './_lib/run';
import { RunSuiteForm } from './forms';

export const metadata: Metadata = { title: 'Evals' };

// Evals (07 §4.10, design/screens/OpsEvals): the latest run of every suite (or one suite's runs) with its
// pass rate against the previous run, the thresholds, cost and latency; a form to queue a run (the same
// path as `pnpm eval`); and the chosen run's fields and failed cases beside the table.

type Run = Awaited<ReturnType<typeof evalsRepo.listEvalRuns>>[number];

const FAILED_SHOWN = 6;

export default async function EvalsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, now } = await opsContext(sp);
  const suite = param(sp, 'suite') ?? null;
  const runs = await evalsRepo.listEvalRuns(op, { ...(suite ? { suite } : {}), limit: 300 });
  const recordings = findRecordingsDir();
  const suites = recordings ? goldenSuites(goldenRoot(recordings)) : [];
  // Runs are newest first: a suite's previous run is the next one of the same suite in the list.
  const previous = (run: Run) =>
    runs.slice(runs.indexOf(run) + 1).find((r) => r.suite === run.suite && r.finishedAt);
  const latest = suite ? runs : runs.filter((r, i) => runs.findIndex((x) => x.suite === r.suite) === i);
  const finished = latest.filter((r) => r.finishedAt);
  const met = finished.filter((r) => summaryOf(r.summary).thresholdsPassed === true).length;
  const lastFull = finished.map((r) => r.startedAt).sort((a, b) => b.getTime() - a.getTime())[0];
  const sum = (pick: (s: ReturnType<typeof summaryOf>) => number | undefined) =>
    finished.reduce((n, r) => n + (pick(summaryOf(r.summary)) ?? 0), 0);

  const shown = latest.find((r) => r.id === param(sp, 'run')) ?? latest[0] ?? null;
  const shownSummary = summaryOf(shown?.summary);
  const failed = shown ? failedFields(await evalsRepo.evalRunResults(op, shown.id)) : [];

  return (
    <>
      <OpsHead
        title="Evals"
        meta={
          suite
            ? `Runs of ${suite}`
            : `Golden sets per prompt${lastFull ? ` · last run ${opsShort(lastFull, now)}` : ''}`
        }
        actions={
          finished.length > 0 && !suite ? (
            <Badge tone={met === finished.length ? 'ok' : 'warn'}>
              {met} of {finished.length} suites meet thresholds
            </Badge>
          ) : suite ? (
            <Button href="/ops/evals" variant="secondary">
              Every suite
            </Button>
          ) : null
        }
      />

      <FactsStrip>
        <Fact label="Suites" value={suite ? 1 : latest.length} />
        <Fact
          label={suite ? 'Runs' : 'Cases in last run'}
          value={suite ? runs.length : sum((s) => s.cases)}
        />
        <Fact label="Cases passed" value={sum((s) => s.passed)} />
        <Fact label="Cost of last run" value={`USD ${sum((s) => s.costUsd).toFixed(2)}`} />
        <Fact
          label="Thresholds"
          value={
            <span className="ops-fact-words">
              Critical {pct(EVAL_THRESHOLDS.critical)} · other {pct(EVAL_THRESHOLDS.other)}
            </span>
          }
        />
      </FactsStrip>

      <div className="ops-cols">
        <div className="ops-col-main">
          <Section
            title={suite ? 'Runs' : 'Latest run per suite'}
            action={<span className="meta">Each suite opens its report · failures link to the AI call</span>}
          >
            <Panel>
              <DataTable
                caption="Eval runs"
                rows={latest}
                rowKey={(r) => r.id}
                selectedKey={shown?.id}
                empty="No eval runs yet."
                columns={[
                  {
                    key: 'suite',
                    header: 'Suite',
                    mono: true,
                    strong: true,
                    render: (r) => <a href={`/ops/evals/${r.id}`}>{r.suite}</a>,
                  },
                  {
                    key: 'v',
                    header: 'Version',
                    mono: true,
                    render: (r) =>
                      Object.values(r.promptVersions)
                        .map((v) => `v${v}`)
                        .join(', ') || '—',
                  },
                  { key: 'provider', header: 'Provider', render: (r) => r.provider },
                  {
                    key: 'cases',
                    header: 'Cases',
                    align: 'right',
                    render: (r) => summaryOf(r.summary).cases ?? '—',
                  },
                  {
                    key: 'rate',
                    header: 'Pass rate',
                    align: 'right',
                    render: (r) => {
                      const now = summaryOf(r.summary).passRate;
                      if (now === undefined) return r.finishedAt ? '—' : 'Running';
                      const before = summaryOf(previous(r)?.summary).passRate;
                      if (before === undefined) return pct(now);
                      const delta = Math.round((now - before) * 1000) / 10;
                      return `${pct(now)} (${delta >= 0 ? '+' : ''}${delta})`;
                    },
                  },
                  {
                    key: 'gate',
                    header: 'Thresholds',
                    render: (r) => {
                      const passed = summaryOf(r.summary).thresholdsPassed;
                      return passed === undefined ? (
                        <StatusDot tone="info">{r.finishedAt ? 'No result' : 'Running'}</StatusDot>
                      ) : passed ? (
                        <StatusDot tone="ok">Met</StatusDot>
                      ) : (
                        <StatusDot tone="crit">Not met</StatusDot>
                      );
                    },
                  },
                  {
                    key: 'cost',
                    header: 'Cost',
                    align: 'right',
                    render: (r) => usd(summaryOf(r.summary).costUsd),
                  },
                  {
                    key: 'latency',
                    header: 'p50 / p95',
                    align: 'right',
                    render: (r) => {
                      const s = summaryOf(r.summary);
                      return s.latencyP50Ms
                        ? `${ms(Math.round(s.latencyP50Ms))} / ${ms(s.latencyP95Ms ? Math.round(s.latencyP95Ms) : null)}`
                        : '—';
                    },
                  },
                  {
                    key: 'open',
                    header: <span className="sr-only">Details</span>,
                    align: 'right',
                    render: (r) =>
                      r.id === shown?.id ? null : (
                        <a href={withParams('/ops/evals', sp, { run: r.id })} className="lnk">
                          Show
                        </a>
                      ),
                  },
                ]}
              />
            </Panel>
          </Section>
        </div>

        <div className="ops-col-side">
          <section className="panel pad ops-side-form" aria-label="Run a suite">
            <h2 className="h2">Run a suite</h2>
            <RunSuiteForm suites={suites} suite={suite} />
          </section>

          {shown ? (
            <Section
              title={
                <>
                  <span className="mono">{shown.suite}</span>{' '}
                  {Object.values(shown.promptVersions)
                    .map((v) => `v${v}`)
                    .join(', ')}
                </>
              }
              action={<span className="meta">{opsShort(shown.startedAt, now)}</span>}
            >
              <dl className="kv left">
                <dt>Run</dt>
                <dd className="mono">{shown.id.slice(0, 8)}</dd>
                <dt>Cases</dt>
                <dd className="num">
                  {shownSummary.cases ?? '—'} · {shownSummary.passed ?? 0} passed
                  {shownSummary.passRate !== undefined ? ` (${pct(shownSummary.passRate)})` : ''}
                </dd>
                <dt>Cost</dt>
                <dd className="num">{usd(shownSummary.costUsd)}</dd>
              </dl>
              {shownSummary.fields?.length ? (
                <Panel>
                  <DataTable
                    caption="Accuracy per field"
                    rows={shownSummary.fields}
                    rowKey={(f) => f.field}
                    columns={[
                      { key: 'f', header: 'Field', mono: true, render: (f) => f.field },
                      { key: 'a', header: 'Accuracy', align: 'right', render: (f) => pct(f.accuracy) },
                      { key: 't', header: 'Needs', align: 'right', render: (f) => pct(f.threshold) },
                    ]}
                  />
                </Panel>
              ) : null}
              {failed.length > 0 ? (
                <div className="ops-failed" aria-label="Failed cases" role="group">
                  <span className="meta">Failed cases</span>
                  {failed.slice(0, FAILED_SHOWN).map((f) => (
                    <div key={f.key} className="ops-failed-case">
                      <div className="ops-failed-head">
                        <span className="mono">{f.caseId}</span>
                        {f.aiCallId ? (
                          <a href={`/ops/ai-calls/${f.aiCallId}`} className="lnk">
                            AI call
                          </a>
                        ) : null}
                      </div>
                      <div className="diff">
                        <span className="k mono">{f.field}</span>
                        <span>
                          expected <span className="exp">{f.expected}</span> · got{' '}
                          <span className="del">{f.actual}</span>
                        </span>
                      </div>
                    </div>
                  ))}
                  {failed.length > FAILED_SHOWN ? (
                    <span className="meta">and {failed.length - FAILED_SHOWN} more in the report</span>
                  ) : null}
                </div>
              ) : null}
              <div>
                <Button href={`/ops/evals/${shown.id}`} variant="secondary" size="sm">
                  Open full report
                </Button>
              </div>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  );
}
