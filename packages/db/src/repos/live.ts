import type { CrewRoleKey } from '@marsa/core/crew';
import {
  CrewEventSchema,
  StepRefSchema,
  type CatchKind,
  type CounterKey,
  type CrewEvent,
  type LaneTask,
  type StepRef,
} from '@marsa/core/live';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { crewEvents, crewTasks, taskSteps, type CrewTaskStatus } from '../schema';

// Crew tasks, their step traces and the live event log (FEATURES-WOW §0). Writes come from the crew
// pipelines through @marsa/crew's `crewTask()` / `emitCrewEvent()`; reads serve /api/live, Live, Home
// and the replay. Every query is tenant-scoped.

type Row = typeof crewEvents.$inferSelect;

function toEvent(row: Row): CrewEvent | null {
  const parsed = CrewEventSchema.safeParse({
    ...row.payload,
    type: row.type,
    id: String(row.id),
    at: row.createdAt.toISOString(),
    roleKey: row.roleKey,
    ...(row.taskId ? { taskId: row.taskId } : {}),
  });
  return parsed.success ? parsed.data : null;
}

async function insertEvent(
  scope: TenantDb,
  e: { type: CrewEvent['type']; roleKey: CrewRoleKey | null; taskId?: string; payload: object; at?: Date },
): Promise<number> {
  const [row] = await unwrap(scope)
    .insert(crewEvents)
    .values({
      tenantId: scope.tenantId,
      type: e.type,
      roleKey: e.roleKey,
      taskId: e.taskId ?? null,
      payload: e.payload as Record<string, unknown>,
      ...(e.at ? { createdAt: e.at } : {}),
    })
    .returning({ id: crewEvents.id });
  return row!.id;
}

export interface StartTaskInput {
  roleKey: CrewRoleKey;
  kind: string;
  title: string;
  planned: number;
  subjectType?: string | null;
  subjectId?: string | null;
  href?: string | null;
  at?: Date;
}

/** Opens a task and announces it on the stream. */
export async function startTask(scope: TenantDb, input: StartTaskInput): Promise<string> {
  const [task] = await unwrap(scope)
    .insert(crewTasks)
    .values({
      tenantId: scope.tenantId,
      roleKey: input.roleKey,
      kind: input.kind,
      title: input.title,
      planned: input.planned,
      subjectType: input.subjectType ?? null,
      subjectId: input.subjectId ?? null,
      href: input.href ?? null,
      traceId: scope.ctx.traceId,
      ...(input.at ? { startedAt: input.at } : {}),
    })
    .returning({ id: crewTasks.id });
  await insertEvent(scope, {
    type: 'task.started',
    roleKey: input.roleKey,
    taskId: task!.id,
    payload: { title: input.title, href: input.href ?? null, planned: input.planned },
    ...(input.at ? { at: input.at } : {}),
  });
  return task!.id;
}

export interface StepInput {
  seq: number;
  label: string;
  stage: string;
  refs?: StepRef[];
  at?: Date;
}

/** Records one step of a task (the trace) and streams it. */
export async function addStep(scope: TenantDb, taskId: string, step: StepInput): Promise<void> {
  const [task] = await unwrap(scope)
    .select({ roleKey: crewTasks.roleKey })
    .from(crewTasks)
    .where(tenantWhere(scope, crewTasks.tenantId, eq(crewTasks.id, taskId)))
    .limit(1);
  if (!task) throw new Error('Crew task not found in this tenant');
  await unwrap(scope)
    .insert(taskSteps)
    .values({
      tenantId: scope.tenantId,
      taskId,
      seq: step.seq,
      label: step.label,
      stage: step.stage,
      refs: z.array(StepRefSchema).parse(step.refs ?? []),
      ...(step.at ? { at: step.at } : {}),
    });
  await insertEvent(scope, {
    type: 'step',
    roleKey: task.roleKey,
    taskId,
    payload: { seq: step.seq, label: step.label },
    ...(step.at ? { at: step.at } : {}),
  });
}

