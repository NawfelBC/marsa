import type { TaskAction } from './rules';

// The results report's derived numbers (02 §2.12): the hours of staff time freed (an estimate from the
// tenant's minutes-per-task table) and the "before and after" table against the diagnostic baseline,
// with the change written the way the mockup says it ("14× faster", "+36 points", "every quote").

/** Σ tasks × minutes per task ÷ 60, rounded to whole hours ("~186 h, estimated"). */
export function hoursFreed(
  byAction: Map<string, number>,
  minutesPerTask: Partial<Record<TaskAction, number>>,
): number {
  let minutes = 0;
  for (const [action, n] of byAction) minutes += n * (minutesPerTask[action as TaskAction] ?? 0);
  return Math.round(minutes / 60);
}

export type BaselineValue = number | 'not_measured' | 'spot_checks' | undefined;

export interface BeforeAfterRow {
  key: string;
  label: string;
  before: string;
  now: string;
  change: string | null;
  /** The change is good news (the chip's tone). */
  better: boolean;
}

const pct = (v: number) => `${Math.round(v)}%`;

/** "3 h 20 min", "14 min". */
export function durationText(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export interface PeriodMeasures {
  medianFirstReplySeconds: number | null;
  answeredSameDayPercent: number | null;
  followedUpPercent: number | null;
  documentErrorsCaught: number;
  invoicesCheckedPercent: number | null;
}

/**
 * The table rows (02 §2.12): each measure against its baseline. A measure without a baseline shows
 * "not measured" and its value as new; percentages compare in points; reply time as "N× faster".
 */
export function beforeAfter(
  measures: PeriodMeasures,
  baseline: Record<string, BaselineValue>,
): BeforeAfterRow[] {
  const rows: BeforeAfterRow[] = [];
  const reply = baseline.medianFirstReplySeconds;
  if (measures.medianFirstReplySeconds !== null) {
    const now = measures.medianFirstReplySeconds;
    const before = typeof reply === 'number' ? reply : null;
    const times = before && now > 0 ? Math.round(before / now) : null;
    rows.push({
      key: 'medianFirstReply',
      label: 'Median first reply to a quote request',
      before: before !== null ? durationText(before) : 'not measured',
      now: durationText(now),
      change:
        times && times >= 2
          ? `${times}× faster`
          : before !== null
            ? now <= before
              ? 'faster'
              : 'slower'
            : 'new',
      better: before === null || now <= before,
    });
  }
  /** Percentages compare in points; reaching 100% from below may read as words ("every quote"). */
  const points = (key: string, label: string, now: number | null, everyText: string | null) => {
    if (now === null) return;
    const before = baseline[key];
    const b = typeof before === 'number' ? before : null;
    const diff = b !== null ? Math.round(now - b) : null;
    rows.push({
      key,
      label,
      before: b !== null ? pct(b) : before === 'spot_checks' ? 'spot checks' : 'not measured',
      now: pct(now),
      change:
        everyText && Math.round(now) >= 100 && (b === null || b < 100)
          ? everyText
          : diff !== null
            ? `${diff >= 0 ? '+' : ''}${diff} points`
            : 'new',
      better: b === null || now >= b,
    });
  };
  points(
    'answeredSameDayPercent',
    'Quote requests answered the same day',
    measures.answeredSameDayPercent,
    null,
  );
  points('followedUpPercent', 'Quotes followed up', measures.followedUpPercent, 'every quote');
  const docBefore = baseline.documentErrorsCaught;
  rows.push({
    key: 'documentErrorsCaught',
    label: 'Document errors caught before filing',
    before: typeof docBefore === 'number' ? String(docBefore) : 'not measured',
    now: String(measures.documentErrorsCaught),
    change:
      typeof docBefore === 'number'
        ? `${measures.documentErrorsCaught - docBefore >= 0 ? '+' : ''}${measures.documentErrorsCaught - docBefore}`
        : 'new',
    better: true,
  });
  points(
    'invoicesCheckedPercent',
    'Supplier invoices checked line by line',
    measures.invoicesCheckedPercent,
    'all of them',
  );
  return rows;
}
