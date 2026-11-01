import { importProgress, importProgressText, type ImportProgressInput } from '@marsa/core/rate-memory';
import { StatusDot } from '@marsa/ui';

// An import's status in the Settings › Connections and /ops lists: done only once every email is read for
// prices (core `importProgress`). `now` is wall time: progress compares real timestamps, not a demo clock.

const TONE = {
  reading_emails: 'info',
  reading_prices: 'info',
  done: 'ok',
  stalled: 'warn',
  failed: 'crit',
} as const;

export function ImportStatus({ row, now }: { row: ImportProgressInput; now: Date }) {
  const progress = importProgress(row, now);
  return <StatusDot tone={TONE[progress.state]}>{importProgressText(progress)}</StatusDot>;
}