export interface FinishInput {
  status: Exclude<CrewTaskStatus, 'running'>;
  summary: string;
  href?: string | null;
  approvalId?: string | null;
  /** The full title, once the work found it ("Q-1194 · Al Majid Trading · Air DXB → FRA"). */
  title?: string;
  at?: Date;
}

/** Closes a task: done, waiting for a person's approval, or failed. */
export async function finishTask(scope: TenantDb, taskId: string, input: FinishInput): Promise<void> {
  const at = input.at ?? new Date();
  if (input.status === 'waiting_approval' && !input.approvalId)
    throw new Error('A waiting task names its approval');
  // A task waiting on a person links to the decision.
  const href = input.status === 'waiting_approval' ? `/app/approvals/${input.approvalId}` : input.href;
  const [task] = await unwrap(scope)
    .update(crewTasks)
    .set({
      status: input.status,
      summary: input.summary,
      finishedAt: at,
      ...(input.title ? { title: input.title } : {}),
      ...(href !== undefined ? { href } : {}),
      ...(input.approvalId ? { approvalId: input.approvalId } : {}),
    })
    .where(tenantWhere(scope, crewTasks.tenantId, eq(crewTasks.id, taskId)))
    .returning({
      roleKey: crewTasks.roleKey,
      kind: crewTasks.kind,
      title: crewTasks.title,
      href: crewTasks.href,
    });
  if (!task) throw new Error('Crew task not found in this tenant');
  const type =
    input.status === 'done'
      ? 'task.done'
      : input.status === 'failed'
        ? 'task.failed'
        : 'task.waiting_approval';
  await insertEvent(scope, {
    type,
    roleKey: task.roleKey,
    taskId,
    payload: {
      kind: task.kind,
      title: task.title,
      summary: input.summary,
      href: task.href,
      ...(input.approvalId ? { approvalId: input.approvalId } : {}),
    },
    at,
  });
}

/** Ticks the Live header and Home figures by real increments. */
export async function emitCounter(
  scope: TenantDb,
  input: { roleKey: CrewRoleKey | null; deltas: Partial<Record<CounterKey, number>>; at?: Date },
): Promise<void> {
  await insertEvent(scope, {
    type: 'counter',
    roleKey: input.roleKey,
    payload: { deltas: input.deltas },
    ...(input.at ? { at: input.at } : {}),
  });
}

/**
 * A message was stored (B280): "Incoming" on Live shows it at once and the Inbox refreshes, before any
 * crew member has read it. Written in the storing transaction, so it is announced only once stored.
 */
export async function emitInbound(
  scope: TenantDb,
  input: {
    messageId: string;
    channel: 'email' | 'whatsapp';
    from: string;
    subject: string | null;
    attachments: number;
  },
): Promise<void> {
  await insertEvent(scope, {
    type: 'inbound',
    roleKey: null,
    payload: {
      messageId: input.messageId,
      channel: input.channel,
      from: input.from.slice(0, 200),
      subject: input.subject?.slice(0, 200) ?? null,
      attachments: input.attachments,
    },
  });
}

/** A concrete, linked catch (money protected, Home §7): the amount comes from code, never the model. */
export async function emitCatch(
  scope: TenantDb,
  input: {
    roleKey: CrewRoleKey;
    kind: CatchKind;
    amountMinor: number;
    currency: string;
    caption: string;
    href: string;
    /** What was caught ("invoice:<id>", "approval:<id>"), matching `metrics.moneyCatches`. */
    source?: string;
    at?: Date;
  },
): Promise<void> {
  const { at, roleKey, ...payload } = input;
  await insertEvent(scope, { type: 'catch', roleKey, payload, ...(at ? { at } : {}) });
}

