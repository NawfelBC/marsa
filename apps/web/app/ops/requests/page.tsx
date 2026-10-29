import { opsConsoleRepo } from '@marsa/db';
import { Button, DataTable, FilterMenu, Panel, StatusDot } from '@marsa/ui';
import { OpsHead } from '../_components/ops-head';
import type { Metadata } from 'next';
import { dateParam, numberParam, opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ms, opsShort, shortTrace } from '../_lib/format';

export const metadata: Metadata = { title: 'Requests' };

// Request log (07 §4.2): mutating requests and failures, with who made them and their trace. No design of
// its own: the AI calls explorer's pattern (design/IMPLEMENTATION.md §3).

export default async function RequestsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, now } = await opsContext(sp);
  const method = param(sp, 'method');
  const statusClass = numberParam(sp, 'status', { integer: true, max: 5 });
  const to = dateParam(sp, 'to');
  const list = await opsConsoleRepo.listRequests(
    op,
    {
      tenantId,
      method: method && /^[A-Z]{3,7}$/.test(method) ? method : null,
      statusClass: statusClass && [2, 3, 4, 5].includes(statusClass) ? statusClass : null,
      path: param(sp, 'path') ?? null,
      from: dateParam(sp, 'from'),
      to: to ? new Date(to.getTime() + 86_400_000) : null,
    },
    { cursor: param(sp, 'cursor') },
  );
  const value = (key: string) => param(sp, key) ?? '';
  const link = (changes: Record<string, string | undefined>) =>
    withParams('/ops/requests', sp, { cursor: undefined, ...changes });
  const menu = (key: string, all: string, items: Array<[string, string]>) => [
    { label: all, href: link({ [key]: undefined }) },
    ...items.map(([v, label]) => ({ label, href: link({ [key]: v }), active: param(sp, key) === v })),
  ];
  return (
    <>
      <OpsHead title="Requests" meta="Mutating requests and failures, with who made them and their trace" />
      <div className="ops-filters">
        <FilterMenu
          label="Method"
          size="sm"
          options={menu(
            'method',
            'Any method',
            ['POST', 'PUT', 'PATCH', 'DELETE', 'GET'].map((m) => [m, m]),
          )}
        />
        <FilterMenu
          label="Status"
          size="sm"
          options={menu(
            'status',
            'Any status',
            [2, 3, 4, 5].map((c) => [String(c), `${c}xx`]),
          )}
        />
        <details className="ops-more" open={['path', 'from', 'to'].some((k) => param(sp, k))}>
          <summary>More filters</summary>
          <form className="ops-more-form" method="get" aria-label="Filter requests">
            {Object.entries(sp).map(([k, v]) =>
              ['path', 'from', 'to', 'cursor'].includes(k) || typeof v !== 'string' ? null : (
                <input key={k} type="hidden" name={k} value={v} />
              ),
            )}
            <label className="flbl">
              <span>Path contains</span>
              <input className="inp" name="path" defaultValue={value('path')} />
            </label>
            <label className="flbl">
              <span>From</span>
              <input className="inp" name="from" type="date" defaultValue={value('from')} />
            </label>
            <label className="flbl">
              <span>To</span>
              <input className="inp" name="to" type="date" defaultValue={value('to')} />
            </label>
            <Button type="submit" variant="secondary" size="sm">
              Filter
            </Button>
          </form>
        </details>
      </div>
      <Panel>
        <DataTable
          caption="Request log"
          rows={list.rows}
          rowKey={(r) => r.id}
          empty="No requests match this filter."
          columns={[
            { key: 'time', header: 'Time', render: (r) => opsShort(r.createdAt, now) },
            ...(tenantId
              ? []
              : [
                  {
                    key: 'tenant',
                    header: 'Tenant',
                    render: (r: (typeof list.rows)[number]) => r.tenantName ?? '—',
                  },
                ]),
            { key: 'user', header: 'User', render: (r) => r.userName ?? 'Signed out' },
            {
              key: 'req',
              header: 'Request',
              mono: true,
              strong: true,
              render: (r) => `${r.method} ${r.path}`,
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => (
                <StatusDot tone={r.status >= 500 ? 'crit' : r.status >= 400 ? 'warn' : 'ok'}>
                  {r.status}
                </StatusDot>
              ),
            },
            { key: 'duration', header: 'Duration', align: 'right', render: (r) => ms(r.durationMs) },
            {
              key: 'trace',
              header: 'Trace',
              mono: true,
              render: (r) => (
                <a href={`/ops/traces/${r.traceId}`} className="lnk">
                  {shortTrace(r.traceId)}
                </a>
              ),
            },
          ]}
        />
      </Panel>
      <footer className="ops-foot">
        <span className="meta">Successful reads are not logged.</span>
        <div className="ops-btns">
          <Button href={link({})} variant="secondary" size="sm" disabled={!param(sp, 'cursor')}>
            Newest
          </Button>
          <Button
            href={link({ cursor: list.nextCursor ?? undefined })}
            variant="secondary"
            size="sm"
            disabled={!list.nextCursor}
          >
            Older
          </Button>
        </div>
      </footer>
    </>
  );
}
