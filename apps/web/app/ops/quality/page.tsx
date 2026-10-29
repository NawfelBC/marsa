import { CREW } from '@marsa/core/crew';
import { opsConsoleRepo } from '@marsa/db';
import { DataTable, Fact, FactsStrip, Panel, Section, Segmented } from '@marsa/ui';
import type { Metadata } from 'next';
import { addDays, localDateString } from '@marsa/core/time';
import { OpsHead } from '../_components/ops-head';
import { dateParam, opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { OPS_TIME_ZONE, opsShort, percent } from '../_lib/format';

// Stored keys read as words ("quote_request" → "Quote request").
const words = (key: string) => {
  const text = key.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export const metadata: Metadata = { title: 'Quality' };

// Quality (07 §4.6, design/screens/OpsQuality): whether the crew is good. Approval outcomes first, then how often work needs a
// person, what people corrected, how checks and links turned out, eval history, memory and how fast
// drafts come. Each table links to where the underlying rows are.

const ROLE = (key: string) => (key in CREW ? CREW[key as keyof typeof CREW].title : key);
const minutes = (seconds: number | null) =>
  seconds === null ? '—' : seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;

export default async function QualityPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, tenants, now } = await opsContext(sp);
  const today = localDateString(now, OPS_TIME_ZONE);
  const periods = [
    { key: '7', label: '7 days', from: addDays(today, -6) },
    { key: '30', label: '30 days', from: addDays(today, -29) },
    { key: 'month', label: 'This month', from: `${today.slice(0, 8)}01` },
  ];
  const custom = Boolean(param(sp, 'from') || param(sp, 'to'));
  const period = periods.find((p) => p.key === param(sp, 'period')) ?? periods[1]!;
  const from = custom
    ? (dateParam(sp, 'from') ?? new Date(now.getTime() - 30 * 86_400_000))
    : dateParam({ from: period.from }, 'from')!;
  const to = dateParam(sp, 'to') ? new Date(dateParam(sp, 'to')!.getTime() + 86_400_000) : now;
  const [rows, signals] = await Promise.all([
    opsConsoleRepo.approvalQuality(op, { from, to, tenantId }),
    opsConsoleRepo.qualitySignals(op, { from, to, tenantId }),
  ]);
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + pick(r), 0);
  const decided = total((r) => r.decided);
  const review = [...signals.needsReview, ...signals.documentsReview];
  const processed = review.reduce((n, r) => n + r.processed, 0);
  const needing = review.reduce((n, r) => n + r.needs_review, 0);
  const firstDraft =
    signals.latency.find((l) => l.crew_role_key === 'pricing_officer') ?? signals.latency[0] ?? null;
  const linked = signals.linking.reduce((sum, l) => sum + l.linked, 0);

  return (
    <>
      <OpsHead
        title="Quality"
        meta={`Is the crew good? ${tenantId ? (tenants.find((t) => t.id === tenantId)?.name ?? '') : 'All tenants'} · weekly review on Thursdays`}
        actions={
          custom ? (
            <a href={withParams('/ops/quality', sp, { from: undefined, to: undefined })} className="lnk">
              Back to the last 30 days
            </a>
          ) : (
            <Segmented
              label="Period"
              value={period.key}
              options={periods.map((p) => ({
                value: p.key,
                label: p.label,
                href: withParams('/ops/quality', sp, { period: p.key }),
              }))}
            />
          )
        }
      />

      <FactsStrip>
        <Fact
          label="Approved without edits"
          value={percent(
            total((r) => r.unedited),
            decided,
          )}
          note={`${decided} decided, all crew`}
        />
        <Fact
          label="Edit rate"
          value={percent(
            total((r) => r.edited),
            decided,
          )}
        />
        <Fact
          label="Rejection rate"
          value={percent(
            total((r) => r.rejected),
            decided,
          )}
        />
        <Fact label="Needs review rate" value={percent(needing, processed)} note="messages and documents" />
        <Fact
          label={firstDraft ? `${ROLE(firstDraft.crew_role_key)} · time to draft` : 'Time to first draft'}
          value={minutes(firstDraft?.median_seconds ?? null)}
          note="median"
        />
      </FactsStrip>

      <div className="ops-cols">
        <div className="ops-col-main">
          <Section
            title="Approval outcomes"
            action={
              <span className="meta">
                Approved without edits, edited and rejected, per crew member and kind
              </span>
            }
          >
            <Panel>
              <DataTable
                caption="Approval outcomes"
                rows={rows}
                rowKey={(r) => `${r.tenantId}-${r.crewRoleKey}-${r.kind}`}
                empty="No decided approvals in this range."
                columns={[
                  {
                    key: 'crew',
                    header: 'Crew member',
                    render: (r) => (
                      <span className="ops-two-line">
                        <span>{CREW[r.crewRoleKey].title}</span>
                        <span className="mono c-muted">{r.kind}</span>
                      </span>
                    ),
                  },
                  ...(tenantId
                    ? []
                    : [
                        {
                          key: 'tenant',
                          header: 'Tenant',
                          render: (r: (typeof rows)[number]) => r.tenantName ?? '—',
                        },
                      ]),
                  { key: 'decided', header: 'Decided', align: 'right', render: (r) => r.decided },
                  {
                    key: 'unedited',
                    header: 'Approved without edits',
                    render: (r) => (
                      <span className="ops-bar-cell">
                        {percent(r.unedited, r.decided)}
                        <span className="bar-track" aria-hidden="true">
                          <span
                            style={{
                              width: `${r.decided ? Math.round((r.unedited / r.decided) * 100) : 0}%`,
                            }}
                          />
                        </span>
                      </span>
                    ),
                  },
                  {
                    key: 'edited',
                    header: 'Edited',
                    align: 'right',
                    render: (r) => percent(r.edited, r.decided),
                  },
                  {
                    key: 'rejected',
                    header: 'Rejected',
                    align: 'right',
                    render: (r) => percent(r.rejected, r.decided),
                  },
                ]}
              />
            </Panel>
            <span className="meta">
              Reject reasons come from the reject dialog: wrong data, wrong price, wrong recipient, not
              needed, tone, other.
            </span>
          </Section>

          <div className="ops-pair">
            <Section title="Extraction corrections">
              <Panel>
                <DataTable
                  caption="Extraction corrections"
                  rows={signals.corrections}
                  rowKey={(r) => `${r.doc_type}-${r.field}`}
                  empty="Nobody corrected a value."
                  columns={[
                    { key: 't', header: 'Document', render: (r) => (r.doc_type ? words(r.doc_type) : '—') },
                    { key: 'f', header: 'Field', mono: true, render: (r) => r.field ?? '—' },
                    { key: 'n', header: 'Fixed by staff', align: 'right', render: (r) => r.corrections },
                  ]}
                />
              </Panel>
            </Section>
            <Section title="Check outcomes">
              <Panel>
                <DataTable
                  caption="Check outcomes"
                  rows={signals.checkOutcomes}
                  rowKey={(r) => r.kind}
                  empty="No checks resolved."
                  columns={[
                    { key: 'k', header: 'Check', mono: true, render: (r) => r.kind },
                    {
                      key: 'r',
                      header: 'Real',
                      align: 'right',
                      render: (r) => r.resolved - r.false_positive,
                    },
                    { key: 'f', header: 'False alarm', align: 'right', render: (r) => r.false_positive },
                  ]}
                />
              </Panel>
            </Section>
          </div>

          <Section
            title="Eval history"
            action={
              <a href="/ops/evals" className="lnk">
                All suites
              </a>
            }
          >
            <Panel>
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
                    strong: true,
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
                  { key: 'd', header: 'Run', render: (r) => opsShort(r.started_at, now) },
                ]}
              />
            </Panel>
          </Section>
        </div>

        <div className="ops-col-side">
          <Section title="Needs review" action={<span className="meta">Of those processed</span>}>
            <Panel>
              <DataTable
                caption="Messages needing review by classification"
                rows={signals.needsReview}
                rowKey={(r) => `m-${r.classification ?? 'none'}`}
                empty="No messages processed."
                columns={[
                  {
                    key: 'c',
                    header: 'Message',
                    render: (r) => (r.classification ? words(r.classification) : 'Not classified yet'),
                  },
                  { key: 'p', header: 'Processed', align: 'right', render: (r) => r.processed },
                  {
                    key: 'n',
                    header: 'Review',
                    align: 'right',
                    render: (r) => percent(r.needs_review, r.processed),
                  },
                ]}
              />
            </Panel>
            <Panel>
              <DataTable
                caption="Documents needing review by type"
                rows={signals.documentsReview}
                rowKey={(r) => `d-${r.doc_type}`}
                empty="No documents read."
                columns={[
                  { key: 't', header: 'Document', render: (r) => words(r.doc_type) },
                  { key: 'p', header: 'Read', align: 'right', render: (r) => r.processed },
                  {
                    key: 'n',
                    header: 'Review',
                    align: 'right',
                    render: (r) => percent(r.needs_review, r.processed),
                  },
                ]}
              />
            </Panel>
          </Section>

          <Section
            title="Memory"
            action={<span className="meta">Rules only change wording, never prices</span>}
          >
            <Panel>
              <DataTable
                caption="Memory"
                rows={signals.memory}
                rowKey={(r) => r.crew_role_key}
                empty="Nothing learned in this range."
                columns={[
                  { key: 'c', header: 'Crew member', render: (r) => ROLE(r.crew_role_key) },
                  { key: 'n', header: 'New', align: 'right', render: (r) => r.created },
                  { key: 'y', header: 'Confirmed', align: 'right', render: (r) => r.rules_confirmed },
                  { key: 'x', header: 'Ignored', align: 'right', render: (r) => r.rules_dismissed },
                ]}
              />
            </Panel>
          </Section>

          <Section title="Linking" action={<span className="meta">Manual: a person re-linked it</span>}>
            <Panel>
              <DataTable
                caption="Linking accuracy"
                rows={signals.linking}
                rowKey={(r) => r.link_method}
                empty="No emails linked in this range."
                columns={[
                  { key: 'm', header: 'Linked by', mono: true, render: (r) => r.link_method },
                  { key: 'n', header: 'Emails', align: 'right', render: (r) => r.linked },
                  { key: 's', header: 'Share', align: 'right', render: (r) => percent(r.linked, linked) },
                ]}
              />
            </Panel>
          </Section>

          <Section
            title="Latency to first draft"
            action={<span className="meta">Median, message to draft</span>}
          >
            <Panel>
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
            </Panel>
          </Section>
        </div>
      </div>
    </>
  );
}
