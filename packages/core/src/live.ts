import { z } from 'zod';
import { CREW_ROLE_KEYS, type CrewRoleKey } from './crew';
import { addDays, localDateString, weekdayOf, zonedTime } from './time';

// The crew's live events and step traces (FEATURES-WOW §0): one vocabulary for the SSE stream, the
// Live page, Home's crew cards and the replay. Every label is built by code from validated data; the
// model never writes one. Pure: the database and the stream only store and carry these shapes.

export const CREW_EVENT_TYPES = [
  'task.started',
  'step',
  'task.done',
  'task.waiting_approval',
  'task.failed',
  'counter',
  'catch',
  'inbound',
] as const;
export type CrewEventType = (typeof CREW_EVENT_TYPES)[number];

/** Figures the Live header and Home tick: tasks today, emails read, documents checked. */
export const COUNTER_KEYS = ['tasks', 'emails', 'documents'] as const;
export type CounterKey = (typeof COUNTER_KEYS)[number];

/** Kinds of money protected (Home §7): each catch is a concrete, linked item. */
export const CATCH_KINDS = ['overcharge', 'unbilled', 'free_time'] as const;
export type CatchKind = (typeof CATCH_KINDS)[number];

/**
 * Where a step's fact came from (the evidence reference): a phrase in an email or document (with its
 * page and box when known), a rate-sheet row, a rule, or a value computed in `packages/core`.
 */
export const StepRefSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('quote'),
    source: z.enum(['message', 'document']),
    id: z.string(),
    field: z.string(),
    text: z.string(),
    page: z.number().int().min(1).optional(),
  }),
  z.object({
    kind: z.literal('rate'),
    rateId: z.string(),
    sheetId: z.string().nullable(),
    label: z.string(),
  }),
  z.object({
    kind: z.literal('rule'),
    rule: z.enum(['margin', 'local_charge', 'check', 'free_time', 'requirement']),
    id: z.string().nullable(),
    label: z.string(),
  }),
  z.object({ kind: z.literal('value'), key: z.string(), value: z.string(), formula: z.string().optional() }),
  z.object({ kind: z.literal('record'), type: z.string(), id: z.string(), label: z.string() }),
]);
export type StepRef = z.infer<typeof StepRefSchema>;

const role = z.enum(CREW_ROLE_KEYS);
const iso = z.string();

const base = { id: z.string(), at: iso };
const task = { ...base, roleKey: role, taskId: z.string() };

export const CrewEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...task,
    type: z.literal('task.started'),
    title: z.string(),
    href: z.string().nullable(),
    planned: z.number().int().min(1),
  }),
  z.object({ ...task, type: z.literal('step'), seq: z.number().int().min(1), label: z.string() }),
  z.object({
    ...task,
    type: z.literal('task.done'),
    /** The task kind ("quote.draft"), for the code-built "drafted …" line; absent on older events. */
    kind: z.string().optional(),
    title: z.string(),
    summary: z.string(),
    href: z.string().nullable(),
  }),
  z.object({
    ...task,
    type: z.literal('task.waiting_approval'),
    kind: z.string().optional(),
    title: z.string(),
    summary: z.string(),
    approvalId: z.string(),
    href: z.string(),
  }),
  z.object({ ...task, type: z.literal('task.failed'), kind: z.string().optional(), title: z.string() }),
  z.object({
    ...base,
    type: z.literal('counter'),
    roleKey: role.nullable(),
    deltas: z.partialRecord(z.enum(COUNTER_KEYS), z.number().int()),
  }),
  z.object({
    ...base,
    type: z.literal('catch'),
    roleKey: role,
    kind: z.enum(CATCH_KINDS),
    amountMinor: z.number().int().min(0),
    currency: z.string(),
    caption: z.string(),
    href: z.string(),
    /** What was caught ("invoice:<id>", "approval:<id>"), so Home never counts it twice; absent on older events. */
    source: z.string().optional(),
  }),
  // B280: an email or WhatsApp message was stored, before any crew member reads it ("Incoming" on Live,
  // the Inbox refreshing). Code-built facts only; the subject is the sender's own words.
  z.object({
    ...base,
    type: z.literal('inbound'),
    roleKey: role.nullable(),
    messageId: z.string(),
    channel: z.enum(['email', 'whatsapp']),
    from: z.string(),
    subject: z.string().nullable(),
    attachments: z.number().int().min(0),
  }),
]);
export type CrewEvent = z.infer<typeof CrewEventSchema>;
export type TaskEvent = Extract<CrewEvent, { taskId: string }>;

