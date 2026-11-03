import { formatMoney } from '@marsa/core/format';
import { resultsPeriod, splitDuration, type ResultsPeriodKind } from '@marsa/core/results';
import { localDateString } from '@marsa/core/time';
import { durationText } from '@marsa/core/reports';
import { Button, CountUp, GrowBar, HeroBackdrop, RingChart, Segmented, StatusDot } from '@marsa/ui';
import { Download } from 'lucide-react';
import type { Metadata } from 'next';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';
import { loadResults } from './load';
import { SendToOwner } from './send-button';
import { hasAtLeast } from '@marsa/core/roles';

export const metadata: Metadata = { title: 'Results' };

// Results (FEATURES-WOW §4, design/screens/Results, PhoneResults): what the crew gave back, as counts and
// measured times. No staff-time figure anywhere; without a baseline the "before Marsa" comparison is
// hidden, never invented.

const RING_TONES = ['accent', 'info', 'ok', 'warn', 'text-2', 'muted'];
const DAY = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  );
const LONG_DAY = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  );
const SHORT = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: tz }).format(d);
const range = (from: string, to: string) => {
  const f = new Date(`${from}T12:00:00Z`);
  const t = new Date(`${to}T12:00:00Z`);
  const fmt = (d: Date, month: boolean) =>
    new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      ...(month ? { month: 'long' } : {}),
      timeZone: 'UTC',
    }).format(d);
  return `${fmt(f, f.getUTCMonth() !== t.getUTCMonth())}–${fmt(t, true)}`;
};

