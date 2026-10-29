'use client';

import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import { isStalled, laneProgress } from '@marsa/core/live';
import { CountUp, cx } from '@marsa/ui';
import { useEffect, useState } from 'react';
import type { CrewCard } from './load';
import { useHomeLive } from './home-live';

// Home's live pieces (FEATURES-WOW §7, design/screens/Main): money protected with its chips and caption,
// the crew cards and "Just finished". Each reads the paced state from HomeLive.

const CHIPS = [
  { kind: 'overcharge', label: 'Overcharges caught', color: 'var(--accent)' },
  { kind: 'unbilled', label: 'Not billed to customers', color: 'var(--info)' },
  { kind: 'free_time', label: 'Free-time fees avoided', color: 'var(--ok)' },
] as const;

const CREW_TITLES = Object.values(CREW).map((c) => c.title);

/** Money protected today: counts up when a catch arrives (paced, never with another change). */
export function MoneyFigure({ currency }: { currency: string }) {
  const { money } = useHomeLive();
  return (
    <>
      <small className="hm-cur">{currency}</small>
      <CountUp
        value={money.today}
        format={{
          kind: 'custom',
          format: (n) => formatMoney(Math.round(n), currency).replace(`${currency} `, ''),
        }}
      />
    </>
  );
}

export function MoneyMonth({ currency }: { currency: string }) {
  const { money } = useHomeLive();
  return <>{formatMoney(money.month, currency)} this month</>;
}

/** What today's figure is the sum of, by kind. */
export function MoneyChips({ currency }: { currency: string }) {
  const { money } = useHomeLive();
  return (
    <div className="hm-mchips" role="group" aria-label="Money protected today by kind">
      {CHIPS.map((c) => (
        <span key={c.kind} className="hm-mchip">
          <i style={{ background: c.color }} />
          {c.label}
          <b>{formatMoney(money.byKind[c.kind], currency)}</b>
        </span>
      ))}
    </div>
  );
}

/** One caption for the latest catch, linked to its invoice or shipment; it changes with the figure. */
export function MoneyCaption({ currency, phone = false }: { currency: string; phone?: boolean }) {
  const { money } = useHomeLive();
  const caption = money.caption;
  const who = caption ? CREW_TITLES.find((t) => caption.text.startsWith(`${t} `)) : undefined;
  // One live region that stays mounted, so a new caption is announced; its content changes inside it.
  return (
    <div className="hm-capwrap" aria-live="polite">
      {caption ? (
        <a
          key={caption.key}
          href={caption.href}
          className={cx(phone ? 'hm-pcap' : 'hm-mcap', caption.key !== 'first' && 'fade-up')}
        >
          <b>+{formatMoney(caption.amountMinor, currency)}</b>
          <span>
            {who ? (
              <>
                <strong>{who}</strong>
                {caption.text.slice(who.length)}
              </>
            ) : (
              caption.text
            )}
          </span>
        </a>
      ) : phone ? null : (
        <p className="hm-mcap quiet" style={{ margin: 0 }}>
          Nothing caught yet today
        </p>
      )}
    </div>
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
