import { CREW } from '@marsa/core/crew';
import { opsConsoleRepo } from '@marsa/db';
import { Card, CardHeader, DataTable, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { dateParam, opsContext, type SearchParams } from '../_lib/context';
import { opsTime, percent } from '../_lib/format';

// Stored keys read as words ("quote_request" → "Quote request").
const words = (key: string) => {
  const text = key.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export const metadata: Metadata = { title: 'Quality' };

// Quality (07 §4.6): whether the crew is good. Approval outcomes first, then how often work needs a
// person, what people corrected, how checks and links turned out, eval history, memory and how fast
// drafts come. Each table links to where the underlying rows are.

const ROLE = (key: string) => (key in CREW ? CREW[key as keyof typeof CREW].title : key);
const minutes = (seconds: number | null) =>
  seconds === null ? '—' : seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;

function Signal({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <Card as="section" aria-label={title} style={{ marginBottom: 16 }}>
      <CardHeader title={title} subtitle={subtitle} />
      {children}
    </Card>
  );
}

export default async function QualityPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, now } = await opsContext(sp);
  const from = dateParam(sp, 'from') ?? new Date(now.getTime() - 30 * 86_400_000);
  const to = dateParam(sp, 'to') ? new Date(dateParam(sp, 'to')!.getTime() + 86_400_000) : now;
  const [rows, signals] = await Promise.all([
    opsConsoleRepo.approvalQuality(op, { from, to, tenantId }),
    opsConsoleRepo.qualitySignals(op, { from, to, tenantId }),
  ]);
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
      <Signal
        title="Needs review"
        subtitle="Messages and documents a person had to look at, of those processed"
      >
        <DataTable
          caption="Messages needing review by classification"
          rows={signals.needsReview}
          rowKey={(r) => `m-${r.classification ?? 'none'}`}
          empty="No messages processed in this range."
          columns={[
            {
              key: 'c',
              header: 'Message classification',
              render: (r) => (r.classification ? words(r.classification) : 'Not classified yet'),
            },
            { key: 'p', header: 'Processed', align: 'right', render: (r) => r.processed },
            {
              key: 'n',
              header: 'Needs review',
              align: 'right',
              render: (r) => percent(r.needs_review, r.processed),
            },
          ]}
        />
        <DataTable
          caption="Documents needing review by type"
          rows={signals.documentsReview}
          rowKey={(r) => `d-${r.doc_type}`}
          empty="No documents read in this range."
          columns={[
            { key: 't', header: 'Document type', render: (r) => words(r.doc_type) },
            { key: 'p', header: 'Read', align: 'right', render: (r) => r.processed },
            {
              key: 'n',
              header: 'Needs review',
              align: 'right',
              render: (r) => percent(r.needs_review, r.processed),
            },
          ]}
        />
      </Signal>
      <Signal title="Extraction corrections" subtitle="Values people changed on documents, by type and field">
        <DataTable
          caption="Extraction corrections"
          rows={signals.corrections}
          rowKey={(r) => `${r.doc_type}-${r.field}`}
          empty="Nobody corrected a value in this range."
          columns={[
            { key: 't', header: 'Document type', render: (r) => (r.doc_type ? words(r.doc_type) : '—') },
            { key: 'f', header: 'Field', mono: true, render: (r) => r.field ?? '—' },
            { key: 'n', header: 'Corrections', align: 'right', render: (r) => r.corrections },
          ]}
        />
      </Signal>
      <Signal title="Check outcomes" subtitle="Resolved checks that were false alarms, by kind">
        <DataTable
          caption="Check outcomes"
          rows={signals.checkOutcomes}
          rowKey={(r) => r.kind}
          empty="No checks resolved in this range."
          columns={[
            { key: 'k', header: 'Check', mono: true, render: (r) => r.kind },
            { key: 'r', header: 'Resolved', align: 'right', render: (r) => r.resolved },
            {
              key: 'f',
              header: 'False alarms',
              align: 'right',
              render: (r) => percent(r.false_positive, r.resolved),
            },
          ]}
        />
      </Signal>
      <Signal
        title="Linking"
        subtitle="How emails reached their shipment; manual means a person re-linked it"
      >
        <DataTable
          caption="Linking accuracy"
          rows={signals.linking}
          rowKey={(r) => r.link_method}
          empty="No emails linked in this range."
          columns={[
            { key: 'm', header: 'Linked by', mono: true, render: (r) => r.link_method },
            { key: 'n', header: 'Emails', align: 'right', render: (r) => r.linked },
            {
              key: 's',
              header: 'Share',
              align: 'right',
              render: (r) =>
                percent(
                  r.linked,
                  signals.linking.reduce((sum, l) => sum + l.linked, 0),
                ),
            },
          ]}
        />
      </Signal>
      <Signal
        title="Eval history"
        subtitle="Pass rate per suite and prompt version, newest first (Evals has the cases)"
      >
        <DataTable
          caption="Eval history"
          rows={signals.evalHistory}
          rowKey={(r) => `${r.suite}-${r.started_at.toISOString()}`}
          empty="No eval runs in this range. Start one from Evals."
          columns={[
            {
              key: 's',
              header: 'Suite',
              mono: true,
              render: (r) => <a href={`/ops/evals?suite=${encodeURIComponent(r.suite)}`}>{r.suite}</a>,
            },
            {
              key: 'v',
              header: 'Version',
              mono: true,
              render: (r) =>
                Object.values(r.versions ?? {})
                  .map((v) => `v${v}`)
                  .join(', ') || '—',
            },
            { key: 'p', header: 'Provider', render: (r) => r.provider },
            {
              key: 'r',
              header: 'Pass rate',
              align: 'right',
              render: (r) => (r.pass_rate === null ? '—' : `${Math.round(r.pass_rate * 100)}%`),
            },
            { key: 'd', header: 'Run', render: (r) => opsTime(r.started_at) },
          ]}
        />
      </Signal>
      <Signal
        title="Memory"
        subtitle="What the crew learned, per crew member: created, rules confirmed and ignored, most used"
      >
        <DataTable
          caption="Memory"
          rows={signals.memory}
          rowKey={(r) => r.crew_role_key}
          empty="Nothing learned in this range."
          columns={[
            { key: 'c', header: 'Crew member', render: (r) => ROLE(r.crew_role_key) },
            { key: 'n', header: 'Created', align: 'right', render: (r) => r.created },
            { key: 'y', header: 'Rules confirmed', align: 'right', render: (r) => r.rules_confirmed },
            { key: 'x', header: 'Rules ignored', align: 'right', render: (r) => r.rules_dismissed },
            { key: 'u', header: 'Most used', render: (r) => r.top_used ?? '—' },
          ]}
        />
      </Signal>
      <Signal
        title="Latency to first draft"
        subtitle="Median time from the message arriving to the draft waiting for approval"
      >
        <DataTable
          caption="Latency to first draft"
          rows={signals.latency}
          rowKey={(r) => r.crew_role_key}
          empty="No drafts from messages in this range."
          columns={[
            { key: 'c', header: 'Crew member', render: (r) => ROLE(r.crew_role_key) },
            { key: 'n', header: 'Drafts', align: 'right', render: (r) => r.drafts },
            { key: 'm', header: 'Median', align: 'right', render: (r) => minutes(r.median_seconds) },
          ]}
        />
      </Signal>
    </>
  );
}
