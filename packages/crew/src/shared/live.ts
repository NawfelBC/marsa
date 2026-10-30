import type { CrewRoleKey } from '@marsa/core/crew';
import { TASK_PLANS, type CatchKind, type CounterKey, type StepRef, type TaskKind } from '@marsa/core/live';
import { liveRepo, type TenantDb } from '@marsa/db';
import type { Logger } from '@marsa/observability';

// How a crew pipeline shows its work (FEATURES-WOW §0): `crewTask()` opens a task, each `step()` adds a
// line to its trace with the evidence it used, and the task ends done or waiting for a person. Labels
// are built by the caller from validated data, never by the model. Writing the trace is best effort: a
// failure is logged and the business work carries on (the live view is an observer, not a gate).

export interface CrewTask {
  /** Null when the task could not be opened (then every call is a no-op). */
  readonly id: string | null;
  step(label: string, options?: { stage?: string; refs?: StepRef[] }): Promise<void>;
  done(summary: string, options?: { href?: string | null; title?: string }): Promise<void>;
  waiting(approvalId: string, summary: string, options?: { title?: string }): Promise<void>;
  failed(summary?: string): Promise<void>;
}

export interface CrewTaskInput {
  roleKey: CrewRoleKey;
  kind: TaskKind;
  title: string;
  subjectType?: string | null;
  subjectId?: string | null;
  href?: string | null;
}

const warn = (log: Logger | undefined, event: string, err: unknown) =>
  log?.warn({ event, err: err instanceof Error ? err.message : String(err) });

export async function crewTask(scope: TenantDb, input: CrewTaskInput, log?: Logger): Promise<CrewTask> {
  let id: string | null = null;
  try {
    id = await liveRepo.startTask(scope, { ...input, planned: TASK_PLANS[input.kind] });
  } catch (err) {
    warn(log, 'crew_task.start_failed', err);
  }
  let seq = 0;
  let open = id !== null;
  const guard = async (event: string, fn: (taskId: string) => Promise<void>) => {
    if (!open || !id) return;
    try {
      await fn(id);
    } catch (err) {
      warn(log, event, err);
    }
  };
  return {
    id,
    step: (label, options) =>
      guard('crew_task.step_failed', (taskId) =>
        liveRepo.addStep(scope, taskId, {
          seq: ++seq,
          label,
          stage: options?.stage ?? 'work',
          refs: options?.refs ?? [],
        }),
      ),
    done: (summary, options) =>
      guard('crew_task.finish_failed', async (taskId) => {
        open = false;
        await liveRepo.finishTask(scope, taskId, {
          status: 'done',
          summary,
          ...(options?.href !== undefined ? { href: options.href } : {}),
          ...(options?.title ? { title: options.title } : {}),
        });
      }),
    waiting: (approvalId, summary, options) =>
      guard('crew_task.finish_failed', async (taskId) => {
        open = false;
        await liveRepo.finishTask(scope, taskId, {
          status: 'waiting_approval',
          summary,
          approvalId,
          ...(options?.title ? { title: options.title } : {}),
        });
      }),
    failed: (summary) =>
      guard('crew_task.finish_failed', async (taskId) => {
        open = false;
        await liveRepo.finishTask(scope, taskId, { status: 'failed', summary: summary ?? 'Stopped' });
      }),
  };
}

export type CrewEventInput =
  | { type: 'counter'; roleKey: CrewRoleKey | null; deltas: Partial<Record<CounterKey, number>> }
  | {
      type: 'catch';
      roleKey: CrewRoleKey;
      kind: CatchKind;
      amountMinor: number;
      currency: string;
      caption: string;
      href: string;
      /** What was caught ("invoice:<id>", "approval:<id>"), matching `moneyCatches`. */
      source: string;
    };

/** Streams a counter tick or a money catch (best effort, like the trace). */
export async function emitCrewEvent(scope: TenantDb, event: CrewEventInput, log?: Logger): Promise<void> {
  try {
    if (event.type === 'counter') await liveRepo.emitCounter(scope, event);
    else {
      const { type: _type, ...rest } = event;
      await liveRepo.emitCatch(scope, rest);
    }
  } catch (err) {
    warn(log, 'crew_event.emit_failed', err);
  }
}

export interface FinishedTaskInput extends CrewTaskInput {
  steps: Array<string | { label: string; stage?: string; refs?: StepRef[] }>;
  summary: string;
  /** Ends waiting for this approval instead of done. */
  approvalId?: string | null;
}

/**
 * A task whose steps are all known when its work ends (a follow-up drafted, a brief sent): recorded in
 * one go, in order. The Live page paces them like any other steps; nothing is added that did not happen.
 */
export async function recordTask(scope: TenantDb, input: FinishedTaskInput, log?: Logger): Promise<void> {
  const { steps, summary, approvalId, ...start } = input;
  const task = await crewTask(scope, start, log);
  for (const s of steps) {
    if (typeof s === 'string') await task.step(s);
    else
      await task.step(s.label, {
        ...(s.stage ? { stage: s.stage } : {}),
        ...(s.refs ? { refs: s.refs } : {}),
      });
  }
  if (approvalId) await task.waiting(approvalId, summary);
  else await task.done(summary);
}
