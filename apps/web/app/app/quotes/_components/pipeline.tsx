import 'server-only';
import { formatNumber } from '@marsa/core/format';
import { deltaPercent, formatDuration } from '@marsa/core/metrics';
import {
  lostSummary,
  pipelinePeriod,
  winRate,
  winRateBySpeed,
  type PipelinePeriod,
} from '@marsa/core/pipeline';
import type { Rules } from '@marsa/core/rules';
import { metrics, pipelineRepo, type TenantDb } from '@marsa/db';
import {
  ArrowLeftRight,
  Button,
  Card,
  Chip,
  CircleCheck,
  Clock,
  IconTile,
  MobileListItem,
  MobileSection,
  Segmented,
  Send,
  Stack,
  Tag,
} from '@marsa/ui';
import {
  cardView,
  deltaText,
  openColumns,
  recentlyMoved,
  speedBarWidth,
  type CardView,
  type Columns,
} from '../_lib/view';

// The Quotes pipeline (02 §2.9, Quotes mockup): the period's requests, first reply and win rate, win rate
// by reply speed, the open quotes by column with the period's won and lost. Figures come from the
// database through core `pipeline`; nothing on this screen is typed in.

/** Cards per column before "View all" (02 §2.9). */
const PER_COLUMN = 5;

export type PipelineKind = 'week' | 'month';
export type Stage = 'drafted' | 'sent' | 'followed_up' | 'won';

export interface PipelineData {
  period: PipelinePeriod;
  requests: number;
  requestsDelta: number | null;
  medianSeconds: number | null;
  baselineSeconds: number | null;
  winRate: number | null;
  winRateDelta: number | null;
  speed: ReturnType<typeof winRateBySpeed>;
  columns: Columns;
  won: { total: number; cards: CardView[] };
  lost: { total: number; summary: string | null };
}

export async function loadPipeline(
  scope: TenantDb,
  input: { kind: PipelineKind; now: Date; timeZone: string; country: string; rules: Rules },
): Promise<PipelineData> {
  const period = pipelinePeriod(input.kind, input.now, input.timeZone);
  const [open, won, figures, previousFigures, stats, previousStats] = await Promise.all([
    pipelineRepo.openQuotes(scope),
    pipelineRepo.wonIn(scope, period.current, PER_COLUMN),
    pipelineRepo.periodFigures(scope, period.current),
    pipelineRepo.periodFigures(scope, period.previous),
    metrics.quoteRequestStats(scope, period.current),
    metrics.quoteRequestStats(scope, period.previous),
  ]);
  const view = (c: pipelineRepo.PipelineCard) => cardView(c, input.now, input.timeZone, input.country);
  const rate = winRate(figures.decided);
  const previousRate = winRate(previousFigures.decided);
  const baseline = input.rules.baseline.metrics.medianFirstReplySeconds;
  return {
    period,
    requests: stats.requests,
    requestsDelta: previousStats.requests > 0 ? deltaPercent(stats.requests, previousStats.requests) : null,
    medianSeconds: stats.medianFirstReplySeconds,
    baselineSeconds: typeof baseline === 'number' ? baseline : null,
    winRate: rate,
    winRateDelta: rate !== null && previousRate !== null ? rate - previousRate : null,
    speed: winRateBySpeed(figures.decided),
    columns: openColumns(open.map(view)),
    won: { total: won.total, cards: won.latest.map(view) },
    lost: { total: figures.lostReasons.length, summary: lostSummary(figures.lostReasons) },
  };
}

const periodWord = (data: PipelineData) => (data.period.kind === 'week' ? 'this week' : 'this month');

function periodSwitch(data: PipelineData) {
  return (
    <Segmented
      label="Period"
      value={data.period.kind}
      options={[
        { value: 'week', label: 'Week', href: '/app/quotes?period=week' },
        {
          value: 'month',
          label: data.period.kind === 'month' ? data.period.label : 'Month',
          href: '/app/quotes',
        },
      ]}
    />
  );
}

function Delta({ text, value }: { text: string | null; value: number | null }) {
  if (!text) return null;
  return <span className={value !== null && value < 0 ? 'm-delta-down' : 'm-delta-up'}>{text}</span>;
}

