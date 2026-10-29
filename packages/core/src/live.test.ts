import { describe, expect, it } from 'vitest';
import {
  briefScheduleWords,
  bucketCounts,
  isStalled,
  CrewEventSchema,
  elapsedLabel,
  elapsedSeconds,
  laneProgress,
  laneStatus,
  reduceLane,
  type CrewEvent,
  type Lane,
} from './live';

const started: CrewEvent = {
  type: 'task.started',
  id: '1',
  at: '2026-10-27T05:41:00.000Z',
  roleKey: 'pricing_officer',
  taskId: 't1',
  title: 'Q-1194 · Al Majid Trading · Air DXB → FRA',
  href: '/app/quotes/q1',
  planned: 5,
};
const step = (seq: number, label: string): CrewEvent => ({
  type: 'step',
  id: String(seq + 1),
  at: `2026-10-27T05:41:${String(seq * 8).padStart(2, '0')}.000Z`,
  roleKey: 'pricing_officer',
  taskId: 't1',
  seq,
  label,
});
const empty: Lane = { roleKey: 'pricing_officer', task: null };

describe('reduceLane', () => {
  it('starts a task, reveals steps in order and ends waiting for approval', () => {
    let lane = reduceLane(empty, started);
    expect(laneStatus(lane)).toBe('working');
    lane = reduceLane(lane, step(2, 'Chargeable weight 480 kg'));
    lane = reduceLane(lane, step(1, 'Reading email from Hassan Al Majid'));
    expect(lane.task?.steps.map((s) => s.seq)).toEqual([1, 2]);
    expect(laneProgress(lane.task)).toBeCloseTo(0.4);
    lane = reduceLane(lane, {
      type: 'task.waiting_approval',
      id: '9',
      at: '2026-10-27T05:41:41.000Z',
      roleKey: 'pricing_officer',
      taskId: 't1',
      title: 'Q-1194',
      summary: 'Quote ready',
      approvalId: 'a1',
      href: '/app/approvals/a1',
    });
    expect(laneStatus(lane)).toBe('waiting');
    expect(laneProgress(lane.task)).toBe(1);
    expect(lane.task?.href).toBe('/app/approvals/a1');
  });

  it('ignores duplicate steps, other lanes and steps of a task it never saw start', () => {
    const lane = reduceLane(reduceLane(empty, started), step(1, 'a'));
    expect(reduceLane(lane, step(1, 'a'))).toBe(lane);
    expect(reduceLane(lane, { ...step(2, 'b'), roleKey: 'documentation_officer' } as CrewEvent)).toBe(lane);
    expect(reduceLane(empty, step(1, 'a'))).toBe(empty);
    expect(reduceLane(lane, { ...step(3, 'c'), taskId: 'other' } as CrewEvent)).toBe(lane);
  });

  it('a done task leaves the lane idle (or scheduled) and full', () => {
    const lane = reduceLane(reduceLane(empty, started), {
      type: 'task.done',
      id: '3',
      at: '2026-10-27T05:42:00.000Z',
      roleKey: 'pricing_officer',
      taskId: 't1',
      title: 'Q-1194',
      summary: 'Drafted',
      href: null,
    });
    expect(laneStatus(lane)).toBe('idle');
    expect(laneStatus(lane, true)).toBe('scheduled');
    expect(lane.task?.href).toBe('/app/quotes/q1');
    expect(laneProgress(lane.task)).toBe(1);
  });

  it('a running task silent for over 10 minutes is idle, not working', () => {
    const lane = reduceLane(reduceLane(empty, started), step(1, 'a'));
    expect(laneStatus(lane, false, new Date('2026-10-27T05:50:00Z'))).toBe('working');
    expect(laneStatus(lane, false, new Date('2026-10-27T05:52:00Z'))).toBe('idle');
  });

  it('never shows a running task complete', () => {
    let lane = reduceLane(empty, { ...started, planned: 2 } as CrewEvent);
    lane = reduceLane(reduceLane(reduceLane(lane, step(1, 'a')), step(2, 'b')), step(3, 'c'));
    expect(laneProgress(lane.task)).toBe(0.9);
    expect(laneProgress(null)).toBe(0);
  });
});

describe('event schema', () => {
  it('accepts every event shape and refuses an unknown crew role', () => {
    expect(CrewEventSchema.safeParse(started).success).toBe(true);
    expect(
      CrewEventSchema.safeParse({ type: 'counter', id: '5', at: 'x', roleKey: null, deltas: { tasks: 1 } })
        .success,
    ).toBe(true);
    expect(CrewEventSchema.safeParse({ ...started, roleKey: 'intern' }).success).toBe(false);
  });
});

