import { EVAL_THRESHOLDS } from '@marsa/ai';
import { evalsRepo } from '@marsa/db';
import { Breadcrumbs, DataTable, Fact, FactsStrip, Panel, Section, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { OpsHead } from '../../_components/ops-head';
import { opsContext } from '../../_lib/context';
import { ms, opsTime, usd } from '../../_lib/format';
import { failedFields, pct, summaryOf } from '../_lib/run';

export const metadata: Metadata = { title: 'Eval run' };

// One eval run (07 §4.10): accuracy per field against its threshold and against the suite's previous run,
// and every failed case with expected against actual, each linking to its AI call.

export default async function EvalRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { op } = await opsContext();
  const run = await evalsRepo.getEvalRun(op, id);
  if (!run) notFound();
  const [results, previous] = await Promise.all([
    evalsRepo.evalRunResults(op, id),
    evalsRepo.previousEvalRun(op, run),
  ]);
  const summary = summaryOf(run.summary);
  const before = new Map(summaryOf(previous?.summary).fields?.map((f) => [f.field, f.accuracy]) ?? []);
  const failed = failedFields(results);
  return (
    <>
      <OpsHead
        stacked
        above={
          <Breadcrumbs
            items={[
              { label: 'Evals', href: '/ops/evals' },
              { label: run.suite, href: `/ops/evals?suite=${encodeURIComponent(run.suite)}` },
              { label: opsTime(run.startedAt) },
            ]}
          />
        }
        title={<span className="ops-title-mono">{run.suite}</span>}
        meta={
          <>
            {summary.thresholdsPassed === undefined ? (
              <StatusDot tone="info">Running</StatusDot>
            ) : summary.thresholdsPassed ? (
              <StatusDot tone="ok">Thresholds met</StatusDot>
            ) : (
              <StatusDot tone="crit">Thresholds not met</StatusDot>
            )}{' '}
            · {run.provider} · {opsTime(run.startedAt)}
            {previous ? ` · previous run ${opsTime(previous.startedAt)}` : ''}
          </>
        }
      />
      <FactsStrip>
        <Fact label="Cases" value={summary.cases ?? results.length} />
        <Fact label="Passed" value={summary.passed ?? 0} />
        <Fact label="Pass rate" value={summary.passRate === undefined ? '—' : pct(summary.passRate)} />
        <Fact label="Cost" value={usd(summary.costUsd)} />
        <Fact
          label="p50 / p95"
          value={
            summary.latencyP50Ms
              ? `${ms(Math.round(summary.latencyP50Ms))} / ${ms(summary.latencyP95Ms ? Math.round(summary.latencyP95Ms) : null)}`
              : '—'
          }
        />
      </FactsStrip>
      <Section
        title="Accuracy per field"
        action={
          <span className="meta">
            Critical fields need {pct(EVAL_THRESHOLDS.critical)}, others {pct(EVAL_THRESHOLDS.other)}{' '}
            (10-testing §4)
          </span>
        }
      >
        <Panel>
          <DataTable
            caption="Accuracy per field"
            rows={summary.fields ?? []}
            rowKey={(f) => f.field}
            empty="No field scores (the run has not finished)."
            columns={[
              {
                key: 'f',
                header: 'Field',
                mono: true,
                strong: true,
                render: (f) => `${f.field}${f.critical ? ' (critical)' : ''}`,
              },
              { key: 'a', header: 'Accuracy', align: 'right', render: (f) => pct(f.accuracy) },
              { key: 't', header: 'Threshold', align: 'right', render: (f) => pct(f.threshold) },
              {
                key: 'd',
                header: 'vs previous',
                align: 'right',
                render: (f) => {
                  const b = before.get(f.field);
                  if (b === undefined) return '—';
                  const d = Math.round((f.accuracy - b) * 1000) / 10;
                  return d === 0 ? 'same' : `${d > 0 ? '+' : ''}${d} pts`;
                },
              },
              {
                key: 'p',
                header: 'Result',
                render: (f) =>
                  f.passed ? <StatusDot tone="ok">Met</StatusDot> : <StatusDot tone="crit">Below</StatusDot>,
              },
            ]}
          />
        </Panel>
      </Section>
      <Section
        title="Failed cases"
        action={<span className="meta">Expected against what the model returned</span>}
      >
        <Panel>
          <DataTable
            caption="Failed cases"
            rows={failed}
            rowKey={(r) => r.key}
            empty="Every case passed."
            columns={[
              { key: 'c', header: 'Case', mono: true, strong: true, render: (r) => r.caseId },
              { key: 'f', header: 'Field', mono: true, render: (r) => r.field },
              { key: 'e', header: 'Expected', wrap: true, mono: true, render: (r) => r.expected },
              {
                key: 'a',
                header: 'Actual',
                wrap: true,
                mono: true,
                render: (r) => <span className="c-crit">{r.actual}</span>,
              },
              {
                key: 'call',
                header: 'AI call',
                render: (r) =>
                  r.aiCallId ? (
                    <a href={`/ops/ai-calls/${r.aiCallId}`} className="lnk">
                      Open
                    </a>
                  ) : (
                    '—'
                  ),
              },
            ]}
          />
        </Panel>
      </Section>
    </>
  );
}
