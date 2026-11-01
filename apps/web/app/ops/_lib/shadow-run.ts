import { importsInProgress, type ImportProgressInput } from '@marsa/core/rate-memory';
import { opsShort } from './format';

// When the /ops company page may start a shadow run or a re-extraction. The page disables the buttons with
// this reason and the actions refuse with it, so the two never disagree. One shadow run at a time per
// company: pg-boss has no "one queued or running per key" policy, so the queue's own job is the lock.

export type ShadowRunJob = { state: 'queued' | 'running'; since: Date } | { state: 'failed' } | null;

export function shadowRunBlock(
  input: { imports: readonly ImportProgressInput[]; shadow: ShadowRunJob },
  now: Date,
): string | null {
  if (input.shadow && input.shadow.state !== 'failed')
    return `A shadow run is in progress (started ${opsShort(input.shadow.since, now)}): the report appears below when it is ready.`;
  if (importsInProgress(input.imports, now))
    return 'Wait until the import is done: prices are still being read.';
  if (input.imports.length === 0) return 'Import past emails first.';
  return null;
}
