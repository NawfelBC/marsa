import { evalsRepo } from '@marsa/db';
import { Card, CardHeader, Chip, DataTable, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { opsContext } from '../../_lib/context';
import { opsTime, usd } from '../../_lib/format';

export const metadata: Metadata = { title: 'Eval run' };

// One eval run (07 §4.10): accuracy per field against its threshold and against the suite's previous run,
// and every failed case with expected against actual, each linking to its AI call.

type FieldSummary = {
  field: string;
  critical: boolean;
  accuracy: number;
  threshold: number;
  passed: boolean;
};
type Summary = {
  passRate?: number;
  cases?: number;
  passed?: number;
  costUsd?: number;
  latencyP50Ms?: number | null;
  thresholdsPassed?: boolean;
  failures?: string[];
  fields?: FieldSummary[];
};
type FieldResult = { passed?: boolean; expected?: unknown; actual?: unknown; critical?: boolean };

const show = (v: unknown) => (v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v));
const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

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
  const summary = (run.summary ?? {}) as Summary;
  const before = new Map(
    ((previous?.summary ?? {}) as Summary).fields?.map((f) => [f.field, f.accuracy]) ?? [],
  );
  const failed = results
    .filter((r) => !r.passed)
    .flatMap((r) =>
      Object.entries(r.fieldResults as Record<string, FieldResult>)
        .filter(([, f]) => f.passed === false)
        .map(([field, f]) => ({
          key: `${r.caseId}-${field}`,
          caseId: r.caseId,
          field,
          f,
          aiCallId: r.aiCallId,
        })),
    );
  return (
    <>
      <nav className="m-crumbs" aria-label="Breadcrumb">
        <a href="/ops/evals">Evals</a>
        <span aria-hidden="true">/</span>
        <span className="m-mono">{run.suite}</span>
      </nav>
      <PageHead
        eyebrow={`${run.provider} · ${opsTime(run.startedAt)}`}
        title={run.suite}
        sub={`${summary.passed ?? 0} of ${summary.cases ?? results.length} cases passed · ${usd(summary.costUsd)}${
          summary.latencyP50Ms ? ` · p50 ${Math.round(summary.latencyP50Ms)} ms` : ''
        }${previous ? ` · previous run ${opsTime(previous.startedAt)}` : ''}`}
        actions={
          summary.thresholdsPassed === undefined ? (
            <Chip tone="info">Running</Chip>
          ) : (
            <Chip tone={summary.thresholdsPassed ? 'ok' : 'crit'} dot>
              {summary.thresholdsPassed ? 'Thresholds met' : 'Thresholds not met'}
            </Chip>
          )
        }
      />
      <Card as="section" aria-label="Accuracy per field" style={{ marginBottom: 16 }}>
        <CardHeader
          title="Accuracy per field"
          subtitle="Critical fields need 98%, others 95% (10-testing §4)"
        />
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
            { key: 'p', header: 'Result', render: (f) => (f.passed ? 'met' : 'below') },
          ]}
        />
      </Card>
      <Card as="section" aria-label="Failed cases">
        <CardHeader title="Failed cases" subtitle="Expected against what the model returned" />
        <DataTable
          caption="Failed cases"
          rows={failed}
          rowKey={(r) => r.key}
          empty="Every case passed."
          columns={[
            { key: 'c', header: 'Case', mono: true, render: (r) => r.caseId },
            { key: 'f', header: 'Field', mono: true, render: (r) => r.field },
            { key: 'e', header: 'Expected', render: (r) => show(r.f.expected) },
            { key: 'a', header: 'Actual', render: (r) => show(r.f.actual) },
            {
              key: 'call',
              header: 'AI call',
              render: (r) => (r.aiCallId ? <a href={`/ops/ai-calls/${r.aiCallId}`}>Open</a> : '—'),
            },
          ]}
        />
      </Card>
    </>
  );
}
