import { findRecordingsDir, goldenRoot, goldenSuites } from '@marsa/ai';
import { evalsRepo } from '@marsa/db';
import { Card, CardHeader, DataTable, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { opsContext, param, type SearchParams } from '../_lib/context';
import { opsTime, usd } from '../_lib/format';
import { RunSuiteForm } from './forms';

export const metadata: Metadata = { title: 'Evals' };

// Evals (07 §4.10): every eval run with its suite, provider, prompt version, pass rate, cost and length,
// and the change against the suite's previous run. "Run suite" queues the same run as `pnpm eval`.

type Summary = { passRate?: number; costUsd?: number; cases?: number; thresholdsPassed?: boolean };

const rate = (s: Summary | null) => (typeof s?.passRate === 'number' ? s.passRate : null);

export default async function EvalsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op } = await opsContext(sp);
  const suite = param(sp, 'suite') ?? undefined;
  const runs = await evalsRepo.listEvalRuns(op, { ...(suite ? { suite } : {}), limit: 100 });
  const recordings = findRecordingsDir();
  const suites = recordings ? goldenSuites(goldenRoot(recordings)) : [];
  // Runs are newest first: the previous run of a suite is the next one of the same suite in the list.
  const previous = (i: number) => runs.slice(i + 1).find((r) => r.suite === runs[i]!.suite && r.finishedAt);
  return (
    <>
      <PageHead
        eyebrow="Marsa operator"
        title="Evals"
        sub={suite ? `Runs of ${suite}` : 'Every golden-set run, newest first'}
      />
      <Card as="section" aria-label="Run a suite" style={{ marginBottom: 16 }}>
        <CardHeader
          title="Run a suite"
          subtitle="The same run as pnpm eval; it is recorded here when it finishes"
        />
        <RunSuiteForm suites={suites} />
      </Card>
      <Card as="section" aria-label="Eval runs">
        <DataTable
          caption="Eval runs"
          rows={runs.map((r, i) => ({ ...r, i }))}
          rowKey={(r) => r.id}
          empty="No eval runs yet."
          columns={[
            {
              key: 'suite',
              header: 'Suite',
              mono: true,
              render: (r) => <a href={`/ops/evals/${r.id}`}>{r.suite}</a>,
            },
            {
              key: 'v',
              header: 'Prompt',
              mono: true,
              render: (r) =>
                Object.entries(r.promptVersions)
                  .map(([, v]) => `v${v}`)
                  .join(', ') || '—',
            },
            { key: 'p', header: 'Provider', render: (r) => r.provider },
            {
              key: 'models',
              header: 'Models',
              mono: true,
              render: (r) =>
                Object.entries(r.modelMap)
                  .map(([t, m]) => `${t}=${m}`)
                  .join(' ') || 'default',
            },
            {
              key: 'rate',
              header: 'Pass rate',
              align: 'right',
              render: (r) => {
                const now = rate(r.summary as Summary | null);
                if (now === null) return r.finishedAt ? '—' : 'running';
                const before = rate((previous(r.i)?.summary ?? null) as Summary | null);
                const delta =
                  before === null ? '' : ` (${now >= before ? '+' : ''}${Math.round((now - before) * 100)})`;
                return `${Math.round(now * 100)}%${delta}`;
              },
            },
            {
              key: 'gate',
              header: 'Thresholds',
              render: (r) =>
                (r.summary as Summary | null)?.thresholdsPassed === undefined
                  ? '—'
                  : (r.summary as Summary).thresholdsPassed
                    ? 'met'
                    : 'not met',
            },
            {
              key: 'cost',
              header: 'Cost',
              align: 'right',
              render: (r) => usd((r.summary as Summary | null)?.costUsd),
            },
            {
              key: 'dur',
              header: 'Took',
              align: 'right',
              render: (r) =>
                r.finishedAt
                  ? `${Math.max(1, Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 1000))} s`
                  : '—',
            },
            { key: 'at', header: 'Started', render: (r) => opsTime(r.startedAt) },
          ]}
        />
      </Card>
    </>
  );
}