/** Events after `afterId` (Last-Event-ID), oldest first. */
export async function eventsSince(scope: TenantDb, afterId: number, limit = 200): Promise<CrewEvent[]> {
  const rows = await unwrap(scope)
    .select()
    .from(crewEvents)
    .where(tenantWhere(scope, crewEvents.tenantId, gt(crewEvents.id, afterId)))
    .orderBy(asc(crewEvents.id))
    .limit(limit);
  return rows.map(toEvent).filter((e): e is CrewEvent => e !== null);
}

/** One event, only if it belongs to this tenant (the NOTIFY fan-out reads through this). */
export async function eventById(scope: TenantDb, id: number): Promise<CrewEvent | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(crewEvents)
    .where(tenantWhere(scope, crewEvents.tenantId, eq(crewEvents.id, id)))
    .limit(1);
  return row ? toEvent(row) : null;
}

/** The newest event id of the tenant: a fresh page starts its stream after it. */
export async function lastEventId(scope: TenantDb): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ id: sql<number | null>`max(${crewEvents.id})` })
    .from(crewEvents)
    .where(tenantWhere(scope, crewEvents.tenantId));
  return Number(row?.id ?? 0);
}

type TaskRow = typeof crewTasks.$inferSelect;

function laneTask(t: TaskRow, steps: Array<{ seq: number; label: string; at: Date }>): LaneTask {
  return {
    taskId: t.id,
    title: t.title,
    href: t.href,
    status: t.status === 'running' ? 'working' : t.status === 'waiting_approval' ? 'waiting' : t.status,
    startedAt: t.startedAt.toISOString(),
    finishedAt: t.finishedAt?.toISOString() ?? null,
    planned: t.planned,
    steps: steps.map((s) => ({ seq: s.seq, label: s.label, at: s.at.toISOString() })),
    summary: t.summary,
    approvalId: t.approvalId,
  };
}