function SpeedBars({ data }: { data: PipelineData }) {
  return (
    <div className="qp-speed">
      {data.speed.map((band, i) => (
        <div key={band.key} className="qp-speed-row">
          <span>{band.label}</span>
          <div
            className="m-track m-track--thin"
            role="img"
            aria-label={
              band.percent === null ? `${band.label}: not enough data` : `${band.label}: ${band.percent}% won`
            }
          >
            <div
              className={`m-fill${i === 1 ? ' qp-fill-2' : i === 2 ? ' qp-fill-3' : ''}`}
              style={{ width: `${speedBarWidth(band.percent)}%` }}
            />
          </div>
          {band.percent === null ? (
            <span className="qp-nodata">Not enough data</span>
          ) : (
            <span className="m-num">{band.percent}%</span>
          )}
        </div>
      ))}
    </div>
  );
}

const TONE_CLASS = { accent: 'is-accent', ok: 'is-ok', warn: 'is-warn', muted: '' } as const;

function QuoteCard({ card }: { card: CardView }) {
  return (
    <a
      className={`m-inset qp-card${card.state.tone === 'accent' && card.column === 'drafted' ? ' is-on' : ''}`}
      href={card.href}
    >
      <span className={`m-meta ${TONE_CLASS[card.state.tone]}`}>{card.state.label}</span>
      <span className="qp-name">{card.title}</span>
      <span className="qp-line">{card.lane}</span>
      {/* Followed-up cards say how long the customer has been quiet instead of the amount (mockup). */}
      {card.amount && card.column !== 'followed_up' ? (
        <span className="m-num qp-amount">{card.amount}</span>
      ) : null}
      {card.detail ? <span className="qp-line">{card.detail}</span> : null}
      <span className="m-sr"> · {card.number}</span>
    </a>
  );
}

function Column({
  title,
  count,
  tone,
  cards,
  allHref,
  children,
}: {
  title: string;
  count: number;
  tone: 'accent' | 'muted' | 'ok';
  cards: CardView[];
  allHref: string;
  children?: React.ReactNode;
}) {
  const shown = cards.slice(0, PER_COLUMN);
  return (
    <Card as="section" aria-label={title} className="qp-col" padded={false}>
      <div className="m-head">
        <h2 className="m-h3">{title}</h2>
        <Chip tone={tone}>{formatNumber(count)}</Chip>
      </div>
      {shown.map((c) => (
        <QuoteCard key={c.id} card={c} />
      ))}
      {shown.length === 0 && !children ? <span className="m-meta qp-more">Nothing here</span> : null}
      {children}
      {count > shown.length ? (
        <a className="qp-more" href={allHref}>
          View all {formatNumber(count)}
        </a>
      ) : null}
    </Card>
  );
}

function LostCard({ data, mobile }: { data: PipelineData; mobile?: boolean }) {
  if (data.lost.total === 0) return null;
  const head = `Lost · ${formatNumber(data.lost.total)} ${periodWord(data)}`;
  if (mobile) {
    return (
      <a className="m-inset qp-card" href="/app/quotes/all?filter=lost">
        <span className="qp-line">
          {head}.{data.lost.summary ? ` ${data.lost.summary}.` : ''}
        </span>
      </a>
    );
  }
  return (
    <a className="m-inset qp-card" href="/app/quotes/all?filter=lost">
      <span className="m-meta">{head}</span>
      {data.lost.summary ? <span className="qp-line">{data.lost.summary}</span> : null}
    </a>
  );
}