export default async function ResultsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const kind: ResultsPeriodKind =
    params.period === 'month' || params.period === 'all' ? params.period : 'week';
  const { scope, tenant, rules, now, user } = await shellData();
  const tz = tenant.timezone;
  const r = await loadResults(scope, { kind, now, timeZone: tz, rules, tenantCreatedAt: tenant.createdAt });
  // Exact amounts with their currency, as on the invoice pages (`AED 4,553.90`).
  const money = (minor: number) => formatMoney(minor, r.currency);
  const reply = r.reply.medianSeconds !== null ? splitDuration(durationText(r.reply.medianSeconds)) : null;
  const maxDay = Math.max(1, ...r.perDay.map((d) => d.tasks));
  const decided = r.buckets.some((b) => b.rate !== null);
  // Each option names its period ("Week 44 · 26 Oct–1 Nov", "October"), as the design does.
  const goLive = localDateString(tenant.createdAt, tz);
  const periods = [
    { value: 'week', label: resultsPeriod('week', now, tz, goLive).label, href: '/app/results' },
    {
      value: 'month',
      label: resultsPeriod('month', now, tz, goLive).label,
      href: '/app/results?period=month',
    },
    { value: 'all', label: 'Since go-live', href: '/app/results?period=all' },
  ];

  const kpis = (
    <section className="rs-hero hero-host" aria-label="Headline results">
      <HeroBackdrop />
      <div className="rs-kpis">
        <div className="rs-kpi">
          <span className="rs-lbl">
            <i style={{ background: 'var(--accent)' }} />
            Tasks your crew handled
          </span>
          <span className="rs-big">
            <CountUp value={r.tasks} from={0} />
          </span>
          <p>
            Emails read and linked, documents checked, invoices matched and quotes drafted, each one linked to
            its record.
          </p>
          <span className="meta">
            {r.label}
            {kind === 'week' ? (
              <>
                {' '}
                ·{' '}
                <a href="/app/reports" className="lnk">
                  See the weekly report
                </a>
              </>
            ) : null}
          </span>
        </div>
        <div className="rs-kpi">
          <span className="rs-lbl">
            <i style={{ background: 'var(--ok)' }} />
            Errors caught before you paid
          </span>
          <span className="rs-big">
            <small style={{ margin: '0 6px 0 0' }}>{r.currency}</small>
            <CountUp value={r.overcharges} from={0} format={{ kind: 'amount', currency: r.currency }} />
          </span>
          <p>
            Wrong totals, double charges and charges above the quote, stopped before money left the account.
          </p>
          <span className="meta num">
            {r.unbilled > 0
              ? `Plus ${formatMoney(r.unbilled, r.currency)} of costs found not billed to customers`
              : r.label}
          </span>
        </div>
        <div className="rs-kpi">
          <span className="rs-lbl">
            <i style={{ background: 'var(--info)' }} />
            Median first reply to a quote
          </span>
          <span className="rs-big">
            {reply ? (
              <>
                {reply[0]}
                <small>{reply[1]}</small>
              </>
            ) : (
              '—'
            )}
          </span>
          <p>
            {r.reply.baseline ? (
              <>
                Customers hear back in minutes, not after lunch. Down from{' '}
                <strong>{r.reply.baseline.before}</strong> before Marsa.
              </>
            ) : (
              'Measured from each request to the first quote sent.'
            )}
          </p>
          <span className="meta">
            {r.reply.requests.toLocaleString('en-US')} {r.reply.requests === 1 ? 'request' : 'requests'}
          </span>
        </div>
      </div>
      <div className="rs-days-row">
        <div className="rs-days-total">
          <span className="meta">Tasks handled</span>
          <span className="num rs-mid">{r.tasks.toLocaleString('en-US')}</span>
          {r.busiest ? (
            <span className="meta">
              Busiest day {LONG_DAY(r.busiest.date)} · {r.busiest.tasks.toLocaleString('en-US')}
            </span>
          ) : null}
        </div>
        {kind === 'week' ? (
          <div
            className="rs-days"
            role="img"
            aria-label={`Tasks per day: ${r.perDay.map((d) => `${DAY(d.date)} ${d.tasks}`).join(', ')}`}
          >
            {r.perDay.map((d) => (
              <div key={d.date} className={d.tasks === r.busiest?.tasks ? 'rs-day top' : 'rs-day'}>
                <b style={{ transform: `scaleY(${d.tasks / maxDay})` }} />
                <span>{DAY(d.date)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );

  const speed = (
    <section className="panel rs-panel" aria-label="Speed wins jobs">
      <div className="rs-head">
        <h2 className="h2">Speed wins jobs</h2>
        <span className="meta">
          Win rate by how fast the first reply went out · {r.decidedCount} quotes won or lost
        </span>
      </div>
      {decided ? (
        <div className="rs-bars">
          {r.buckets.map((b, i) => (
            <div key={b.key} className="rs-bar-row">
              <span>{b.label}</span>
              <GrowBar
                value={b.rate ?? 0}
                tone={i === 0 ? 'accent' : 'muted'}
                label={`${b.label}: ${b.rate === null ? 'no quotes' : `${Math.round(b.rate * 100)}%`} (${b.won} won, ${b.lost} lost)`}
              />
              <span className="num rs-pct">{b.rate === null ? '—' : `${Math.round(b.rate * 100)}%`}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="meta" style={{ margin: 0 }}>
          No quote was won or lost in this period yet.
        </p>
      )}
      {r.callout ? <div className="rs-callout">{r.callout}</div> : null}
    </section>
  );

  const work = (
    <section className="panel rs-panel" aria-label="Where the work came from">
      <div className="rs-head">
        <h2 className="h2">Where the work came from</h2>
        <span className="meta">Tasks by crew member</span>
      </div>
      {r.tasks > 0 ? (
        <div className="rs-ring-row">
          <RingChart
            size={168}
            stroke={16}
            label={`Tasks by crew member: ${r.shares.map((s) => `${s.label} ${s.tasks}`).join(', ')}`}
            segments={r.shares.map((s, i) => ({
              value: s.tasks,
              tone: RING_TONES[i] ?? 'muted',
              label: s.label,
            }))}
          >
            <span className="num" style={{ fontSize: 24, fontWeight: 600, letterSpacing: '-0.03em' }}>
              {r.tasks.toLocaleString('en-US')}
            </span>
            <span className="meta">tasks</span>
          </RingChart>
          <div className="rs-lg">
            {r.shares.map((s, i) => (
              <div key={s.key} className="rs-lg-row">
                <i style={{ background: `var(--${RING_TONES[i] ?? 'muted'})` }} />
                <span>{s.key === 'others' ? s.label : <a href={`/app/crew/${s.key}`}>{s.label}</a>}</span>
                <b className="num">{s.tasks.toLocaleString('en-US')}</b>
                <em className="num">{s.percent}%</em>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="meta" style={{ margin: 0 }}>
          No tasks in this period yet.
        </p>
      )}
    </section>
  );

  const catches = (
    <section className="panel" aria-label="Biggest catches">
      <div className="rs-catch-head">
        <div className="rs-head">
          <h2 className="h2">Biggest catches</h2>
          <span className="meta">Money that would have left the account, or never been billed</span>
        </div>
        <a href="/app/invoices" className="lnk">
          All flagged invoices
        </a>
      </div>
      {r.catches.length === 0 && r.freeTime.length === 0 ? (
        <p className="meta rs-empty">Nothing caught in this period.</p>
      ) : (
        <div className="rs-catches">
          {r.catches.map((c, i) => (
            <a key={`${c.href}-${i}`} href={c.href} className="rs-catch">
              <span className="rs-amt">{money(c.amountMinor)}</span>
              <span className="rs-catch-main">
                <span className="rs-catch-title">{c.title ?? c.caption}</span>
                <span className="meta">{[c.party, c.ref].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="meta num">{SHORT(c.at, tz)}</span>
              <StatusDot
                tone={
                  c.status?.startsWith('Flagged') ? 'warn' : c.status?.startsWith('Suggested') ? 'info' : 'ok'
                }
              >
                {c.status}
              </StatusDot>
            </a>
          ))}
          {r.freeTime.slice(0, 3).map((a) => (
            <a key={a.id} href={`/app/shipments/${a.ref}`} className="rs-catch">
              <span className="rs-amt rs-days-left">{a.threshold === 0 ? 'Today' : `${a.threshold} d`}</span>
              <span className="rs-catch-main">
                <span className="rs-catch-title">
                  Free time warning · {a.clock === 'demurrage' ? 'collect' : 'return'}{' '}
                  <span className="mono">{a.containerNumber}</span>
                </span>
                <span className="meta">{a.ref}</span>
              </span>
              <span className="meta num">{SHORT(a.createdAt, tz)}</span>
              {/* Only what happened: the note was sent, is waiting, or the team was told. */}
              {a.approvalStatus === 'executed' ? (
                <StatusDot tone="ok">Customer told before charges start</StatusDot>
              ) : a.approvalStatus === 'pending' ? (
                <StatusDot tone="warn">Note to the customer waiting for you</StatusDot>
              ) : (
                <StatusDot tone="muted">Team warned</StatusDot>
              )}
            </a>
          ))}
        </div>
      )}
    </section>
  );

  const footer = (
    <footer className="rs-foot">
      <span className="meta">
        Every figure links to the records behind it. Money and times are measured, never estimated.
      </span>
      <div className="cluster" style={{ gap: 8 }}>
        {r.owner && hasAtLeast(user.role, 'manager') ? <SendToOwner kind={kind} name={r.owner.name} /> : null}
        <Button variant="primary" href={`/app/results/pdf?period=${kind}`} download>
          <Download size={14} strokeWidth={1.8} aria-hidden />
          Download PDF
        </Button>
      </div>
    </footer>
  );

  const desktop = (
    <>
      <header className="rs-header">
        <div className="stack" style={{ gap: 6 }}>
          <span className="meta">
            {tenant.name}
            {r.baselineRange
              ? ` · compared with ${range(r.baselineRange.from, r.baselineRange.to)}, before Marsa`
              : ''}
          </span>
          <h1 className="h1">What your crew gave back</h1>
        </div>
        <Segmented label="Period" options={periods} value={kind} />
      </header>
      {kpis}
      <div className="rs-grid">
        {speed}
        {work}
      </div>
      {catches}
      {footer}
    </>
  );

  const mobile = (
    <>
      <Segmented
        label="Period"
        options={periods.map((p) => ({
          ...p,
          label: p.value === 'all' ? 'All time' : p.label.replace(/ · .*/, ''),
        }))}
        value={kind}
        fullWidth
      />
      {kpis}
      {speed}
      {catches}
      {footer}
    </>
  );

  return (
    <AppScreen
      active="results"
      mainClassName="results"
      desktop={desktop}
      mobile={{
        title: 'Results',
        back: { href: '/app/more', label: 'Back to More' },
        tabBar: true,
        body: mobile,
      }}
    />
  );
}