/** Whether a crew member is working right now (a task running, heard from in the last 10 minutes). */
export async function anyWorking(scope: TenantDb, now: Date): Promise<boolean> {
  const [row] = await unwrap(scope)
    .select({ id: crewTasks.id })
    .from(crewTasks)
    .where(
      tenantWhere(
        scope,
        crewTasks.tenantId,
        eq(crewTasks.status, 'running'),
        gte(crewTasks.startedAt, new Date(now.getTime() - 10 * 60_000)),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Each crew member's latest task with its steps: the Live lanes and Home cards on load. */
export async function latestTasks(
  scope: TenantDb,
  roleKeys: readonly CrewRoleKey[],
  before?: Date,
): Promise<Map<CrewRoleKey, LaneTask>> {
  if (roleKeys.length === 0) return new Map();
  const rows = await unwrap(scope)
    .selectDistinctOn([crewTasks.roleKey])
    .from(crewTasks)
    .where(
      tenantWhere(
        scope,
        crewTasks.tenantId,
        inArray(crewTasks.roleKey, [...roleKeys]),
        before ? lt(crewTasks.startedAt, before) : undefined,
      ),
    )
    .orderBy(crewTasks.roleKey, desc(crewTasks.startedAt));
  const steps = await stepsOf(
    scope,
    rows.map((r) => r.id),
  );
  return new Map(rows.map((r) => [r.roleKey, laneTask(r, steps.get(r.id) ?? [])]));
}

async function stepsOf(scope: TenantDb, taskIds: string[]) {
  const out = new Map<
    string,
    Array<{ seq: number; label: string; at: Date; stage: string; refs: StepRef[] }>
  >();
  if (taskIds.length === 0) return out;
  const rows = await unwrap(scope)
    .select()
    .from(taskSteps)
    .where(tenantWhere(scope, taskSteps.tenantId, inArray(taskSteps.taskId, taskIds)))
    .orderBy(asc(taskSteps.taskId), asc(taskSteps.seq));
  for (const r of rows) {
    const list = out.get(r.taskId) ?? [];
    list.push({ seq: r.seq, label: r.label, at: r.at, stage: r.stage, refs: r.refs });
    out.set(r.taskId, list);
  }
  return out;
}

export interface TaskTrace {
  task: LaneTask & {
    roleKey: CrewRoleKey;
    kind: string;
    subjectType: string | null;
    subjectId: string | null;
  };
  steps: Array<{ seq: number; label: string; at: string; stage: string; refs: StepRef[] }>;
}

/** The newest trace of a task about this subject or ending in this approval (the replay's film). */
export async function traceFor(
  scope: TenantDb,
  by: { approvalId: string } | { subjectType: string; subjectId: string },
): Promise<TaskTrace | null> {
  const where =
    'approvalId' in by
      ? eq(crewTasks.approvalId, by.approvalId)
      : and(eq(crewTasks.subjectType, by.subjectType), eq(crewTasks.subjectId, by.subjectId));
  const [task] = await unwrap(scope)
    .select()
    .from(crewTasks)
    .where(tenantWhere(scope, crewTasks.tenantId, where, isNotNull(crewTasks.finishedAt)))
    .orderBy(desc(crewTasks.startedAt))
    .limit(1);
  if (!task) return null;
  const steps = (await stepsOf(scope, [task.id])).get(task.id) ?? [];
  return {
    task: {
      ...laneTask(task, steps),
      roleKey: task.roleKey,
      kind: task.kind,
      subjectType: task.subjectType,
      subjectId: task.subjectId,
    },
    steps: steps.map((s) => ({ ...s, at: s.at.toISOString() })),
  };
}

/** Which approvals have a finished trace (the "Replay" button shows only for those). */
export async function approvalsWithTrace(scope: TenantDb, approvalIds: string[]): Promise<Set<string>> {
  if (approvalIds.length === 0) return new Set();
  const rows = await unwrap(scope)
    .select({ approvalId: crewTasks.approvalId })
    .from(crewTasks)
    .where(
      tenantWhere(
        scope,
        crewTasks.tenantId,
        inArray(crewTasks.approvalId, approvalIds),
        isNotNull(crewTasks.finishedAt),
      ),
    );
  return new Set(rows.map((r) => r.approvalId).filter((id): id is string => id !== null));
}

export interface FinishedTask {
  taskId: string;
  roleKey: CrewRoleKey;
  kind: string;
  title: string;
  summary: string | null;
  href: string | null;
  status: CrewTaskStatus;
  finishedAt: Date;
}

/** Finished tasks since `since`, newest first ("Just finished"). */
export async function finishedSince(scope: TenantDb, since: Date, limit = 20): Promise<FinishedTask[]> {
  const rows = await unwrap(scope)
    .select({
      taskId: crewTasks.id,
      roleKey: crewTasks.roleKey,
      kind: crewTasks.kind,
      title: crewTasks.title,
      summary: crewTasks.summary,
      href: crewTasks.href,
      status: crewTasks.status,
      finishedAt: crewTasks.finishedAt,
    })
    .from(crewTasks)
    .where(tenantWhere(scope, crewTasks.tenantId, gte(crewTasks.finishedAt, since)))
    .orderBy(desc(crewTasks.finishedAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, finishedAt: r.finishedAt! }));
}

/** When the crew last finished a task, or null if it never has (Home's "last task 08:55"). */
export async function lastFinishedAt(scope: TenantDb): Promise<Date | null> {
  const [row] = await unwrap(scope)
    .select({ at: crewTasks.finishedAt })
    .from(crewTasks)
    .where(tenantWhere(scope, crewTasks.tenantId, isNotNull(crewTasks.finishedAt)))
    .orderBy(desc(crewTasks.finishedAt))
    .limit(1);
  return row?.at ?? null;
}

/** Finish times since `since` (the "Last hour" strip, bucketed in core). */
export async function finishTimes(scope: TenantDb, since: Date): Promise<Date[]> {
  const rows = await unwrap(scope)
    .select({ at: crewTasks.finishedAt })
    .from(crewTasks)
    .where(tenantWhere(scope, crewTasks.tenantId, gte(crewTasks.finishedAt, since)));
  return rows.map((r) => r.at!);
}
