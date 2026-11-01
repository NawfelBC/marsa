import { importsInProgress, type ImportProgressInput } from '@marsa/core/rate-memory';
import { opsShort } from './format';

// When the /ops company page may start a shadow run or a re-extraction. The page disables the buttons with
// this reason and the actions refuse with it, so the two never disagree. One shadow run at a time per
// company: pg-boss has no "one queued or running per key" policy, so the queue's own job is the lock.

export type ShadowRunJob =
  | { state: 'queued'; since: Date }
  | { state: 'running'; since: Date; lastActivityAt: Date }
  | { state: 'failed' }
  | null;

/**
 * A run calls the AI every few seconds; with no call for this long its worker is gone (a restart or a
 * deploy) while pg-boss still says "active" until the job expires hours later. It no longer holds the lock.
 */
export const SHADOW_STALL_MINUTES = 10;

/** Minutes a "running" run has been silent, when that long means it stopped; else null. */
export function shadowRunStalled(shadow: ShadowRunJob, now: Date): number | null {
  if (shadow?.state !== 'running') return null;
  const minutes = Math.floor((now.getTime() - shadow.lastActivityAt.getTime()) / 60_000);
  return minutes >= SHADOW_STALL_MINUTES ? minutes : null;
}

/** A run queued or making progress: the lock is held. */
export function shadowRunActive(shadow: ShadowRunJob, now: Date): boolean {
  return shadow !== null && shadow.state !== 'failed' && shadowRunStalled(shadow, now) === null;
}

export function shadowRunBlock(
  input: { imports: readonly ImportProgressInput[]; shadow: ShadowRunJob },
  now: Date,
): string | null {
  if (input.shadow && input.shadow.state !== 'failed' && shadowRunActive(input.shadow, now))
    return `A shadow run is in progress (started ${opsShort(input.shadow.since, now)}): the report appears below when it is ready.`;
  if (importsInProgress(input.imports, now))
    return 'Wait until the import is done: prices are still being read.';
  if (input.imports.length === 0) return 'Import past emails first.';
  return null;
}
