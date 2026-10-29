import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { AI_ERROR_KINDS, type AiErrorKind } from '@marsa/core/enums';
import { addDays, localDateString } from '@marsa/core/time';
import { opsConsoleRepo } from '@marsa/db';
import {
  Button,
  DataTable,
  Fact,
  FactsStrip,
  FilterMenu,
  Panel,
  SearchField,
  StatusDot,
  cx,
} from '@marsa/ui';
import type { Metadata } from 'next';
import { OpsHead } from '../_components/ops-head';
import { dateParam, numberParam, opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ms, OPS_TIME_ZONE, opsShort, percent, shortTrace, usd } from '../_lib/format';

export const metadata: Metadata = { title: 'AI calls' };

// AI calls explorer (07 §4.3, design/screens/OpsAiCalls): every model call with filters, the aggregates of
// the current filter, and a link to each call's detail and trace. Every filter is in the address.

const errorLabel = (kind: string) => kind.replaceAll('_', ' ');

export default async function AiCallsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, now } = await opsContext(sp);
  const errorParam = param(sp, 'error');
  const role = param(sp, 'role');
  const filter: opsConsoleRepo.AiCallFilter = {
    tenantId,
    crewRoleKey: role && Object.hasOwn(CREW, role) ? (role as CrewRoleKey) : null,
    promptKey: param(sp, 'prompt') ?? null,
    promptVersion: numberParam(sp, 'version', { integer: true }),
    model: param(sp, 'model') ?? null,
    errorKind:
      errorParam === 'any'
        ? 'any'
        : errorParam && (AI_ERROR_KINDS as readonly string[]).includes(errorParam)
          ? (errorParam as AiErrorKind)
          : null,
    schemaInvalidOnly: param(sp, 'invalid') === '1',
    minLatencyMs: numberParam(sp, 'minLatency', { integer: true }),
    minCostUsd: numberParam(sp, 'minCost', { max: 9999 }),
    from: dateParam(sp, 'from'),
    to: dateParam(sp, 'to') ? new Date(dateParam(sp, 'to')!.getTime() + 86_400_000) : null,
    subjectType: param(sp, 'subject') ?? null,
    text: param(sp, 'q') ?? null,
  };
  const [list, agg, facets] = await Promise.all([
    opsConsoleRepo.listAiCalls(op, filter, { cursor: param(sp, 'cursor') }),
    opsConsoleRepo.aiCallAggregates(op, filter),
    opsConsoleRepo.aiCallFacets(op),
  ]);
  const value = (key: string) => param(sp, key) ?? '';
  // Every filter link starts again from the newest call.
  const link = (changes: Record<string, string | undefined>) =>
    withParams('/ops/ai-calls', sp, { cursor: undefined, ...changes });
  const options = (key: string, all: string, items: Array<{ value: string; label: string }>) => [
    // "All" resets the filter; it is not a value, so an unset filter stays a dashed button.
    { label: all, href: link({ [key]: undefined }) },
    ...items.map((i) => ({
      label: i.label,
      href: link({ [key]: i.value }),
      active: param(sp, key) === i.value,
    })),
  ];
  const today = localDateString(now, OPS_TIME_ZONE);
  const dates = [
    { label: 'Today', from: today },
    { label: 'Last 7 days', from: addDays(today, -6) },
    { label: 'Last 30 days', from: addDays(today, -29) },
  ];
  const invalidOnly = filter.schemaInvalidOnly === true;
  const more = ['version', 'minLatency', 'minCost', 'from', 'to', 'subject'].some((k) => param(sp, k));
  const clear = tenantId ? `/ops/ai-calls?tenant=${tenantId}` : '/ops/ai-calls';

  return (
    <>
      <OpsHead
        title="AI calls"
        meta={
          <>
            Every call goes through <span className="mono">callAi()</span> and is recorded here
          </>
        }
        actions={
          <form method="get" role="search" aria-label="AI calls" className="ops-search wide">
            {Object.entries(sp).map(([k, v]) =>
              k === 'q' || k === 'cursor' || typeof v !== 'string' ? null : (
                <input key={k} type="hidden" name={k} value={v} />
              ),
            )}
            <SearchField
              label="Text in output"
              name="q"
              defaultValue={value('q')}
              placeholder="Free text in the output"
            />
          </form>
        }
      />

      <div className="ops-filters" aria-label="Filters" role="group">
        <FilterMenu
          label="Date"
          size="sm"
          options={[
            {
              label: 'Any date',
              href: link({ from: undefined, to: undefined }),
            },
            ...dates.map((d) => ({
              label: d.label,
              href: link({ from: d.from, to: undefined }),
              active: param(sp, 'from') === d.from && !param(sp, 'to'),
            })),
          ]}
        />
        <FilterMenu
          label="Crew role"
          size="sm"
          options={options(
            'role',
            'Any crew member',
            facets.crewRoles.map((r) => ({ value: r, label: CREW[r].title })),
          )}
        />
        <FilterMenu
          label="Prompt key"
          size="sm"
          options={options(
            'prompt',
            'Any prompt',
            facets.promptKeys.map((k) => ({ value: k, label: k })),
          )}
        />
        <FilterMenu
          label="Model"
          size="sm"
          options={options(
            'model',
            'Any model',
            facets.models.map((m) => ({ value: m, label: m })),
          )}
        />
        <FilterMenu
          label="Error kind"
          size="sm"
          options={options('error', 'Any outcome', [
            { value: 'any', label: 'Any error' },
            ...AI_ERROR_KINDS.map((k) => ({ value: k, label: errorLabel(k) })),
          ])}
        />
        <a
          href={link({ invalid: invalidOnly ? undefined : '1' })}
          className={cx('fbtn sm', invalidOnly && 'set')}
          aria-current={invalidOnly ? 'true' : undefined}
        >
          Schema invalid only
        </a>
        {Object.keys(sp).some((k) => k !== 'tenant' && k !== 'cursor') ? (
          <Button href={clear} variant="ghost" size="sm">
            Clear
          </Button>
        ) : null}
        <details className="ops-more" open={more}>
          <summary>More filters</summary>
          <form method="get" className="ops-more-form" aria-label="More filters">
            {Object.entries(sp).map(([k, v]) =>
              ['version', 'minLatency', 'minCost', 'from', 'to', 'subject', 'cursor'].includes(k) ||
              typeof v !== 'string' ? null : (
                <input key={k} type="hidden" name={k} value={v} />
              ),
            )}
            <label className="flbl">
              <span>Version</span>
              <input className="inp" name="version" inputMode="numeric" defaultValue={value('version')} />
            </label>
            <label className="flbl">
              <span>Latency over (ms)</span>
              <input
                className="inp"
                name="minLatency"
                inputMode="numeric"
                defaultValue={value('minLatency')}
              />
            </label>
            <label className="flbl">
              <span>Cost over (USD)</span>
              <input className="inp" name="minCost" inputMode="decimal" defaultValue={value('minCost')} />
            </label>
            <label className="flbl">
              <span>From</span>
              <input className="inp" name="from" type="date" defaultValue={value('from')} />
            </label>
            <label className="flbl">
              <span>To</span>
              <input className="inp" name="to" type="date" defaultValue={value('to')} />
            </label>
            <label className="flbl">
              <span>Subject type</span>
              <input
                className="inp"
                name="subject"
                defaultValue={value('subject')}
                placeholder="quote, replay…"
              />
            </label>
            <Button type="submit" variant="secondary" size="sm">
              Filter
            </Button>
          </form>
        </details>
      </div>

      <FactsStrip>
        <Fact label="Calls" value={agg.count.toLocaleString('en-US')} />
        <Fact label="Error rate" value={percent(agg.errors, agg.count)} note={`${agg.errors} failed`} />
        <Fact label="p50 latency" value={ms(agg.p50LatencyMs)} />
        <Fact label="p95 latency" value={ms(agg.p95LatencyMs)} />
        <Fact label="Total cost" value={`USD ${agg.totalCostUsd.toFixed(2)}`} />
      </FactsStrip>

      <Panel>
        <DataTable
          caption="AI calls"
          rows={list.rows}
          rowKey={(c) => c.id}
          empty="No AI calls match this filter."
          columns={[
            { key: 'time', header: 'Time', render: (c) => opsShort(c.createdAt, now) },
            {
              key: 'trace',
              header: 'Trace',
              mono: true,
              render: (c) => (
                <a href={`/ops/traces/${c.traceId}`} className="lnk mono">
                  {shortTrace(c.traceId)}
                </a>
              ),
            },
            ...(tenantId
              ? []
              : [
                  {
                    key: 'tenant',
                    header: 'Tenant',
                    render: (c: (typeof list.rows)[number]) => c.tenantName ?? 'System',
                  },
                ]),
            {
              key: 'crew',
              header: 'Crew role',
              render: (c) => (c.crewRoleKey ? CREW[c.crewRoleKey].title : '—'),
            },
            {
              key: 'prompt',
              header: 'Prompt key',
              mono: true,
              strong: true,
              render: (c) => <a href={`/ops/ai-calls/${c.id}`}>{c.promptKey}</a>,
            },
            { key: 'version', header: 'Ver.', mono: true, render: (c) => `v${c.promptVersion}` },
            { key: 'model', header: 'Model', mono: true, render: (c) => c.model },
            { key: 'tier', header: 'Tier', render: (c) => c.tier },
            {
              key: 'tokens',
              header: 'Tokens in / out',
              align: 'right',
              render: (c) => `${c.tokensIn ?? '—'} / ${c.tokensOut ?? '—'}`,
            },
            { key: 'latency', header: 'Latency', align: 'right', render: (c) => ms(c.latencyMs) },
            { key: 'cost', header: 'Cost', align: 'right', render: (c) => usd(c.costUsd) },
            {
              key: 'schema',
              header: 'Schema',
              render: (c) =>
                c.errorKind ? (
                  <StatusDot tone="crit">{errorLabel(c.errorKind)}</StatusDot>
                ) : c.schemaValid ? (
                  <StatusDot tone="ok">Valid</StatusDot>
                ) : (
                  <StatusDot tone="warn">Invalid</StatusDot>
                ),
            },
            {
              key: 'subject',
              header: 'Subject',
              mono: true,
              render: (c) => (c.replayOfId ? 'replay' : (c.subjectType ?? '—')),
            },
          ]}
        />
      </Panel>

      <footer className="ops-foot">
        <span className="meta">
          Times in {OPS_TIME_ZONE} · cost in USD from <span className="mono">packages/ai/src/cost.ts</span> ·
          inputs kept 90 days unless pinned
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