export function DesktopPipeline({ data }: { data: PipelineData }) {
  const { columns } = data;
  return (
    <>
      <div className="m-head" style={{ alignItems: 'flex-end' }}>
        <Stack gap={6}>
          <span className="m-eyebrow">Quotes · Pricing Officer, Procurement Officer, Sales Coordinator</span>
          <h1 className="m-h1">Quote pipeline</h1>
          <p className="m-sub">
            From request to booking. Every quote is followed up until it&rsquo;s won or lost.
          </p>
        </Stack>
        <div className="m-cluster" style={{ gap: 10 }}>
          <a href="/app/quotes/all" style={{ fontSize: 13, fontWeight: 700 }}>
            All quotes
          </a>
          {periodSwitch(data)}
          <Button href="/app/quotes/new" variant="primary" size="lg">
            New quote
          </Button>
        </div>
      </div>
      <section aria-label={data.period.label} className="qp-grid">
        <Card className="m-stat">
          <span className="m-stat-label">Requests received</span>
          <span className="m-stat-value">{formatNumber(data.requests)}</span>
          <Delta
            text={deltaText(data.requestsDelta, '%', data.period.previousLabel)}
            value={data.requestsDelta}
          />
        </Card>
        <Card className="m-stat">
          <span className="m-stat-label">Median first reply</span>
          <span className="m-stat-value">
            {data.medianSeconds === null ? 'No replies yet' : formatDuration(data.medianSeconds)}
          </span>
          {data.baselineSeconds !== null ? (
            <span className="m-delta-up">was {formatDuration(data.baselineSeconds)} before Marsa</span>
          ) : null}
        </Card>
        <Card className="m-stat">
          <span className="m-stat-label">Win rate</span>
          <span className="m-stat-value">{data.winRate === null ? 'None decided' : `${data.winRate}%`}</span>
          <Delta
            text={deltaText(data.winRateDelta, ' points', data.period.previousLabel)}
            value={data.winRateDelta}
          />
        </Card>
        <Card className="m-stack" style={{ gap: 12 }}>
          <span className="m-stat-label">Win rate by reply speed</span>
          <SpeedBars data={data} />
        </Card>
      </section>
      <div className="qp-board" role="region" aria-label="Pipeline">
        <Column
          title="Drafted"
          count={columns.drafted.length}
          tone="accent"
          cards={columns.drafted}
          allHref="/app/quotes/all?filter=drafted"
        />
        <Column
          title="Sent"
          count={columns.sent.length}
          tone="muted"
          cards={columns.sent}
          allHref="/app/quotes/all?filter=sent"
        />
        <Column
          title="Followed up"
          count={columns.followedUp.length}
          tone="muted"
          cards={columns.followedUp}
          allHref="/app/quotes/all?filter=sent"
        />
        <Column
          title="Won"
          count={data.won.total}
          tone="ok"
          cards={data.won.cards}
          allHref="/app/quotes/all?filter=won"
        >
          <LostCard data={data} />
        </Column>
      </div>
    </>
  );
}

const STAGES: Array<{ key: Stage; label: string }> = [
  { key: 'drafted', label: 'Drafted' },
  { key: 'sent', label: 'Sent' },
  { key: 'followed_up', label: 'Followed up' },
  { key: 'won', label: 'Won' },
];

function stageCards(data: PipelineData, stage: Stage): CardView[] {
  if (stage === 'drafted') return data.columns.drafted;
  if (stage === 'sent') return data.columns.sent;
  if (stage === 'followed_up') return data.columns.followedUp;
  return data.won.cards;
}

function stageCount(data: PipelineData, stage: Stage): number {
  return stage === 'won' ? data.won.total : stageCards(data, stage).length;
}

function StageTile({ card }: { card: CardView }) {
  const Glyph =
    card.column === 'won'
      ? CircleCheck
      : card.state.label === 'Waiting for partner rates'
        ? ArrowLeftRight
        : card.column === 'drafted'
          ? Tag
          : card.column === 'followed_up'
            ? Clock
            : Send;
  return (
    <IconTile tone={card.state.tone === 'accent' ? 'accent' : card.column === 'won' ? 'ok' : 'muted'}>
      <Glyph size={17} strokeWidth={1.8} />
    </IconTile>
  );
}

const chipTone = (card: CardView) =>
  card.state.tone === 'accent'
    ? 'accent'
    : card.state.tone === 'ok'
      ? 'ok'
      : card.state.tone === 'warn'
        ? 'warn'
        : card.column === 'followed_up'
          ? 'info'
          : 'muted';

