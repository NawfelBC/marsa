import { CREW } from '@marsa/core/crew';
import { opsConsoleRepo } from '@marsa/db';
import { Card, CardHeader, DataTable, PageHead } from '@marsa/ui';
import type { Metadata } from 'next';
import { dateParam, opsContext, type SearchParams } from '../_lib/context';
import { percent } from '../_lib/format';

export const metadata: Metadata = { title: 'Quality' };

// Quality (07 §4.6): whether the crew is good. Approval outcomes come first; the other signals (needs
// review, extraction corrections, check outcomes, linking, evals, memory, latency to first draft) are
// added as the crew members that produce them arrive.

const LATER = [
  [
    'Needs review rate',
    'Messages and documents set to needs review, by classification and document type (M5–M6)',
  ],
  ['Extraction corrections', 'Fields humans changed on verified documents (M6)'],
  ['Check outcomes', 'Checks resolved as false positives against real ones (M6–M7)'],
  ['Linking accuracy', 'Messages re-linked by hand against linked automatically (M5)'],
  ['Eval history', 'Pass rate per suite and prompt version over time (pnpm eval)'],
  ['Memory', 'Items created per week, rules confirmed against ignored, most used (M4)'],
  ['Latency to first draft', 'Median time from message received to approval created (M5)'],
] as const;

export default async function QualityPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, now } = await opsContext(sp);
  const from = dateParam(sp, 'from') ?? new Date(now.getTime() - 30 * 86_400_000);
  const to = dateParam(sp, 'to') ? new Date(dateParam(sp, 'to')!.getTime() + 86_400_000) : now;
  const rows = await opsConsoleRepo.approvalQuality(op, { from, to, tenantId });
  return (
    <>
      <PageHead
        eyebrow="Marsa operator"
        title="Quality"
        sub="Last 30 days unless a range is given (?from=&to=)"
      />
      <Card as="section" aria-label="Approval outcomes" style={{ marginBottom: 16 }}>
        <CardHeader
          title="Approval outcomes"
          subtitle="Approved without edits, edited and rejected, per crew member and kind"
        />
        <DataTable
          caption="Approval outcomes"
          rows={rows}
          rowKey={(r) => `${r.tenantId}-${r.crewRoleKey}-${r.kind}`}
          empty="No decided approvals in this range."
          columns={[
            { key: 'tenant', header: 'Tenant', render: (r) => r.tenantName ?? '—' },
            { key: 'crew', header: 'Crew member', render: (r) => CREW[r.crewRoleKey].title },
            { key: 'kind', header: 'Kind', mono: true, render: (r) => r.kind },
            { key: 'decided', header: 'Decided', align: 'right', render: (r) => r.decided },
            {
              key: 'unedited',
              header: 'Without edits',
              align: 'right',
              render: (r) => percent(r.unedited, r.decided),
            },
            { key: 'edited', header: 'Edited', align: 'right', render: (r) => percent(r.edited, r.decided) },
            {
              key: 'rejected',
              header: 'Rejected',
              align: 'right',
              render: (r) => percent(r.rejected, r.decided),
            },
          ]}
        />
      </Card>
      <Card as="section" aria-label="Signals to come">
        <CardHeader title="Signals to come" subtitle="Filled as the crew members that produce them arrive" />
        <DataTable
          caption="Signals to come"
          rows={[...LATER]}
          rowKey={(r) => r[0]}
          columns={[
            { key: 'signal', header: 'Signal', render: (r) => r[0] },
            { key: 'what', header: 'What it will show', render: (r) => r[1] },
          ]}
        />
      </Card>
    </>
  );
}