describe('elapsed time', () => {
  it.each([
    [41, '41 s'],
    [60, '1 min'],
    [125, '2 min 05 s'],
    [3600, '1 h'],
    [4320, '1 h 12 min'],
  ])('%i s → %s', (s, label) => expect(elapsedLabel(s)).toBe(label));

  it('never negative', () => {
    expect(elapsedSeconds('2026-10-27T05:41:41Z', '2026-10-27T05:41:00Z')).toBe(0);
    expect(elapsedSeconds('2026-10-27T05:41:00Z', '2026-10-27T05:41:41Z')).toBe(41);
  });
});

describe('bucketCounts', () => {
  it('counts per 5-minute bucket over the last hour, the last bucket ending now', () => {
    const end = new Date('2026-10-27T06:00:00Z');
    const at = (m: number) => new Date(end.getTime() - m * 60_000);
    const counts = bucketCounts([at(0), at(1), at(4.9), at(5), at(59), at(60), at(61)], end, 5, 12);
    expect(counts).toHaveLength(12);
    expect(counts[11]).toBe(3);
    expect(counts[10]).toBe(1);
    expect(counts[0]).toBe(1);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(5);
  });
});

describe('briefScheduleWords', () => {
  const brief = {
    enabled: true,
    time: '07:30',
    days: ['mon', 'tue', 'wed', 'thu', 'fri'],
    weeklyReportDay: 'mon',
  };
  const tz = 'Asia/Dubai';
  const tue0946 = new Date('2026-10-27T05:46:00Z');

  it('names the brief sent today and the next one tomorrow', () => {
    expect(
      briefScheduleWords({
        brief,
        lastSent: { at: new Date('2026-10-27T03:30:00Z'), to: 'Mr. Khalid' },
        now: tue0946,
        timeZone: tz,
      }),
    ).toEqual({
      line: 'Morning brief sent to Mr. Khalid at 07:30 · weekly report on Mondays',
      next: 'next brief 07:30 tomorrow',
    });
  });

  it('before the brief time it is today; on Friday after it, Monday; off says so', () => {
    const early = new Date('2026-10-27T02:00:00Z');
    expect(briefScheduleWords({ brief, lastSent: null, now: early, timeZone: tz })).toEqual({
      line: 'Morning brief at 07:30 · weekly report on Mondays',
      next: 'next brief 07:30 today',
    });
    const friday = new Date('2026-10-30T08:00:00Z');
    expect(briefScheduleWords({ brief, lastSent: null, now: friday, timeZone: tz }).next).toBe(
      'next brief 07:30 Monday',
    );
    expect(
      briefScheduleWords({ brief: { ...brief, enabled: false }, lastSent: null, now: friday, timeZone: tz }),
    ).toEqual({
      line: 'Morning brief off · weekly report on Mondays',
      next: null,
    });
  });
});

describe('reduceLane: endings of a task it never saw, failures, a done task keeping its link', () => {
  const ending = (type: 'task.done' | 'task.waiting_approval' | 'task.failed', taskId = 't1'): CrewEvent =>
    ({
      type,
      id: '20',
      at: '2026-10-27T05:42:00.000Z',
      roleKey: 'pricing_officer',
      taskId,
      title: 'Q-1194',
      summary: 'x',
      ...(type === 'task.waiting_approval' ? { approvalId: 'a1', href: '/app/approvals/a1' } : {}),
      ...(type === 'task.failed' ? { error: 'boom' } : {}),
    }) as CrewEvent;

  it('ignores an ending for a task it never saw start', () => {
    for (const t of ['task.done', 'task.waiting_approval', 'task.failed'] as const)
      expect(reduceLane(empty, ending(t))).toBe(empty);
  });

  it('a failure ends the task; a done without its own link keeps the task link', () => {
    const lane = reduceLane(empty, started);
    expect(reduceLane(lane, ending('task.failed')).task).toMatchObject({ status: 'failed' });
    expect(reduceLane(lane, ending('task.done')).task?.href).toBe('/app/quotes/q1');
  });

  it('a running task with no step for ten minutes has stalled', () => {
    const lane = reduceLane(empty, started);
    expect(isStalled(lane.task!, new Date('2026-10-27T05:50:00.000Z'))).toBe(false);
    expect(isStalled(lane.task!, new Date('2026-10-27T05:52:00.000Z'))).toBe(true);
  });

  it('the brief schedule with no days set has no next brief', () => {
    expect(
      briefScheduleWords({
        brief: { enabled: true, time: '07:30', days: [], weeklyReportDay: 'sun' },
        lastSent: { at: new Date('2026-10-20T03:30:00Z'), to: 'Mr. Khalid' },
        now: new Date('2026-10-27T05:46:00Z'),
        timeZone: 'Asia/Dubai',
      }),
    ).toEqual({ line: 'Morning brief at 07:30 · weekly report on Sundays', next: null });
  });
});
