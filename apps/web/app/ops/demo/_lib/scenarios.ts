import type { DemoScenario } from '@marsa/fixtures';

// The status of each demo scenario button (09 §3.3): idle / running / waiting for the presenter /
// done / failed, its elapsed time and the trace to show. Derived only from what the crew wrote on the
// run's traces, so a scenario run twice shows its latest run.

export type ScenarioStatus = 'idle' | 'running' | 'waiting' | 'done' | 'failed' | 'not_recorded';

export interface RunStep {
  id?: string;
  runId: string;
  key: string;
  step: number;
  traceId: string;
  messageId: string | null;
  at: Date;
}

export interface Progress {
  actions: Array<{ traceId: string; action: string; at: Date }>;
  failures: Array<{ traceId: string; jobName: string; error: string | null; at: Date }>;
  messages: Array<{ id: string; status: string }>;
}

export interface ScenarioView {
  status: ScenarioStatus;
  runId: string | null;
  /** The first step's trace: what "Show trace" opens. */
  traceId: string | null;
  messageId: string | null;
  elapsedMs: number | null;
  detail: string | null;
  /** The second step, once the first has landed and it has not been taken yet. */
  followUpReady: boolean;
}

/** A run that has shown no sign of life for this long is reported as stuck. */
export const STUCK_AFTER_MS = 10 * 60_000;

export const IDLE: ScenarioView = {
  status: 'idle',
  runId: null,
  traceId: null,
  messageId: null,
  elapsedMs: null,
  detail: null,
  followUpReady: false,
};

/** The latest run of a scenario: its steps, oldest first. */
export function latestRun(steps: RunStep[], key: string): RunStep[] {
  const mine = steps.filter((s) => s.key === key);
  const first = mine.filter((s) => s.step === 1).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  if (!first) return [];
  return mine.filter((s) => s.runId === first.runId).sort((a, b) => a.step - b.step);
}

export function scenarioView(
  def: Pick<DemoScenario, 'doneWhen' | 'followUp'>,
  run: RunStep[],
  progress: Progress,
  now: Date,
  /** Marsa has asked the owner to reply YES (D6) and is waiting. */
  confirmationAsked = false,
): ScenarioView {
  const first = run.find((s) => s.step === 1);
  if (!first) return IDLE;
  const traces = new Set(run.map((s) => s.traceId));
  const started = first.at.getTime();
  const base = {
    runId: first.runId,
    traceId: first.traceId,
    messageId: first.messageId,
    followUpReady: false,
  };
  const actions = progress.actions.filter((a) => traces.has(a.traceId));
  const done = actions
    .filter((a) => def.doneWhen.includes(a.action))
    .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  const failures = progress.failures.filter((f) => traces.has(f.traceId));
  const unrecorded = failures
    .map((f) => ({ at: f.at, missing: f.error ? /^No recording for (\S+)/.exec(f.error) : null }))
    .find((f) => f.missing);
  // Offline mode met an AI call never recorded (09 §3.5): record the scenario again in live mode. Shown
  // even when the crew finished on a written fallback, so the demo checklist still catches it.
  if (unrecorded?.missing)
    return {
      ...base,
      status: 'not_recorded',
      elapsedMs: unrecorded.at.getTime() - started,
      detail: `Not recorded: ${unrecorded.missing[1]}`,
    };
  if (done) return { ...base, status: 'done', elapsedMs: done.at.getTime() - started, detail: done.action };
  const failure = failures[0];
  if (failure)
    return {
      ...base,
      status: 'failed',
      elapsedMs: failure.at.getTime() - started,
      detail: `${failure.jobName}${failure.error ? `: ${failure.error.slice(0, 160)}` : ''}`,
    };
  const message = first.messageId ? progress.messages.find((m) => m.id === first.messageId) : undefined;
  if (message?.status === 'failed')
    return { ...base, status: 'failed', elapsedMs: null, detail: 'The email could not be processed' };
  const tookFollowUp = run.some((s) => s.step > 1);
  if (def.followUp && !tookFollowUp) {
    const ready =
      def.followUp.readyWhen === 'message_processed'
        ? message?.status === 'processed' || message?.status === 'needs_review'
        : confirmationAsked;
    if (ready)
      return {
        ...base,
        status: 'waiting',
        elapsedMs: null,
        detail: `Ready for "${def.followUp.label}"`,
        followUpReady: true,
      };
  }
  const latest = Math.max(started, ...run.map((s) => s.at.getTime()), ...actions.map((a) => a.at.getTime()));
  return {
    ...base,
    status: 'running',
    elapsedMs: now.getTime() - started,
    detail: now.getTime() - latest > STUCK_AFTER_MS ? 'No progress for 10 minutes: open the trace' : null,
  };
}

/** "12 s", "1 min 05 s". */
export function elapsedLabel(ms: number | null): string {
  if (ms === null || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}