export function isTaskEvent(e: CrewEvent): e is TaskEvent {
  return 'taskId' in e;
}

/**
 * The kinds of crew task and the steps each pipeline declares (the progress bar's denominator). A
 * pipeline may record fewer (it stopped early) or more (an extra check); the bar never claims more.
 */
export const TASK_PLANS = {
  'message.process': 5,
  'document.check': 5,
  'invoice.check': 6,
  'quote.draft': 5,
  'requirements.scan': 5,
  'rates.request': 3,
  'followup.draft': 4,
  'whatsapp.answer': 4,
  'reminder.draft': 4,
  'brief.send': 3,
  'report.compose': 3,
  'margin.scan': 3,
  'tender.price': 4,
  'knowledge.answer': 3,
  'milestone.record': 3,
  'free_time.check': 3,
  'delay.warn': 3,
  // B281: an emailed rate sheet read and offered for import.
  'ratesheet.read': 3,
} as const satisfies Record<string, number>;
export type TaskKind = keyof typeof TASK_PLANS;

/** A lane's state words (Live §1, Home §7 crew cards). */
export type LaneStatus = 'working' | 'waiting' | 'idle' | 'scheduled';

export interface LaneStep {
  seq: number;
  label: string;
  at: string;
}

export interface LaneTask {
  taskId: string;
  title: string;
  href: string | null;
  status: 'working' | 'waiting' | 'done' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  /** Steps the pipeline declares for this kind of task (for the progress bar; never a guess). */
  planned: number;
  steps: LaneStep[];
  summary: string | null;
  approvalId: string | null;
}

export interface Lane {
  roleKey: CrewRoleKey;
  task: LaneTask | null;
}

/** Applies one task event to a lane; other lanes' and non-task events leave it unchanged. */
export function reduceLane(lane: Lane, e: CrewEvent): Lane {
  if (!isTaskEvent(e) || e.roleKey !== lane.roleKey) return lane;
  const current = lane.task?.taskId === e.taskId ? lane.task : null;
  switch (e.type) {
    case 'task.started':
      return {
        ...lane,
        task: {
          taskId: e.taskId,
          title: e.title,
          href: e.href,
          status: 'working',
          startedAt: e.at,
          finishedAt: null,
          planned: e.planned,
          steps: [],
          summary: null,
          approvalId: null,
        },
      };
    case 'step': {
      // A step of a task this lane never saw start (a reconnect mid-task) is ignored, not invented.
      if (!current || current.steps.some((s) => s.seq === e.seq)) return lane;
      const steps = [...current.steps, { seq: e.seq, label: e.label, at: e.at }].sort(
        (a, b) => a.seq - b.seq,
      );
      return { ...lane, task: { ...current, steps } };
    }
    case 'task.done':
      if (!current) return lane;
      return {
        ...lane,
        task: {
          ...current,
          title: e.title,
          status: 'done',
          finishedAt: e.at,
          summary: e.summary,
          href: e.href ?? current.href,
        },
      };
    case 'task.waiting_approval':
      if (!current) return lane;
      return {
        ...lane,
        task: {
          ...current,
          title: e.title,
          status: 'waiting',
          finishedAt: e.at,
          summary: e.summary,
          approvalId: e.approvalId,
          href: e.href,
        },
      };
    case 'task.failed':
      if (!current) return lane;
      return { ...lane, task: { ...current, status: 'failed', finishedAt: e.at } };
  }
}

