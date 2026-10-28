import { ERROR_GROUP_STATUSES, type ErrorGroupStatus } from '@marsa/core/enums';
import { opsConsoleRepo } from '@marsa/db';
import { Card, Chip, DataTable, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ERROR_STATUS_TONE as STATUS_TONE, opsAgo, opsTime, shortTrace } from '../_lib/format';

export const metadata: Metadata = { title: 'Errors' };

// Errors (07 §4.5): error_events grouped by fingerprint, with counts, places and triage status.

export default async function ErrorsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, now } = await opsContext(sp);
  const raw = param(sp, 'status');
  const status: ErrorGroupStatus | null =
    raw === 'all'
      ? null
      : (ERROR_GROUP_STATUSES as readonly string[]).includes(raw ?? '')
        ? (raw as ErrorGroupStatus)
        : 'open';
  const groups = await opsConsoleRepo.listErrorGroups(op, { now, tenantId, status });
  return (
    <>
      <PageHead eyebrow="Marsa operator" title="Errors" sub="Grouped by type, message and code path" />
      <nav
        className="m-pillnav m-opsnav"
        aria-label="Error status"
        style={{ marginBottom: 16, width: 'fit-content' }}
      >
        {(['open', 'resolved', 'ignored', 'all'] as const).map((s) => {
          const on = (status ?? 'all') === s;
          return (
            <a
              key={s}
              className={on ? 'm-pill is-on' : 'm-pill'}
              aria-current={on ? 'page' : undefined}
              href={withParams('/ops/errors', sp, { status: s })}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </a>
          );
        })}
      </nav>
      <Card>
        <DataTable
          caption="Error groups"
          rows={groups}
          rowKey={(g) => g.fingerprint}
          empty="No errors here."
          columns={[
            {
              key: 'message',
              header: 'Error',
              render: (g) => (
                <a href={`/ops/errors/${g.fingerprint}`} style={{ overflowWrap: 'anywhere' }}>
                  {g.message.slice(0, 160)}
                </a>
              ),
            },
            {
              key: 'where',
              header: 'Where',
              mono: true,
              render: (g) => [...g.services, ...g.places].join(' · '),
            },
            { key: '24h', header: '24 h', align: 'right', render: (g) => g.count24h },
            { key: '7d', header: '7 d', align: 'right', render: (g) => g.count7d },
            { key: 'tenants', header: 'Tenants', align: 'right', render: (g) => g.tenants },
            { key: 'first', header: 'First seen', mono: true, render: (g) => opsTime(g.firstSeen) },
            { key: 'last', header: 'Last seen', render: (g) => opsAgo(g.lastSeen, now) },
            {
              key: 'trace',
              header: 'Latest trace',
              mono: true,
              render: (g) =>
                g.latestTraceId ? (
                  <a href={`/ops/traces/${g.latestTraceId}`}>{shortTrace(g.latestTraceId)}</a>
                ) : (
                  '—'
                ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (g) => <Chip tone={STATUS_TONE[g.status]}>{g.status}</Chip>,
            },
          ]}
        />
      </Card>
    </>
  );
}
