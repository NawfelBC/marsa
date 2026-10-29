import { CREW } from '@marsa/core/crew';
import { opsConsoleRepo } from '@marsa/db';
import { Badge, Button, FilterMenu, Panel, SearchField, Segmented } from '@marsa/ui';
import { Download } from 'lucide-react';
import type { Metadata } from 'next';
import { OpsHead } from '../_components/ops-head';
import { auditFilter, isOperatorAction } from '../_lib/audit-filter';
import { opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { opsShort, opsTime, pretty, shortTrace } from '../_lib/format';

export const metadata: Metadata = { title: 'Audit' };

// Audit explorer (07 §4.7, design/screens/OpsAudit): the audit log across tenants with filters; a row opens
// in place with its details, and operator actions carry an accent edge.

const ACTORS = [
  { value: '', label: 'All' },
  { value: 'user', label: 'Person' },
  { value: 'crew', label: 'Crew' },
  { value: 'operator', label: 'Operator' },
  { value: 'system', label: 'System' },
] as const;

const ACTOR_LABEL: Record<string, string> = {
  user: 'Person',
  crew: 'Crew',
  operator: 'Operator',
  system: 'System',
};

const MORE = ['action', 'subjectType', 'subjectId', 'from', 'to'];

export default async function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, now } = await opsContext(sp);
  const filter = auditFilter(sp, tenantId);
  const list = await opsConsoleRepo.searchAuditForOps(op, filter, { cursor: param(sp, 'cursor') });
  const value = (key: string) => param(sp, key) ?? '';
  const link = (changes: Record<string, string | undefined>) =>
    withParams('/ops/audit', sp, { cursor: undefined, open: undefined, ...changes });
  const openId = param(sp, 'open');
  const role = param(sp, 'role');

  return (
    <>
      <OpsHead
        title="Audit"
        meta="Who or what did each step, when, and in which trace"
        actions={
          <Button
            href={withParams('/ops/audit/export', sp, {
              cursor: undefined,
              open: undefined,
              tenant: tenantId,
            })}
            variant="secondary"
          >
            <Download size={14} aria-hidden />
            Export CSV
          </Button>
        }
      />

      <div className="ops-filters">
        <form method="get" role="search" className="ops-search">
          {Object.entries(sp).map(([k, v]) =>
            ['q', 'cursor', 'open'].includes(k) || typeof v !== 'string' ? null : (
              <input key={k} type="hidden" name={k} value={v} />
            ),
          )}
          <SearchField
            label="Search the audit log"
            name="q"
            defaultValue={value('q')}
            placeholder="Summary text"
          />
        </form>
        <Segmented
          label="Actor type"
          value={value('actor')}
          options={ACTORS.map((a) => ({
            value: a.value,
            label: a.label,
            href: link({ actor: a.value || undefined }),
          }))}
        />
        <FilterMenu
          label="Crew role"
          size="sm"
          options={[
            { label: 'Any crew member', href: link({ role: undefined }) },
            ...Object.values(CREW).map((c) => ({
              label: c.title,
              href: link({ role: c.key }),
              active: role === c.key,
            })),
          ]}
        />
        <details className="ops-more" open={MORE.some((k) => param(sp, k))}>
          <summary>More filters</summary>
          <form method="get" className="ops-more-form" aria-label="Filter the audit log">
            {Object.entries(sp).map(([k, v]) =>
              [...MORE, 'cursor', 'open'].includes(k) || typeof v !== 'string' ? null : (
                <input key={k} type="hidden" name={k} value={v} />
              ),
            )}
            <label className="flbl">
              <span>Action</span>
              <input className="inp" name="action" defaultValue={value('action')} placeholder="operator." />
            </label>
            <label className="flbl">
              <span>Subject type</span>
              <input className="inp" name="subjectType" defaultValue={value('subjectType')} />
            </label>
            <label className="flbl">
              <span>Subject id</span>
              <input className="inp" name="subjectId" defaultValue={value('subjectId')} />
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
            <span className="meta">An action is exact, or a prefix ending in &ldquo;.&rdquo;</span>
          </form>
        </details>
      </div>

      <Panel>
        <div className="tbl-wrap" tabIndex={0}>
          <table className="tbl">
            <caption className="sr-only">Audit log</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                {tenantId ? null : <th scope="col">Tenant</th>}
                <th scope="col">Actor</th>
                <th scope="col">Action</th>
                <th scope="col">Subject</th>
                <th scope="col">Trace</th>
                <th scope="col">
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.rows.length === 0 ? (
                <tr className="tbl-empty">
                  <td colSpan={7}>No audit rows match this filter.</td>
                </tr>
              ) : (
                list.rows.flatMap((r) => {
                  const open = r.id === openId;
                  const operator = isOperatorAction(r);
                  const row = (
                    <tr
                      key={r.id}
                      className={[operator ? 'op' : '', open ? 'open' : ''].join(' ').trim() || undefined}
                    >
                      <td className="num">{opsShort(r.createdAt, now)}</td>
                      {tenantId ? null : <td>{r.tenantName ?? 'System'}</td>}
                      <td>
                        <span className="ops-who">
                          <Badge tone={operator ? 'accent' : 'muted'}>
                            {ACTOR_LABEL[r.actorType] ?? r.actorType}
                          </Badge>
                          {r.actorName ?? (r.actorRoleKey ? CREW[r.actorRoleKey].title : '')}
                        </span>
                      </td>
                      <td className="mono">{r.action}</td>
                      <td className="wrap">{r.summary}</td>
                      <td className="mono">
                        <a href={`/ops/traces/${r.traceId}`} className="lnk">
                          {shortTrace(r.traceId)}
                        </a>
                      </td>
                      <td className="r">
                        <a
                          href={open ? link({}) : link({ open: r.id })}
                          className="lnk"
                          aria-expanded={open}
                          aria-label={open ? 'Close details' : `Details of ${r.action}`}
                        >
                          {open ? 'Close' : 'Details'}
                        </a>
                      </td>
                    </tr>
                  );
                  if (!open) return [row];
                  return [
                    row,
                    <tr key={`${r.id}-detail`} className="detail">
                      <td colSpan={7}>
                        <div className="ops-job-detail">
                          <dl className="kv left">
                            <dt>Audit id</dt>
                            <dd className="mono">{r.id}</dd>
                            <dt>Actor type</dt>
                            <dd>{r.actorType}</dd>
                            <dt>Subject</dt>
                            <dd className="mono">
                              {r.subjectType ? `${r.subjectType} ${r.subjectId ?? ''}` : '—'}
                            </dd>
                            <dt>IP</dt>
                            <dd className="mono">{r.ip ?? '—'}</dd>
                            <dt>Recorded</dt>
                            <dd className="num">{opsTime(r.createdAt)} Asia/Dubai</dd>
                          </dl>
                          <div className="ops-job-code">
                            <span className="meta">Details</span>
                            <pre className="code">{pretty(r.details)}</pre>
                          </div>
                        </div>
                      </td>
                    </tr>,
                  ];
                })
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <footer className="ops-foot">
        <span className="meta">
          Operator actions are marked with an accent edge. Clients see their own log under Settings, Audit
          log.
        </span>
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
