'use client';

import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import {
  elapsedLabel,
  elapsedSeconds,
  isStalled,
  laneProgress,
  laneStatus,
  reduceLane,
  type CrewEvent,
  type Lane,
  type LaneTask,
} from '@marsa/core/live';
import { formatDuration } from '@marsa/core/metrics';
import { CountUp, cx, Notice, Shimmer, Ticker, usePacer } from '@marsa/ui';
import { Check, WifiOff } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useCrewEvents, useLiveStatus } from '../_components/live';
import type { LiveData } from './load';

// Crew at work, live (FEATURES-WOW §1, design/screens/CrewLive, PhoneCrewLive). The lanes show each crew
// member's real steps in their real order, only slowed down: a lane advances at most one step every
// 3 s, and two changes anywhere are at least 0.5 s apart, so 13 lanes at 5 events a second still read
// calmly. Nothing here moves on a timer of its own.

const STATE_WORD = {
  working: 'Working',
  waiting: 'Waiting for you',
  idle: 'Done',
  scheduled: 'Scheduled',
} as const;

const clock = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(new Date(iso));

type Finished = LiveData['finished'][number];

export function LiveBoard({
  data,
  tz,
  variant,
  waiting: waitingRail,
}: {
  data: LiveData;
  tz: string;
  variant: 'desktop' | 'phone';
  waiting?: ReactNode;
}) {
  const [lanes, setLanes] = useState<Map<CrewRoleKey, LaneTask | null>>(
    () => new Map(data.lanes.map((l) => [l.roleKey, l.task])),
  );
  const [changed, setChanged] = useState<CrewRoleKey | null>(null);
  const [counters, setCounters] = useState(data.counters);
  const [finished, setFinished] = useState<Finished[]>(data.finished);
  const [now, setNow] = useState(() => new Date());
  const { status, trace } = useLiveStatus();
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);

  const pacer = usePacer<CrewEvent>({
    globalGapMs: 500,
    channelGapMs: 3000,
    maxQueue: 10,
    // A lane far behind skips to its newest task's start: never faster, never reordered.
    collapse: (q) => {
      const lastStart = q.map((e) => e.type).lastIndexOf('task.started');
      return lastStart > 0 ? q.slice(lastStart) : q.slice(-6);
    },
    onShow: (_c, e) => {
      if (!('taskId' in e)) return;
      setLanes((prev) => {
        const next = new Map(prev);
        const lane: Lane = { roleKey: e.roleKey, task: prev.get(e.roleKey) ?? null };
        next.set(e.roleKey, reduceLane(lane, e).task);
        return next;
      });
      setChanged(e.roleKey);
      if (e.type === 'task.done' || e.type === 'task.waiting_approval')
        setFinished((f) =>
          [
            {
              taskId: e.taskId,
              roleKey: e.roleKey,
              kind: e.kind ?? '',
              title: e.title,
              summary: e.summary,
              href: e.href,
              status: e.type === 'task.done' ? ('done' as const) : ('waiting_approval' as const),
              finishedAt: e.at,
            },
            ...f,
          ].slice(0, 12),
        );
    },
  });

  useCrewEvents((e) => {
    if (e.type === 'counter') {
      setCounters((c) => ({
        ...c,
        tasks: c.tasks + (e.deltas.tasks ?? 0),
        emails: c.emails + (e.deltas.emails ?? 0),
        documents: c.documents + (e.deltas.documents ?? 0),
      }));
      return;
    }
    if (e.type === 'catch') {
      if (e.kind === 'overcharge')
        setCounters((c) => ({ ...c, flaggedMinor: c.flaggedMinor + e.amountMinor }));
      return;
    }
    if (e.type === 'inbound' || !e.roleKey) return;
    if (lanes.has(e.roleKey)) pacer.push(`lane:${e.roleKey}`, e);
  });

  const states = data.lanes.map((l) => {
    const task = lanes.get(l.roleKey) ?? null;
    return {
      ...l,
      task,
      state: task && isStalled(task, now) ? 'idle' : laneStatus({ roleKey: l.roleKey, task }, false, now),
    };
  });
  const working = states.filter((s) => s.state === 'working').length;
  const waiting = states.filter((s) => s.state === 'waiting').length;
  const recent = finished.filter((f) => now.getTime() - Date.parse(f.finishedAt) < 3_600_000);
  const quiet = working === 0;

  const offline =
    status === 'reconnecting' ? (
      <Notice
        icon={<WifiOff size={15} strokeWidth={1.8} aria-hidden />}
        tone="warn"
        title="Live updates paused — reconnecting"
        {...(trace ? { traceCode: trace } : {})}
      />
    ) : null;

  const counterRow = (
    <div className="lv-ctrs">
      <div className="lv-ctr">
        <b>
          <CountUp value={counters.tasks} />
        </b>
        <span>tasks since {data.workdayStart}</span>
      </div>
      <div className="lv-ctr">
        <b>
          <CountUp value={counters.emails} />
        </b>
        <span>emails read and linked</span>
      </div>
      <div className="lv-ctr">
        <b>
          <CountUp value={counters.documents} />
        </b>
        <span>documents checked</span>
      </div>
      <div className="lv-ctr">
        <b className="c-accent">{formatMoney(counters.flaggedMinor, data.currency)}</b>
        <span>flagged before payment</span>
      </div>
      {counters.medianReplySeconds !== null ? (
        <div className="lv-ctr">
          <b>{formatDuration(counters.medianReplySeconds)}</b>
          <span>median first reply to a quote</span>
        </div>
      ) : null}
    </div>
  );

  const lane = (s: (typeof states)[number]) => {
    const t = s.task;
    const steps = t?.steps ?? [];
    const active = s.state === 'working' ? steps.at(-1)?.seq : undefined;
    const pct = s.state === 'working' ? laneProgress(t) : t ? 1 : 0;
    const elapsed =
      t && t.finishedAt
        ? elapsedLabel(elapsedSeconds(t.startedAt, t.finishedAt))
        : t
          ? elapsedLabel(Math.max(0, Math.round((now.getTime() - Date.parse(t.startedAt)) / 1000)))
          : '';
    return (
      <article
        key={s.roleKey}
        className={cx('lv-lane', `is-${s.state}`, changed === s.roleKey && 'just-changed')}
        aria-label={`${s.name}: ${t || s.state !== 'idle' ? STATE_WORD[s.state as keyof typeof STATE_WORD] : 'no task yet today'}`}
      >
        <div className="lv-lane-top">
          <span className="lv-ico" aria-hidden="true">
            {s.name
              .split(' ')
              .map((w) => w[0])
              .join('')
              .slice(0, 2)}
          </span>
          <div className="lv-lane-name">
            <span>{s.name}</span>
            <span className="meta">{t?.title ?? 'No task yet today'}</span>
          </div>
          <div className="lv-lane-state">
            {/* "Done" only after a task: a lane with nothing recorded today claims nothing. */}
            {t || s.state !== 'idle' ? (
              <span className={cx('lv-pill', s.state)}>
                <i />
                {STATE_WORD[s.state as keyof typeof STATE_WORD]}
              </span>
            ) : null}
            {elapsed ? <span className="mono meta">{elapsed}</span> : null}
          </div>
        </div>
        {variant === 'desktop' ? (
          <ol className="lv-steps">
            {steps.map((st) => (
              <li key={st.seq} className={cx('lv-step', st.seq === active ? 'active' : 'done', 'fade-up')}>
                <span className="lv-mk" aria-hidden="true">
                  {st.seq === active ? <span className="lv-spin" /> : <Check size={13} strokeWidth={2.2} />}
                </span>
                <span>{st.seq === active ? <Shimmer>{st.label}</Shimmer> : st.label}</span>
              </li>
            ))}
            {t && t.status !== 'working' && t.summary ? (
              <li className={cx('lv-step', t.status === 'waiting' ? 'need' : 'done')}>
                <span className="lv-mk" aria-hidden="true">
                  <Check size={13} strokeWidth={2.2} />
                </span>
                <span>{t.summary}</span>
              </li>
            ) : null}
          </ol>
        ) : (
          <p className="lv-now meta">
            {s.state === 'working' ? (steps.at(-1)?.label ?? 'Starting') : (t?.summary ?? '')}
          </p>
        )}
        <div className="lv-bar" aria-hidden="true">
          <b className={s.state === 'working' ? undefined : 'ok'} style={{ transform: `scaleX(${pct})` }} />
        </div>
        <div className="lv-lane-foot">
          <span className="meta">
            {s.tasksToday} {s.tasksToday === 1 ? 'task' : 'tasks'} today
            {s.state === 'idle' && t?.finishedAt ? ` · last finished ${clock(t.finishedAt, tz)}` : ''}
          </span>
          {s.state === 'waiting' && t?.href ? (
            <a href={t.href} className="lnk">
              Review →
            </a>
          ) : null}
        </div>
      </article>
    );
  };

  const ticker =
    recent.length > 0 ? (
      <Ticker label="Just finished" seconds={Math.max(60, recent.length * 12)}>
        {recent.map((f) => (
          <span key={f.taskId} className="lv-tick">
            <i />
            <span className="mono meta">{clock(f.finishedAt, tz)}</span>
            <b>{CREW[f.roleKey].title}</b>
            {f.href ? <a href={f.href}>{f.title}</a> : <span>{f.title}</span>}
          </span>
        ))}
      </Ticker>
    ) : null;

  const max = Math.max(1, ...data.lastHour);
  return (
    <>
      {offline}
      {variant === 'desktop' ? counterRow : null}
      {variant === 'desktop' ? ticker : null}
      {quiet && data.lastTaskAt ? (
        <p className="meta lv-quiet">Your crew is quiet right now — last task {clock(data.lastTaskAt, tz)}</p>
      ) : null}
      {variant === 'phone' ? counterRow : null}
      <div className="lv-body">
        <section className="lv-lanes" aria-label="Crew members">
          {states.map(lane)}
          {data.scheduled.map((s) => (
            <div key={s.roleKey} className="panel lv-sched">
              <span className="lv-ico" aria-hidden="true">
                CS
              </span>
              <div className="lv-lane-name">
                <span>{s.name}</span>
                <span className="meta">
                  {s.schedule
                    ? s.schedule.line
                    : s.task
                      ? `Last: ${s.task.title}${s.task.finishedAt ? ` · ${clock(s.task.finishedAt, tz)}` : ''}`
                      : 'Works on its schedule'}
                </span>
              </div>
              <span className="lv-pill scheduled">
                <i />
                {s.schedule?.next ? `Scheduled · ${s.schedule.next}` : 'Scheduled'}
              </span>
            </div>
          ))}
        </section>
        {variant === 'desktop' ? (
          <aside className="lv-rail" aria-label="Summary">
            {waitingRail}
            <section className="stack" style={{ gap: 10 }}>
              <div className="cluster" style={{ justifyContent: 'space-between' }}>
                <h2 className="h2">Last hour</h2>
                <span className="meta">tasks per 5 min</span>
              </div>
              <div
                className="lv-hb"
                role="img"
                aria-label={`Tasks per 5 minutes over the last hour: ${data.lastHour.join(', ')}`}
              >
                {data.lastHour.map((n, i) => (
                  <span
                    key={i}
                    className={i === data.lastHour.length - 1 ? 'now' : undefined}
                    style={{ transform: `scaleY(${Math.max(n / max, 0.04)})` }}
                  />
                ))}
              </div>
              <div className="cluster mono" style={{ justifyContent: 'space-between' }}>
                <span className="meta">{clock(data.hourStart, tz)}</span>
                <span className="meta">now</span>
              </div>
            </section>
            <section className="stack" style={{ gap: 10 }}>
              <h2 className="h2">Right now</h2>
              <div className="stack" style={{ gap: 8, fontSize: 13 }}>
                <div className="cluster" style={{ justifyContent: 'space-between' }}>
                  <span className="lv-pill working">
                    <i />
                    Working
                  </span>
                  <span className="num">{working}</span>
                </div>
                <div className="cluster" style={{ justifyContent: 'space-between' }}>
                  <span className="lv-pill waiting">
                    <i />
                    Waiting for you
                  </span>
                  <span className="num">{waiting}</span>
                </div>
                <div className="cluster" style={{ justifyContent: 'space-between' }}>
                  <span className="lv-pill idle">
                    <i />
                    Done, next job soon
                  </span>
                  <span className="num">{states.length - working - waiting}</span>
                </div>
              </div>
              <p className="meta" style={{ margin: 0 }}>
                Every draft above stops at a person. Nothing reaches a customer, carrier or your accounts
                without an approval.
              </p>
            </section>
          </aside>
        ) : null}
      </div>
    </>
  );
}
