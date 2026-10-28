import { CREW } from '@marsa/core/crew';
import { AUDIT_ACTOR_TYPES } from '@marsa/core/enums';
import { opsConsoleRepo } from '@marsa/db';
import { Button, Card, Chip, DataTable, Input, Label, PageHead, Select } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { auditFilter, isOperatorAction } from '../_lib/audit-filter';
import { opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { opsTime, shortTrace } from '../_lib/format';

export const metadata: Metadata = { title: 'Audit' };

// Audit explorer (07 §4.7): the audit log across tenants with filters; operator-only actions stand out.

export default async function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, tenants } = await opsContext(sp);
  const filter = auditFilter(sp, tenantId);
  const list = await opsConsoleRepo.searchAuditForOps(op, filter, { cursor: param(sp, 'cursor') });
  const value = (key: string) => param(sp, key) ?? '';
  const tenantName = tenants.find((t) => t.id === tenantId)?.name;
  return (
    <>
      <PageHead
        eyebrow="Marsa operator"
        title="Audit"
        sub={tenantName ? `For ${tenantName}` : 'All tenants'}
        actions={
          <Button
            href={withParams('/ops/audit/export', sp, { cursor: undefined, tenant: tenantId })}
            variant="secondary"
          >
            Export CSV
          </Button>
        }
      />
      <Card style={{ marginBottom: 16 }}>
        <form className="m-filters" method="get" aria-label="Filter the audit log">
          {tenantId ? <input type="hidden" name="tenant" value={tenantId} /> : null}
          <Label label="Actor">
            <Select
              name="actor"
              defaultValue={value('actor')}
              placeholder="Anyone"
              options={AUDIT_ACTOR_TYPES.map((a) => ({ value: a, label: a }))}
            />
          </Label>
          <Label label="Crew member">
            <Select
              name="role"
              defaultValue={value('role')}
              placeholder="Any"
              options={Object.values(CREW).map((c) => ({ value: c.key, label: c.title }))}
            />
          </Label>
          <Label label="Action" help='Exact, or a prefix ending in "."'>
            <Input name="action" defaultValue={value('action')} placeholder="operator." />
          </Label>
          <Label label="Subject type">
            <Input name="subjectType" defaultValue={value('subjectType')} />
          </Label>
          <Label label="Subject id">
            <Input name="subjectId" defaultValue={value('subjectId')} />
          </Label>
          <Label label="From">
            <Input name="from" type="date" defaultValue={value('from')} />
          </Label>
          <Label label="To">
            <Input name="to" type="date" defaultValue={value('to')} />
          </Label>
          <Label label="Text">
            <Input name="q" defaultValue={value('q')} />
          </Label>
          <span className="m-cluster" style={{ gap: 8, flex: '0 0 auto', minWidth: 0 }}>
            <Button type="submit" variant="primary">
              Filter
            </Button>
            <Button href={tenantId ? `/ops/audit?tenant=${tenantId}` : '/ops/audit'} variant="ghost">
              Clear
            </Button>
          </span>
        </form>
      </Card>
      <Card>
        <DataTable
          caption="Audit log"
          rows={list.rows}
          rowKey={(r) => r.id}
          empty="No audit rows match this filter."
          columns={[
            { key: 'time', header: 'Time', mono: true, render: (r) => opsTime(r.createdAt) },
            { key: 'tenant', header: 'Tenant', render: (r) => r.tenantName ?? 'System' },
            {
              key: 'actor',
              header: 'Actor',
              render: (r) =>
                isOperatorAction(r) ? (
                  <Chip tone="warn">{r.actorName ?? 'Operator'}</Chip>
                ) : (
                  (r.actorName ?? (r.actorRoleKey ? CREW[r.actorRoleKey].title : r.actorType))
                ),
            },
            { key: 'action', header: 'Action', mono: true, render: (r) => r.action },
            { key: 'summary', header: 'Summary', render: (r) => r.summary },
            {
              key: 'subject',
              header: 'Subject',
              mono: true,
              render: (r) =>
                r.subjectType ? `${r.subjectType}${r.subjectId ? ` ${r.subjectId.slice(0, 8)}` : ''}` : '—',
            },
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
            <Button href={withParams('/ops/audit', sp, { cursor: list.nextCursor })} variant="secondary">
              Older rows
            </Button>
          </div>
        ) : null}
      </Card>
    </>
  );
}
