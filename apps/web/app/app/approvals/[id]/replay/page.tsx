import { formatMoney, formatNumber } from '@marsa/core/format';
import type { QuoteOption } from '@marsa/core/freight';
import { CREW } from '@marsa/core/crew';
import { elapsedLabel, elapsedSeconds } from '@marsa/core/live';
import { approvalsRepo, liveRepo, quotesRepo } from '@marsa/db';
import { Badge, Breadcrumbs, Button, EmptyState, Panel } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { shellData } from '../../../_shell/data';
import { AppScreen } from '../../../_shell/screen';
import { quoteTrace } from '../../_lib/load';
import { TaskReplay, type ReplayOption } from './task-replay';

export const metadata: Metadata = { title: 'Replay' };

// Watch how it was done (FEATURES-WOW §2): the recorded trace of how a draft was made, played back on
// its own timestamps. send_quote drafts first; any task with a trace plays its steps the same way.

const hm = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(d);

const hms = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(d);

export default async function ReplayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { scope, tenant } = await shellData();
  const tz = tenant.timezone;
  const approval = await approvalsRepo.getApproval(scope, id);
  if (!approval) notFound();
  const trace = await liveRepo.traceFor(scope, { approvalId: id });
  const back = `/app/approvals/${id}`;
  const quoteId = typeof approval.payload?.quoteId === 'string' ? approval.payload.quoteId : null;
  const quote = quoteId ? await quotesRepo.getQuoteDetail(scope, quoteId) : null;
  const crumbs = (
    <Breadcrumbs
      items={[
        { label: 'Approvals', href: '/app/approvals' },
        { label: quote?.number ?? approval.title, href: back },
        { label: 'Replay' },
      ]}
    />
  );

  if (!trace || !trace.task.finishedAt) {
    const empty = (
      <>
        {crumbs}
        <Panel>
          <EmptyState
            title="No recording of how this draft was made"
            action={
              <Button href={back} variant="primary" size="sm">
                Back to the approval
              </Button>
            }
          >
            Drafts made before replays were recorded have no steps to play. Nothing is reconstructed.
          </EmptyState>
        </Panel>
      </>
    );
    return (
      <AppScreen
        active="approvals"
        desktop={empty}
        mobile={{ title: 'Replay', back: { href: back, label: 'Back' }, body: empty }}
      />
    );
  }

  const start = Date.parse(trace.task.startedAt);
  const total = elapsedSeconds(trace.task.startedAt, trace.task.finishedAt);
  const steps = trace.steps.map((s) => ({
    seq: s.seq,
    label: s.label,
    stage: s.stage,
    at: Math.max(0, (Date.parse(s.at) - start) / 1000),
  }));

  const checks = quoteId ? await quotesRepo.checksFor(scope, 'quote', quoteId) : [];
  const stats = quote?.customerId
    ? await quotesRepo.customerQuoteStats(scope, quote.customerId, { now: new Date(), timeZone: tz })
    : null;
  const evidence = quote ? await quoteTrace(scope, quote, checks, stats) : { sources: [], items: [] };
  const amount = (minor: number, currency: string) =>
    formatMoney(minor, currency).replace(`${currency} `, '');
  const options: ReplayOption[] = quote
    ? ((quote.options as unknown as QuoteOption[]) ?? []).map((o) => ({
        id: o.id,
        label: o.label.replace(/^Option /, '').replace(' · ', ' · '),
        currency: quote.currency,
        lines: o.lines.map((l) => ({ label: l.label, amount: amount(l.costMinor, quote.currency) })),
        cost: amount(o.costMinor, quote.currency),
        margin: amount(o.marginMinor, quote.currency),
        // The markup as stored, else as the stored margin over the stored cost.
        marginNote:
          typeof o.markupPercent === 'number'
            ? `${formatNumber(o.markupPercent)}% of cost`
            : o.costMinor > 0
              ? `${formatNumber(Math.round((o.marginMinor / o.costMinor) * 1000) / 10)}% of cost`
              : '',
        total: formatMoney(o.totalMinor, quote.currency),
      }))
    : [];
  const rateSource = evidence.sources.find((s) => s.kind === 'rate');
  const body = (
    <>
      {crumbs}
      <header className="rp-head">
        <div className="stack" style={{ gap: 6 }}>
          <div className="page-head-title">
            <h1 className="h1">
              {quote ? `How the crew built quote ${quote.number}` : 'How the crew made this draft'}
            </h1>
            <Badge tone="accent">Replay · {elapsedLabel(Math.round(total))}</Badge>
          </div>
          <span className="meta">
            {CREW[trace.task.roleKey].title} · {trace.task.title} ·{' '}
            <span className="mono">
              {hms(new Date(trace.task.startedAt), tz)} → {hms(new Date(trace.task.finishedAt), tz)}
            </span>
          </span>
        </div>
        <Button href={back}>Back to approval</Button>
      </header>
      <TaskReplay
        steps={steps}
        total={total}
        sources={evidence.sources}
        items={evidence.items}
        emailText={quote?.request?.bodyText ?? null}
        options={options}
        checks={checks.filter((c) => c.result === 'pass').map((c) => c.message)}
        emailFrom={
          quote?.request
            ? {
                name: quote.request.fromName ?? 'The customer',
                at: quote.request.receivedAt ? hm(new Date(quote.request.receivedAt), tz) : '',
              }
            : null
        }
        sourceLinks={[
          ...(quote?.request
            ? [
                {
                  kind: 'email' as const,
                  label: `Email from ${quote.request.fromName ?? 'the customer'}`,
                  href: quote.request.id ? `/app/inbox/${quote.request.id}` : null,
                },
              ]
            : []),
          ...(rateSource
            ? [{ kind: 'rate' as const, label: rateSource.label, href: '/app/settings/rate-sheets' }]
            : []),
          ...(evidence.sources.some((s) => s.kind === 'rule')
            ? [{ kind: 'rule' as const, label: 'Your margin rule', href: '/app/settings/pricing' }]
            : []),
          ...(evidence.sources.some((s) => s.kind === 'charge')
            ? [{ kind: 'charge' as const, label: 'Local charges', href: '/app/settings/local-charges' }]
            : []),
        ]}
      />
    </>
  );
  return (
    <AppScreen
      active="approvals"
      desktop={body}
      mobile={{ title: 'Replay', back: { href: back, label: 'Back' }, body }}
    />
  );
}
