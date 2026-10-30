'use client';

import type { CrewEvent } from '@marsa/core/live';
import { crewQuiet, finishedLine } from '@marsa/core/home';
import { usePacer } from '@marsa/ui';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { LiveProvider, useCrewEvents } from '../_components/live';
import type { FinishedItem } from './load';

// Home's live state (FEATURES-WOW §7): one pacing queue for the Protected figure and "Just finished", so
// two animated changes never happen at the same moment and each is readable. Every change is a real
// event from /api/live, shown in its real order, only spaced out.

export interface ShownFinished extends FinishedItem {
  /** Arrived on the stream: it slides in. */
  fresh: boolean;
}

interface HomeLiveState {
  money: { today: number; month: number };
  finished: ShownFinished[];
  tasksToday: number;
  /** No task finished in the last hour. */
  quiet: boolean;
}

const Ctx = createContext<HomeLiveState | null>(null);

export function useHomeLive(): HomeLiveState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useHomeLive outside HomeLive');
  return v;
}

type Paced =
  | { type: 'money'; e: Extract<CrewEvent, { type: 'catch' }> }
  | {
      type: 'finished';
      e: Extract<CrewEvent, { type: 'task.done' | 'task.waiting_approval' | 'task.failed' }>;
    };

interface Initial extends Omit<HomeLiveState, 'quiet'> {
  /** The catches already in the money figures (see `loadHome`). */
  counted: string[];
  currency: string;
  /** The business clock when the page was read, and the last finish before it. */
  now: string;
  lastTaskAt: string | null;
}

function Inner({ initial, children }: { initial: Initial; children: ReactNode }) {
  const [money, setMoney] = useState(initial.money);
  const [finished, setFinished] = useState(initial.finished);
  const [tasksToday, setTasksToday] = useState(initial.tasksToday);
  const [lastAt, setLastAt] = useState(initial.lastTaskAt);
  const counted = useRef(new Set(initial.counted));
  // The business clock moves on from the server's reading at the browser's pace (a demo clock may be
  // pinned to another day than the browser's).
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const t = setInterval(() => setElapsed(Date.now() - start), 60_000);
    return () => clearInterval(t);
  }, []);
  const quiet = crewQuiet(lastAt ? new Date(lastAt) : null, new Date(Date.parse(initial.now) + elapsed));

  const pacer = usePacer<Paced>({
    // Longer than the slowest change (a new row's 1.6 s wash), so two never overlap.
    globalGapMs: 1700,
    channelGapMs: (c) => (c === 'finished' ? 2500 : 3000),
    maxQueue: 6,
    // "Just finished" far behind keeps its newest tasks (the list shows four); money is never dropped.
    collapse: (q, channel) => (channel === 'finished' ? q.slice(-4) : q),
    onShow: (_channel, item) => {
      if (item.type === 'money') {
        const amount = item.e.amountMinor;
        setMoney((m) => ({ today: m.today + amount, month: m.month + amount }));
        return;
      }
      const e = item.e;
      setLastAt(e.at);
      setFinished((list) =>
        [
          {
            key: e.taskId,
            at: e.at,
            roleKey: e.roleKey,
            line: finishedLine({
              kind: e.kind ?? '',
              title: e.title,
              status: e.type === 'task.failed' ? 'failed' : 'done',
            }),
            href: 'href' in e ? e.href : null,
            fresh: true,
          },
          ...list.map((f) => ({ ...f, fresh: false })),
        ].slice(0, 4),
      );
    },
  });

  useCrewEvents((e) => {
    if (e.type === 'counter') {
      if (e.deltas.tasks) setTasksToday((n) => n + e.deltas.tasks!);
      return;
    }
    if (e.type === 'catch') {
      // A catch the server already counted (its event written after the page read it), or in another currency.
      if (e.currency !== initial.currency) return;
      if (e.source) {
        if (counted.current.has(e.source)) return;
        counted.current.add(e.source);
      }
      return pacer.push('money', { type: 'money', e });
    }
    if (e.type === 'task.done' || e.type === 'task.waiting_approval' || e.type === 'task.failed') {
      // A task the page already lists (it finished between the read and the stream's start).
      if (finished.some((f) => f.key === e.taskId)) return;
      pacer.push('finished', { type: 'finished', e });
    }
  });

  return <Ctx.Provider value={{ money, finished, tasksToday, quiet }}>{children}</Ctx.Provider>;
}

export function HomeLive({
  afterEventId,
  children,
  ...initial
}: Initial & { afterEventId: number; children: ReactNode }) {
  // A server refresh (e.g. after marking notifications read) reads everything again: start over from it.
  return (
    <LiveProvider key={afterEventId} after={afterEventId}>
      <Inner initial={initial}>{children}</Inner>
    </LiveProvider>
  );
}