export function MobilePipeline({ data, stage }: { data: PipelineData; stage: Stage }) {
  const cards = stageCards(data, stage).slice(0, PER_COLUMN);
  const moved = recentlyMoved(data.columns, data.won.cards, PER_COLUMN).filter(
    (c) => !cards.some((s) => s.id === c.id),
  );
  const self = (s: Stage) =>
    `/app/quotes?${new URLSearchParams({
      ...(data.period.kind === 'week' ? { period: 'week' } : {}),
      ...(s === 'drafted' ? {} : { stage: s }),
    }).toString()}`.replace(/\?$/, '');
  const short = data.period.kind === 'month' ? data.period.previousLabel.slice(0, 4) : 'last week';
  return (
    <>
      <h1 className="m-sr">Quote pipeline</h1>
      <p className="mm-sub" style={{ marginTop: -4 }}>
        From request to booking. Every quote is followed up until it&rsquo;s won or lost.
      </p>
      <section aria-label={data.period.label} className="m-stack" style={{ gap: 10 }}>
        <div className="mm-card mm-card--glow m-stack" style={{ gap: 12 }}>
          <div className="mm-sechead">
            <span className="mm-stat-label" style={{ color: 'var(--text-2)' }}>
              Median first reply, {data.period.kind === 'month' ? data.period.label : 'this week'}
            </span>
            {data.baselineSeconds !== null ? (
              <span className="m-delta-up">was {formatDuration(data.baselineSeconds)}</span>
            ) : null}
          </div>
          <span
            className="m-num"
            style={{ fontSize: 44, fontWeight: 600, letterSpacing: '-0.035em', lineHeight: 1 }}
          >
            {data.medianSeconds === null ? 'No replies yet' : formatDuration(data.medianSeconds)}
          </span>
          <div className="m-stack" style={{ gap: 8 }}>
            <span className="mm-label">Win rate by reply speed</span>
            <SpeedBars data={data} />
          </div>
        </div>
        <div className="mm-grid2">
          <div className="mm-stat">
            <span className="mm-stat-label">Requests</span>
            <span className="mm-stat-value">{formatNumber(data.requests)}</span>
            <Delta text={deltaText(data.requestsDelta, '%', short)} value={data.requestsDelta} />
          </div>
          <div className="mm-stat">
            <span className="mm-stat-label">Win rate</span>
            <span className="mm-stat-value">{data.winRate === null ? '–' : `${data.winRate}%`}</span>
            <Delta text={deltaText(data.winRateDelta, ' points', short)} value={data.winRateDelta} />
          </div>
        </div>
      </section>
      <nav className="mm-scroll" aria-label="Pipeline stage">
        {STAGES.map((s) => (
          <a
            key={s.key}
            className={s.key === stage ? 'mm-filter is-on' : 'mm-filter'}
            href={self(s.key)}
            aria-current={s.key === stage ? 'true' : undefined}
          >
            {s.label} <b>{formatNumber(stageCount(data, s.key))}</b>
          </a>
        ))}
        <a className="mm-filter" href="/app/quotes/all?filter=lost">
          Lost <b>{formatNumber(data.lost.total)}</b>
        </a>
      </nav>
      <section className="mm-section" aria-label="Quotes">
        <div className="mm-list">
          {cards.map((c) => (
            <MobileListItem
              key={c.id}
              href={c.href}
              selected={c.state.tone === 'accent' && c.column === 'drafted'}
              tile={<StageTile card={c} />}
              meta={c.state.label}
              metaAccent={c.state.tone === 'accent'}
              title={c.title}
              amount={c.amount}
              desc={[c.lane, c.detail].filter(Boolean).join(' · ')}
            />
          ))}
          {cards.length === 0 ? <span className="mm-desc">Nothing here right now.</span> : null}
        </div>
        {stageCount(data, stage) > cards.length ? (
          <a
            className="mm-seclink"
            href={`/app/quotes/all?filter=${stage === 'followed_up' ? 'sent' : stage}`}
          >
            View all {formatNumber(stageCount(data, stage))}
          </a>
        ) : null}
      </section>
      {moved.length > 0 ? (
        <MobileSection title="Recently moved">
          <div className="mm-list">
            {moved.map((c) => (
              // The mockup's "Recently moved" rows: state chip and amount on top, then the customer.
              <a key={c.id} className="mm-item" href={c.href}>
                <div className="mm-item-main">
                  <div className="mm-item-top">
                    <Chip tone={chipTone(c)} dot={c.column === 'won'}>
                      {c.state.label}
                    </Chip>
                    {c.amount && c.column !== 'followed_up' ? (
                      <span className="mm-amount">{c.amount}</span>
                    ) : null}
                  </div>
                  <span className="mm-title" style={{ marginTop: 4 }}>
                    {c.title}
                  </span>
                  <span className="mm-desc">
                    {[c.lane, c.detail?.toLowerCase()].filter(Boolean).join(' · ')}
                  </span>
                </div>
              </a>
            ))}
          </div>
          <LostCard data={data} mobile />
        </MobileSection>
      ) : (
        <LostCard data={data} mobile />
      )}
    </>
  );
}
