'use client';

import type { CrewRoleKey } from '@marsa/core/crew';
import type { CatchKind, CrewEvent } from '@marsa/core/live';
import { reduceLane, type Lane, type LaneTask } from '@marsa/core/live';
import { usePacer } from '@marsa/ui';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { LiveProvider, useCrewEvents } from '../_components/live';

// Home's live state (FEATURES-WOW §7): one pacing queue for the money caption, the crew cards and "Just
// finished", so two animated changes never happen at the same moment and each is readable. Every change
// is a real event from /api/live, shown in its real order, only spaced out.

export interface FinishedItem {
  key: string;
  at: string;
  roleKey: CrewRoleKey;
  title: string;
  summary: string | null;
  href: string | null;
  fresh: boolean;
}

export interface MoneyState {
  today: number;
  month: number;
  byKind: Record<CatchKind, number>;
  caption: { key: string; amountMinor: number; text: string; href: string } | null;
}

interface HomeLiveState {
  money: MoneyState;
  tasks: Map<CrewRoleKey, LaneTask | null>;
  /** The crew member whose card changed last (a short soft highlight). */
  changed: CrewRoleKey | null;
  finished: FinishedItem[];
  tasksToday: number;
}

const Ctx = createContext<HomeLiveState | null>(null);

export function useHomeLive(): HomeLiveState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useHomeLive outside HomeLive');
  return v;
}

type Paced =
  | { type: 'money'; e: Extract<CrewEvent, { type: 'catch' }> }
  | { type: 'task'; e: Extract<CrewEvent, { taskId: string }> }
  | { type: 'finished'; e: Extract<CrewEvent, { type: 'task.done' | 'task.waiting_approval' }> };

function Inner({ initial, children }: { initial: Omit<HomeLiveState, 'changed'>; children: ReactNode }) {
  const [money, setMoney] = useState(initial.money);
  const [tasks, setTasks] = useState(initial.tasks);
  const [changed, setChanged] = useState<CrewRoleKey | null>(null);
  const [finished, setFinished] = useState(initial.finished);
  const [tasksToday, setTasksToday] = useState(initial.tasksToday);

  const pacer = usePacer<Paced>({
    globalGapMs: 1200,
    channelGapMs: (c) => (c === 'finished' ? 2500 : 3000),
    maxQueue: 6,
    // A channel far behind keeps its newest changes only (a card shows the current task, not history).
    collapse: (q) => q.slice(-3),
    onShow: (_channel, item) => {
      if (item.type === 'money') {
        const e = item.e;
        setMoney((m) => ({
          today: m.today + e.amountMinor,
          month: m.month + e.amountMinor,
          byKind: { ...m.byKind, [e.kind]: m.byKind[e.kind] + e.amountMinor },
          caption: { key: e.id, amountMinor: e.amountMinor, text: e.caption, href: e.href },
        }));
      } else if (item.type === 'task') {
        const e = item.e;
        setTasks((prev) => {
          const next = new Map(prev);
          const lane: Lane = { roleKey: e.roleKey, task: prev.get(e.roleKey) ?? null };
          next.set(e.roleKey, reduceLane(lane, e).task);
          return next;
        });
        setChanged(e.roleKey);
      } else {
        const e = item.e;
        setFinished((list) =>
          [
            {
              key: e.id,
              at: e.at,
              roleKey: e.roleKey,
              title: e.title,
              summary: e.summary,
              href: e.href,
              fresh: true,
            },
            ...list.map((f) => ({ ...f, fresh: false })),
          ].slice(0, 5),
        );
      }
    },
  });

  useCrewEvents((e) => {
    if (e.type === 'counter') {
      if (e.deltas.tasks) setTasksToday((n) => n + e.deltas.tasks!);
      return;
    }
    if (e.type === 'catch') return pacer.push('money', { type: 'money', e });
    if (e.type === 'step') return; // Home shows the task, not every step (§7).
    if (e.type === 'task.started' || e.type === 'task.failed')
      return pacer.push(`crew:${e.roleKey}`, { type: 'task', e });
    pacer.push(`crew:${e.roleKey}`, { type: 'task', e });
    pacer.push('finished', { type: 'finished', e });
  });

  return <Ctx.Provider value={{ money, tasks, changed, finished, tasksToday }}>{children}</Ctx.Provider>;
}

export function HomeLive({
  afterEventId,
  money,
  tasks,
  finished,
  tasksToday,
  children,
}: {
  afterEventId: number;
  money: MoneyState;
  tasks: Array<[CrewRoleKey, LaneTask | null]>;
  finished: FinishedItem[];
  tasksToday: number;
  children: ReactNode;
}) {
  return (
    <LiveProvider after={afterEventId}>
      <Inner initial={{ money, tasks: new Map(tasks), finished, tasksToday }}>{children}</Inner>
    </LiveProvider>
  );
}
