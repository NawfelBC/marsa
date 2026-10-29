'use client';

import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import { isStalled, laneProgress } from '@marsa/core/live';
import { Button, CountUp, cx } from '@marsa/ui';
import { useEffect, useState } from 'react';
import type { CrewCard, HomeShipmentDot } from './load';
import { useHomeLive } from './home-live';

// Home's live pieces (FEATURES-WOW §7, design/screens/Main): the shipment dots with their card, the money
// tile, the crew cards and "Just finished". Each reads the paced state from HomeLive.

const TONE_VAR = {
  crit: 'var(--crit)',
  warn: 'var(--warn)',
  info: 'var(--info)',
  accent: 'var(--info)',
} as const;

/** One dot per active shipment; the ones needing attention are lit, pulse and open their card. */
export function ShipmentDots({
  dots,
  attention,
  phone = false,
}: {
  dots: HomeShipmentDot[];
  attention: number;
  phone?: boolean;
}) {
  const problems = dots.filter((d) => d.tone);
  const [sel, setSel] = useState(0);
  const chosen = problems[sel] ?? null;
  return (
    <>
      <div
        className={phone ? 'hm-pdots' : 'hm-dots'}
        role="group"
        aria-label={`${dots.length} active shipments, ${attention} need attention`}
      >
        {dots.map((d) => {
          const i = problems.indexOf(d);
          return d.tone ? (
            <button
              key={d.id}
              type="button"
              className={cx('hm-dt', d.tone, chosen?.id === d.id && 'sel')}
              aria-label={`${d.ref}: ${d.issue}`}
              aria-pressed={chosen?.id === d.id}
              title={`${d.ref} · ${d.issue}`}
              onClick={() => setSel(i)}
              onMouseEnter={() => setSel(i)}
            />
          ) : (
            <span key={d.id} className={cx('hm-dt', d.arriving && 'a')} aria-hidden="true" />
          );
        })}
      </div>
      {phone ? (
        problems.length > 0 ? (
          <>
            <div className="hm-pchips" role="group" aria-label="Shipments that need attention">
              {problems.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  className={cx('hm-pchip', i === sel && 'on')}
                  aria-pressed={i === sel}
                  onClick={() => setSel(i)}
                >
                  <i style={{ background: TONE_VAR[p.tone!] }} />
                  {p.ref.replace(/^[A-Z]+-/, '')}
                </button>
              ))}
            </div>
            {chosen ? (
              <p className="hm-piss">
                <a href={`/app/shipments/${chosen.ref}`}>
                  <b className={`hm-iss-${chosen.tone}`}>{chosen.issue}</b>
                </a>{' '}
                · {chosen.route}
              </p>
            ) : null}
          </>
        ) : null
      ) : (
        <>
          <div className="hm-dlegend">
            <span>
              <i style={{ background: 'var(--warn)' }} />
              Needs attention
            </span>
            <span>
              <i style={{ background: 'var(--dot-2)' }} />
              Arriving this week
            </span>
            <span>
              <i style={{ background: 'var(--dot)' }} />
              On track
            </span>
            {problems.length > 0 ? (
              <span style={{ marginLeft: 'auto' }} className="num">
                {sel + 1} of {problems.length}
              </span>
            ) : null}
          </div>
          {chosen ? (
            <div className="hm-scard" aria-live="polite">
              <span className="hm-sdot" style={{ background: TONE_VAR[chosen.tone!] }} />
              <span className="hm-s1">
                <b>{chosen.ref}</b>
                <span style={{ fontSize: 13, color: 'var(--text-2)' }}>{chosen.route}</span>
              </span>
              <span className="hm-s3">
                <Button size="sm" href={`/app/shipments/${chosen.ref}`}>
                  Open shipment
                </Button>
              </span>
              <span className="hm-s2">
                <span className={`hm-iss-${chosen.tone}`}>{chosen.issue}</span> · {chosen.who}
              </span>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

const BREAKDOWN = [
  { kind: 'overcharge', label: 'Overcharges caught on supplier invoices', color: 'var(--accent)' },
  { kind: 'unbilled', label: 'Charges found that weren’t billed to customers', color: 'var(--info)' },
] as const;

/** Money protected: today counts up as a catch arrives, with one caption at a time. */
export function MoneyTile({
  currency,
  daily,
  freeTimeWarnings,
  firstDayLabel,
  phone = false,
}: {
  currency: string;
  daily: number[];
  freeTimeWarnings: number;
  firstDayLabel: string;
  phone?: boolean;
}) {
  const { money } = useHomeLive();
  const amount = (minor: number) => formatMoney(minor, currency).replace(`${currency} `, '');
  const max = Math.max(...daily.slice(0, -1), money.today, 1);
  const bmax = Math.max(money.byKind.overcharge, money.byKind.unbilled, 1);
  const caption = money.caption;
  return (
    <>
      <div className={phone ? 'hm-pbig' : 'hm-tbig'}>
        <span className="hm-cur">{currency}</span>
        <CountUp value={money.today} format={{ kind: 'custom', format: (n) => amount(Math.round(n)) }} />
      </div>
      <p className={phone ? 'psub meta' : 'hm-tsub'}>
        {formatMoney(money.month, currency)} this month
        {money.today === 0 ? ' · nothing caught yet today' : ''}
      </p>
      {caption ? (
        <a key={caption.key} href={caption.href} className={cx(phone ? 'hm-pcap' : 'hm-mcap', 'fade-up')}>
          <b>+{formatMoney(caption.amountMinor, currency)}</b>
          <span>{caption.text}</span>
        </a>
      ) : null}
      {phone ? null : (
        <>
          <div className="hm-spark" aria-hidden="true">
            {daily.map((v, i) => {
              const value = i === daily.length - 1 ? money.today : v;
              return (
                <i
                  key={i}
                  className={cx(i === daily.length - 1 && 'now', value === 0 && 'zero')}
                  style={{ transform: `scaleY(${Math.max(value / max, 0.05)})` }}
                />
              );
            })}
          </div>
          <div className="hm-sparkl">
            <span>{firstDayLabel}</span>
            <span>Today</span>
          </div>
          <div className="hm-brk">
            {BREAKDOWN.map((b) => (
              <div key={b.kind} className="hm-br">
                <span>{b.label}</span>
                <b>{formatMoney(money.byKind[b.kind], currency)}</b>
                <span className="hm-bb">
                  <span
                    style={{ background: b.color, transform: `scaleX(${money.byKind[b.kind] / bmax})` }}
                  />
                </span>
              </div>
            ))}
            <div className="hm-br mut">
              <span>
                Free-time fees avoided
                {freeTimeWarnings > 0
                  ? ` · ${freeTimeWarnings} ${freeTimeWarnings === 1 ? 'warning' : 'warnings'} out`
                  : ''}
              </span>
              <b>{formatMoney(money.byKind.free_time, currency)}</b>
              <span className="hm-bb">
                <span style={{ transform: 'scaleX(0)' }} />
              </span>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** "for 2 min": refreshed every 30 s from the real start time. */
function useMinutesSince(iso: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!iso) return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [iso]);
  return iso ? Math.max(1, Math.round((now - Date.parse(iso)) / 60_000)) : null;
}

function cardState(
  c: CrewCard,
  task: ReturnType<typeof useHomeLive>['tasks'] extends Map<CrewRoleKey, infer T> ? T : never,
) {
  if (c.need > 0) return 'need' as const;
  if (task && task.status === 'working' && !isStalled(task, new Date())) return 'work' as const;
  return 'idle' as const;
}

const clockTime = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(new Date(iso));

function Card({ c, tz, phone }: { c: CrewCard; tz: string; phone: boolean }) {
  const { tasks, changed } = useHomeLive();
  const task = tasks.get(c.roleKey) ?? null;
  const state = cardState(c, task);
  const minutes = useMinutesSince(state === 'work' ? task!.startedAt : null);
  const line =
    state === 'need'
      ? c.needLine
      : state === 'work'
        ? task!.title
        : task
          ? `Last: ${task.summary ? `${task.title} · ${task.summary}` : task.title}`
          : c.scheduled
            ? 'Works on its schedule'
            : 'Nothing yet today';
  const chip =
    state === 'need' ? `Needs you${c.need > 1 ? ` · ${c.need}` : ''}` : state === 'work' ? 'Working' : 'Idle';
  const href = state === 'need' ? c.needHref! : (task?.href ?? `/app/crew/${c.roleKey}`);
  const highlight = changed === c.roleKey;
  if (phone)
    return (
      <a
        href={href}
        className={cx('hm-pr', state, highlight && 'just-changed')}
        key={task?.taskId ?? c.roleKey}
      >
        <span className="hm-av">{c.initials}</span>
        <span className="tx">
          <span className="nm">{c.name}</span>
          <span className="ln">{line}</span>
        </span>
        <span className={cx('hm-chip', state)}>
          <i />
          {chip}
        </span>
      </a>
    );
  return (
    <a
      href={href}
      className={cx('hm-cm', state, highlight && 'just-changed')}
      key={task?.taskId ?? c.roleKey}
    >
      <span className="hm-cm-top">
        <span className="hm-av">{c.initials}</span>
        <span className="hm-nm">{c.name}</span>
      </span>
      <span className="hm-ln">{line}</span>
      <span className="hm-foot">
        <span className={cx('hm-chip', state)}>
          <i />
          {chip}
        </span>
        {state === 'work' ? (
          <span className="hm-pbar" aria-hidden="true">
            <span style={{ transform: `scaleX(${laneProgress(task)})` }} />
          </span>
        ) : null}
        <span className="meta">
          {state === 'need'
            ? 'Review'
            : state === 'work'
              ? `for ${minutes} min`
              : task?.finishedAt
                ? `since ${clockTime(task.finishedAt, tz)}`
                : ''}
        </span>
      </span>
    </a>
  );
}

export function CrewCards({
  cards,
  tz,
  phone = false,
  limit,
}: {
  cards: CrewCard[];
  tz: string;
  phone?: boolean;
  limit?: number;
}) {
  const shown = limit ? cards.slice(0, limit) : cards;
  return phone ? (
    <div className="group">
      {shown.map((c) => (
        <Card key={c.roleKey} c={c} tz={tz} phone />
      ))}
      {limit && cards.length > limit ? (
        <a
          href="/app/crew"
          className="hm-more meta"
          style={{
            display: 'flex',
            justifyContent: 'center',
            height: 34,
            alignItems: 'center',
            borderTop: '1px solid var(--line)',
          }}
        >
          {cards.length - limit} more
          {cards.slice(limit).some((c) => c.need > 0)
            ? ` · ${cards.slice(limit).filter((c) => c.need > 0).length} need you`
            : ''}
        </a>
      ) : null}
    </div>
  ) : (
    <div className="hm-crew">
      {shown.map((c) => (
        <Card key={c.roleKey} c={c} tz={tz} phone={false} />
      ))}
    </div>
  );
}

export function CrewMeta({ cards }: { cards: CrewCard[] }) {
  const { tasks } = useHomeLive();
  const need = cards.filter((c) => c.need > 0).length;
  const working = cards.filter(
    (c) => c.need === 0 && cardState(c, tasks.get(c.roleKey) ?? null) === 'work',
  ).length;
  return (
    <span className="meta">
      {need} need you · {working} working
    </span>
  );
}

export function JustFinished({ tz }: { tz: string }) {
  const { finished } = useHomeLive();
  if (finished.length === 0)
    return (
      <div className="panel">
        <p className="hm-jf meta" style={{ margin: 0 }}>
          Nothing finished yet today.
        </p>
      </div>
    );
  return (
    <div className="panel" style={{ overflow: 'hidden' }}>
      {finished.map((f) => (
        <div key={f.key} className={cx('hm-jf', f.fresh && 'slide-in just-changed')}>
          <span className="t">{clockTime(f.at, tz)}</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <strong>{CREW[f.roleKey].title}</strong> {f.href ? <a href={f.href}>{f.title}</a> : f.title}
            {f.summary ? ` · ${f.summary}` : ''}
          </span>
        </div>
      ))}
    </div>
  );
}

export function TasksToday() {
  const { tasksToday } = useHomeLive();
  return <span className="meta num">{tasksToday.toLocaleString('en-US')} tasks today</span>;
}
