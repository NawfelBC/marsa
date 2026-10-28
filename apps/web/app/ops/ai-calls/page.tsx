import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { AI_ERROR_KINDS, type AiErrorKind } from '@marsa/core/enums';
import { opsConsoleRepo } from '@marsa/db';
import { Button, Card, Chip, DataTable, Grid, Input, Label, PageHead, Select, Stat } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { dateParam, numberParam, opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { ms, opsTime, percent, shortTrace, usd } from '../_lib/format';

export const metadata: Metadata = { title: 'AI calls' };

// AI calls explorer (07 §4.3): every model call with filters, the aggregates of the current filter, and
// a link to each call's detail and trace.

export default async function AiCallsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId, tenants } = await opsContext(sp);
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
  const tenantName = (id: string | null) => tenants.find((t) => t.id === id)?.name ?? 'System';
  const value = (key: string) => param(sp, key) ?? '';
  return (
    <>
      <PageHead
        eyebrow="Marsa operator"
        title="AI calls"
        sub={tenantId ? `For ${tenantName(tenantId)}` : 'All tenants and system calls'}
      />
      <Card style={{ marginBottom: 16 }}>
        <form className="m-filters" method="get" aria-label="Filter AI calls">
          {tenantId ? <input type="hidden" name="tenant" value={tenantId} /> : null}
          <Label label="Crew member">
            <Select
              name="role"
              defaultValue={value('role')}
              placeholder="Any"
              options={facets.crewRoles.map((r) => ({ value: r, label: CREW[r].title }))}
            />
          </Label>
          <Label label="Prompt">
            <Select
              name="prompt"
              defaultValue={value('prompt')}
              placeholder="Any"
              options={facets.promptKeys.map((k) => ({ value: k, label: k }))}
            />
          </Label>
          <Label label="Version">
            <Input name="version" inputMode="numeric" defaultValue={value('version')} placeholder="Any" />
          </Label>
          <Label label="Model">
            <Select
              name="model"
              defaultValue={value('model')}
              placeholder="Any"
              options={facets.models.map((m) => ({ value: m, label: m }))}
            />
          </Label>
          <Label label="Error">
            <Select
              name="error"
              defaultValue={value('error')}
              placeholder="Any outcome"
              options={[
                { value: 'any', label: 'Any error' },
                ...AI_ERROR_KINDS.map((k) => ({ value: k, label: k.replace(/_/g, ' ') })),
              ]}
            />
          </Label>
          <Label label="Schema">
            <Select
              name="invalid"
              defaultValue={value('invalid')}
              placeholder="Any"
              options={[{ value: '1', label: 'Invalid only' }]}
            />
          </Label>
          <Label label="Latency over (ms)">
            <Input name="minLatency" inputMode="numeric" defaultValue={value('minLatency')} />
          </Label>
          <Label label="Cost over ($)">
            <Input name="minCost" inputMode="decimal" defaultValue={value('minCost')} />
          </Label>
          <Label label="From">
            <Input name="from" type="date" defaultValue={value('from')} />
          </Label>
          <Label label="To">
            <Input name="to" type="date" defaultValue={value('to')} />
          </Label>
          <Label label="Subject type">
            <Input name="subject" defaultValue={value('subject')} placeholder="quote, replay…" />
          </Label>
          <Label label="Text in output">
            <Input name="q" defaultValue={value('q')} />
          </Label>
          <span className="m-cluster" style={{ gap: 8, flex: '0 0 auto', minWidth: 0 }}>
            <Button type="submit" variant="primary">
              Filter
            </Button>
            <Button href={tenantId ? `/ops/ai-calls?tenant=${tenantId}` : '/ops/ai-calls'} variant="ghost">
              Clear
            </Button>
          </span>
        </form>
      </Card>
      <Grid min={160} style={{ marginBottom: 16 }}>
        <Card>
          <Stat label="Calls" value={agg.count.toLocaleString('en-US')} />
        </Card>
        <Card>
          <Stat label="Error rate" value={percent(agg.errors, agg.count)} note={`${agg.errors} failed`} />
        </Card>
        <Card>
          <Stat label="Latency p50 / p95" value={`${ms(agg.p50LatencyMs)} / ${ms(agg.p95LatencyMs)}`} />
        </Card>
        <Card>
          <Stat label="Total cost" value={usd(agg.totalCostUsd)} />
        </Card>
      </Grid>
      <Card>
        <DataTable
          caption="AI calls"
          rows={list.rows}
          rowKey={(c) => c.id}
          empty="No AI calls match this filter."
          columns={[
            {
              key: 'time',
              header: 'Time',
              mono: true,
              render: (c) => <a href={`/ops/ai-calls/${c.id}`}>{opsTime(c.createdAt)}</a>,
            },
            { key: 'tenant', header: 'Tenant', render: (c) => c.tenantName ?? 'System' },
            { key: 'crew', header: 'Crew', render: (c) => (c.crewRoleKey ? CREW[c.crewRoleKey].title : '—') },
            {
              key: 'prompt',
              header: 'Prompt',
              mono: true,
              render: (c) => `${c.promptKey} v${c.promptVersion}`,
            },
            { key: 'model', header: 'Model', mono: true, render: (c) => `${c.model} (${c.tier})` },
            { key: 'latency', header: 'Latency', align: 'right', render: (c) => ms(c.latencyMs) },
            {
              key: 'tokens',
              header: 'Tokens in/out',
              align: 'right',
              render: (c) => `${c.tokensIn ?? '—'} / ${c.tokensOut ?? '—'}`,
            },
            { key: 'cost', header: 'Cost', align: 'right', render: (c) => usd(c.costUsd) },
            {
              key: 'result',
              header: 'Result',
              render: (c) =>
                c.errorKind ? (
                  <Chip tone="crit">{c.errorKind.replace(/_/g, ' ')}</Chip>
                ) : c.schemaValid ? (
                  <Chip tone="ok">Valid</Chip>
                ) : (
                  <Chip tone="warn">Invalid</Chip>
                ),
            },
            {
              key: 'subject',
              header: 'Subject',
              render: (c) => (c.replayOfId ? 'Replay' : (c.subjectType ?? '—')),
            },
            {
              key: 'trace',
              header: 'Trace',
              mono: true,
              render: (c) => <a href={`/ops/traces/${c.traceId}`}>{shortTrace(c.traceId)}</a>,
            },
          ]}
        />
        {list.nextCursor ? (
          <div style={{ marginTop: 12 }}>
            <Button href={withParams('/ops/ai-calls', sp, { cursor: list.nextCursor })} variant="secondary">
              Older calls
            </Button>
          </div>
        ) : null}
      </Card>
    </>
  );
}
