'use client';

import type { CrewEvent } from '@marsa/core/live';
import { finishedLine } from '@marsa/core/home';
import { usePacer } from '@marsa/ui';
import { createContext, useContext, useState, type ReactNode } from 'react';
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
  /** No task finished in the last hour (until one does). */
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
  | { type: 'finished'; e: Extract<CrewEvent, { type: 'task.done' | 'task.waiting_approval' }> };

function Inner({ initial, children }: { initial: HomeLiveState; children: ReactNode }) {
  const [money, setMoney] = useState(initial.money);
  const [finished, setFinished] = useState(initial.finished);
  const [tasksToday, setTasksToday] = useState(initial.tasksToday);
  const [quiet, setQuiet] = useState(initial.quiet);

  const pacer = usePacer<Paced>({
    globalGapMs: 1200,
    channelGapMs: (c) => (c === 'finished' ? 2500 : 3000),
    maxQueue: 6,
    // "Just finished" far behind keeps its newest tasks only; the list shows four anyway.
    collapse: (q) => q.slice(-4),
    onShow: (_channel, item) => {
      if (item.type === 'money') {
        const amount = item.e.amountMinor;
        setMoney((m) => ({ today: m.today + amount, month: m.month + amount }));
        return;
      }
      const e = item.e;
      setQuiet(false);
      setFinished((list) =>
        [
          {
            key: e.id,
            at: e.at,
            roleKey: e.roleKey,
            line: finishedLine({ kind: e.kind ?? '', title: e.title, status: 'done' }),
            href: e.href,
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
    if (e.type === 'catch') return pacer.push('money', { type: 'money', e });
    if (e.type === 'task.done' || e.type === 'task.waiting_approval')
      pacer.push('finished', { type: 'finished', e });
  });

  return <Ctx.Provider value={{ money, finished, tasksToday, quiet }}>{children}</Ctx.Provider>;
}

export function HomeLive({
  afterEventId,
  children,
  ...initial
}: HomeLiveState & { afterEventId: number; children: ReactNode }) {
  return (
    <LiveProvider after={afterEventId}>
      <Inner initial={initial}>{children}</Inner>
    </LiveProvider>
  );
}