/** A running task with no step for this long stopped without saying so (a crash): never shown as working. */
export const STALLED_AFTER_MS = 10 * 60_000;

export function isStalled(t: LaneTask, now: Date): boolean {
  const last = t.steps.at(-1)?.at ?? t.startedAt;
  return t.status === 'working' && now.getTime() - Date.parse(last) > STALLED_AFTER_MS;
}

/** The lane's state word: a finished task leaves the lane idle unless it waits on a person. */
export function laneStatus(lane: Lane, scheduled = false, now?: Date): LaneStatus {
  const t = lane.task;
  if (t?.status === 'working' && !(now && isStalled(t, now))) return 'working';
  if (t?.status === 'waiting') return 'waiting';
  return scheduled ? 'scheduled' : 'idle';
}

/**
 * Progress of the lane's task, 0–1: steps seen over the steps the pipeline declares. A running task
 * never shows complete (it may take an extra step); a finished one always does.
 */
export function laneProgress(t: LaneTask | null): number {
  if (!t) return 0;
  if (t.status !== 'working') return 1;
  return Math.min(t.steps.length / Math.max(t.planned, 1), 0.9);
}

/** Seconds between two ISO instants (the "Draft ready · 41 s"), never negative. */
export function elapsedSeconds(from: string, to: string): number {
  return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
}

/** "41 s", "2 min 05 s", "1 h 12 min": the elapsed time of a task, as the replay shows it. */
export function elapsedLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return s === 0 ? `${m} min` : `${m} min ${String(s).padStart(2, '0')} s`;
  }
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Tasks per bucket over a window (Live's "Last hour" strip), oldest first; the last bucket is "now". */
export function bucketCounts(times: Date[], end: Date, bucketMinutes: number, buckets: number): number[] {
  const size = bucketMinutes * 60_000;
  const start = end.getTime() - size * buckets;
  const out = new Array<number>(buckets).fill(0);
  for (const t of times) {
    const ms = t.getTime();
    if (ms <= start || ms > end.getTime()) continue;
    const i = Math.min(buckets - 1, Math.floor((ms - start - 1) / size));
    out[i] = (out[i] ?? 0) + 1;
  }
  return out;
}

const DAY_NAME: Record<string, string> = {
  sun: 'Sunday',
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
};

/**
 * The Chief of Staff's lane words (Live §1): what it last sent and when the next brief is due, from the
 * brief settings and the last brief actually sent. "Morning brief sent to Mr. Khalid at 07:30 · weekly
 * report on Mondays" and "next brief 07:30 tomorrow".
 */
export function briefScheduleWords(input: {
  brief: { enabled: boolean; time: string; days: string[]; weeklyReportDay: string };
  lastSent: { at: Date; to: string } | null;
  now: Date;
  timeZone: string;
}): { line: string; next: string | null } {
  const { brief, now, timeZone } = input;
  const today = localDateString(now, timeZone);
  const hm = (d: Date) =>
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    }).format(d);
  const sentToday = input.lastSent && localDateString(input.lastSent.at, timeZone) === today;
  const first = sentToday
    ? `Morning brief sent to ${input.lastSent!.to} at ${hm(input.lastSent!.at)}`
    : brief.enabled
      ? `Morning brief at ${brief.time}`
      : 'Morning brief off';
  const line = `${first} · weekly report on ${DAY_NAME[brief.weeklyReportDay] ?? brief.weeklyReportDay}s`;
  if (!brief.enabled || brief.days.length === 0) return { line, next: null };
  for (let i = 0; i < 8; i++) {
    const date = addDays(today, i);
    if (!brief.days.includes(weekdayOf(date))) continue;
    if (zonedTime(date, brief.time, timeZone).getTime() <= now.getTime()) continue;
    const when = i === 0 ? 'today' : i === 1 ? 'tomorrow' : (DAY_NAME[weekdayOf(date)] ?? date);
    return { line, next: `next brief ${brief.time} ${when}` };
  }
  return { line, next: null };
}
