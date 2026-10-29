import { ERROR_GROUP_STATUSES, type ErrorGroupStatus } from '@marsa/core/enums';
import { parseTraceRef } from '@marsa/core/trace';
import { opsConsoleRepo } from '@marsa/db';
import { DataTable, FilterMenu, Panel, SearchField, Segmented, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { OpsHead } from '../_components/ops-head';
import { opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ERROR_STATUS_TONE, opsShort, shortTrace } from '../_lib/format';
import { ErrorGroupPanel } from './_components/group-panel';

export const metadata: Metadata = { title: 'Errors' };

// Errors (07 §4.5, design/screens/OpsErrors): error_events grouped by fingerprint, by triage status, with
// search and filters; the chosen group (the first by default) opens under the list.

const STATUS_LABEL = { open: 'Open', resolved: 'Resolved', ignored: 'Ignored' } as const;

const SEEN = [
  { key: '24h', label: 'Last 24 h', ms: 86_400_000 },
  { key: '7d', label: 'Last 7 days', ms: 7 * 86_400_000 },
] as const;

export default async function ErrorsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, now } = await opsContext(sp);
  const raw = param(sp, 'status');
  const status: ErrorGroupStatus | 'all' =
    raw === 'all'
      ? 'all'
      : (ERROR_GROUP_STATUSES as readonly string[]).includes(raw ?? '')
        ? (raw as ErrorGroupStatus)
        : 'open';
  const all = await opsConsoleRepo.listErrorGroups(op, { now, tenantId, status: null, limit: 500 });
  const q = param(sp, 'q')?.trim().toLowerCase() || null;
  const ref = q ? parseTraceRef(q) : null;
  const service = param(sp, 'service') ?? null;
  const kind = param(sp, 'kind') ?? null;
  const seen = SEEN.find((s) => s.key === param(sp, 'seen')) ?? null;
  const matches = (g: opsConsoleRepo.ErrorGroupRow) =>
    (!q ||
      g.message.toLowerCase().includes(q) ||
      g.fingerprint.toLowerCase().includes(q) ||
      (ref !== null && (g.latestTraceId ?? '').endsWith(ref.value))) &&
    (!service || g.services.includes(service)) &&
    (!kind || g.kinds.includes(kind)) &&
    (!seen || now.getTime() - g.lastSeen.getTime() <= seen.ms);
  const filtered = all.filter(matches);
  const counts = { open: 0, resolved: 0, ignored: 0 };
  for (const g of filtered) counts[g.status]++;
  const groups = status === 'all' ? filtered : filtered.filter((g) => g.status === status);
  const selected = groups.find((g) => g.fingerprint === param(sp, 'fp')) ?? groups[0] ?? null;
  const link = (changes: Record<string, string | undefined>) =>
    withParams('/ops/errors', sp, { fp: undefined, ...changes });
  const facet = (key: string, values: string[], allLabel: string) => [
    { label: allLabel, href: link({ [key]: undefined }) },
    ...values.map((v) => ({ label: v, href: link({ [key]: v }), active: param(sp, key) === v })),
  ];
  const unique = (pick: (g: opsConsoleRepo.ErrorGroupRow) => string[]) =>
    [...new Set(all.flatMap(pick))].sort();

  return (
    <>
      <OpsHead
        title="Errors"
        meta="Grouped by fingerprint · reads error_events, Sentry not required"
        actions={
          <Segmented
            label="Status"
            value={status}
            options={[
              ...(['open', 'resolved', 'ignored'] as const).map((s) => ({
                value: s,
                label: `${STATUS_LABEL[s]} ${counts[s]}`,
                href: link({ status: s }),
              })),
              { value: 'all', label: `All ${filtered.length}`, href: link({ status: 'all' }) },
            ]}
          />
        }
      />

      <div className="ops-filters">
        <form method="get" role="search" aria-label="Errors" className="ops-search">
          {Object.entries(sp).map(([k, v]) =>
            k === 'q' || k === 'fp' || typeof v !== 'string' ? null : (
              <input key={k} type="hidden" name={k} value={v} />
            ),
          )}
          <SearchField
            label="Search errors"
            name="q"
            defaultValue={param(sp, 'q') ?? ''}
            placeholder="Message, fingerprint or trace code"
          />
        </form>
        <FilterMenu
          label="Service"
          size="sm"
          options={facet(
            'service',
            unique((g) => g.services),
            'Any service',
          )}
        />
        <FilterMenu
          label="Kind"
          size="sm"
          options={facet(
            'kind',
            unique((g) => g.kinds),
            'Any kind',
          )}
        />
        <FilterMenu
          label="Seen"
          size="sm"
          options={[
            { label: 'Any time', href: link({ seen: undefined }) },
            ...SEEN.map((s) => ({
              label: s.label,
              href: link({ seen: s.key }),
              active: seen?.key === s.key,
            })),
          ]}
        />
      </div>

      <Panel>
        <DataTable
          caption="Error groups"
          rows={groups}
          rowKey={(g) => g.fingerprint}
          selectedKey={selected?.fingerprint}
          empty={status === 'all' ? 'No errors.' : `No ${STATUS_LABEL[status].toLowerCase()} errors.`}
          columns={[
            {
              key: 'group',
              header: 'Error group',
              wrap: true,
              render: (g) => (
                <a
                  href={link({ fp: g.fingerprint })}
                  className="ops-two-line"
                  aria-current={g.fingerprint === selected?.fingerprint ? 'true' : undefined}
                >
                  <span>{g.message.slice(0, 160)}</span>
                  <span className="mono c-muted">
                    {g.kinds[0] ? `${g.kinds[0]} · ` : ''}fp {g.fingerprint.slice(0, 12)}
                  </span>
                </a>
              ),
            },
            {
              key: 'where',
              header: 'Where',
              mono: true,
              render: (g) => [g.services[0], g.places[0]].filter(Boolean).join(' · ') || '—',
            },
            { key: '24h', header: '24 h', align: 'right', render: (g) => g.count24h },
            { key: '7d', header: '7 d', align: 'right', render: (g) => g.count7d },
            { key: 'tenants', header: 'Tenants', align: 'right', render: (g) => g.tenants },
            { key: 'first', header: 'First seen', render: (g) => opsShort(g.firstSeen, now) },
            { key: 'last', header: 'Last seen', render: (g) => opsShort(g.lastSeen, now) },
            {
              key: 'trace',
              header: 'Latest trace',
              mono: true,
              render: (g) =>
                g.latestTraceId ? (
                  <a href={`/ops/traces/${g.latestTraceId}`} className="lnk">
                    {shortTrace(g.latestTraceId)}
                  </a>
                ) : (
                  '—'
                ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (g) => (
                <StatusDot tone={ERROR_STATUS_TONE[g.status]}>{STATUS_LABEL[g.status]}</StatusDot>
              ),
            },
          ]}
        />
      </Panel>

      {selected ? (
        <ErrorGroupPanel op={op} group={selected} now={now} back={link({ fp: selected.fingerprint })} />
      ) : null}
    </>
  );
}
