import { opsConsoleRepo } from '@marsa/db';
import { Button, Card, Chip, DataTable, Input, Label, PageHead, Select } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { dateParam, numberParam, opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ms, opsTime, shortTrace } from '../_lib/format';

export const metadata: Metadata = { title: 'Requests' };

// Request log (07 §4.2): mutating requests and failures, with who made them and their trace.

export default async function RequestsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId } = await opsContext(sp);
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
  return (
    <>
      <PageHead eyebrow="Marsa operator" title="Requests" sub="Mutating requests and failures" />
      <Card style={{ marginBottom: 16 }}>
        <form className="m-filters" method="get" aria-label="Filter requests">
          {tenantId ? <input type="hidden" name="tenant" value={tenantId} /> : null}
          <Label label="Method">
            <Select
              name="method"
              defaultValue={value('method')}
              placeholder="Any"
              options={['POST', 'PUT', 'PATCH', 'DELETE', 'GET'].map((m) => ({ value: m, label: m }))}
            />
          </Label>
          <Label label="Status">
            <Select
              name="status"
              defaultValue={value('status')}
              placeholder="Any"
              options={[2, 3, 4, 5].map((c) => ({ value: String(c), label: `${c}xx` }))}
            />
          </Label>
          <Label label="Path contains">
            <Input name="path" defaultValue={value('path')} />
          </Label>
          <Label label="From">
            <Input name="from" type="date" defaultValue={value('from')} />
          </Label>
          <Label label="To">
            <Input name="to" type="date" defaultValue={value('to')} />
          </Label>
          <span style={{ flex: '0 0 auto', minWidth: 0 }}>
            <Button type="submit" variant="primary">
              Filter
            </Button>
          </span>
        </form>
      </Card>
      <Card>
        <DataTable
          caption="Request log"
          rows={list.rows}
          rowKey={(r) => r.id}
          empty="No requests match this filter."
          columns={[
            { key: 'time', header: 'Time', mono: true, render: (r) => opsTime(r.createdAt) },
            { key: 'tenant', header: 'Tenant', render: (r) => r.tenantName ?? '—' },
            { key: 'user', header: 'User', render: (r) => r.userName ?? 'Signed out' },
            { key: 'req', header: 'Request', mono: true, render: (r) => `${r.method} ${r.path}` },
            {
              key: 'status',
              header: 'Status',
              render: (r) => (
                <Chip tone={r.status >= 500 ? 'crit' : r.status >= 400 ? 'warn' : 'ok'}>{r.status}</Chip>
              ),
            },
            { key: 'duration', header: 'Duration', align: 'right', render: (r) => ms(r.durationMs) },
            {
              key: 'trace',
              header: 'Trace',
              mono: true,
              render: (r) => <a href={`/ops/traces/${r.traceId}`}>{shortTrace(r.traceId)}</a>,
            },
          ]}
        />
        {list.nextCursor ? (
          <div style={{ marginTop: 12 }}>
            <Button href={withParams('/ops/requests', sp, { cursor: list.nextCursor })} variant="secondary">
              Older requests
            </Button>
          </div>
        ) : null}
      </Card>
    </>
  );
}
