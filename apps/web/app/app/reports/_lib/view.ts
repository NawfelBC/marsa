import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { formatMoney, formatNumber } from '@marsa/core/format';
import type { BeforeAfterRow } from '@marsa/core/reports';
import { TASK_ACTIONS, type TaskAction } from '@marsa/core/rules';
import { addDays, weekdayOf } from '@marsa/core/time';

// What the Reports page shows (02 §2.12) from a stored report: the period in the URL, the headline
// figures, the bars per day, the crew ranking, the before-and-after rows and the narrative.

export type ReportKind = 'week' | 'month';

/** "2026-W43" → the Monday of ISO week 43; "2026-10" → the 1st of October. Null when not a period. */
export function parsePeriod(value: string): { kind: ReportKind; start: string } | null {
  const week = /^(\d{4})-W(\d{2})$/.exec(value);
  if (week) {
    const year = Number(week[1]);
    const n = Number(week[2]);
    if (n < 1 || n > 53) return null;
    // ISO week 1 holds 4 January.
    const jan4 = `${year}-01-04`;
    const offset = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(weekdayOf(jan4));
    return { kind: 'week', start: addDays(addDays(jan4, -offset), (n - 1) * 7) };
  }
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month && Number(month[2]) >= 1 && Number(month[2]) <= 12)
    return { kind: 'month', start: `${value}-01` };
  return null;
}

/** The URL segment of a report period ("2026-W43", "2026-10"). */
export function periodSlug(kind: ReportKind, start: string, week: number): string {
  return kind === 'month' ? start.slice(0, 7) : `${start.slice(0, 4)}-W${String(week).padStart(2, '0')}`;
}

export interface Narrative {
  headline: string;
  paragraphs: string[];
  highlights: string[];
}

export interface ReportView {
  label: string;
  tasks: string;
  hours: string;
  caught: string;
  bars: Array<{ label: string; value: string; percent: number; top: boolean }>;
  crew: Array<{ name: string; value: string; percent: number }>;
  table: BeforeAfterRow[];
  baselineText: string | null;
  narrative: { en: Narrative; ar: Narrative } | null;
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const dayMonth = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** "8 to 19 September", or "8 September to 2 October". */
export function rangeText(from: string, to: string): string {
  return from.slice(5, 7) === to.slice(5, 7)
    ? `${Number(from.slice(8, 10))} to ${dayMonth(to)}`
    : `${dayMonth(from)} to ${dayMonth(to)}`;
}

export function reportView(
  report: {
    periodKind: ReportKind;
    periodStart: string;
    periodEnd: string;
    metrics: Record<string, unknown>;
    narrative: Record<string, unknown> | null;
  },
  currency: string,
): ReportView {
  const m = report.metrics;
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  const perDay = Array.isArray(m.perDay) ? (m.perDay as Array<{ date: string; tasks: number }>) : [];
  // Every day of the period, with zero for days without tasks.
  const days: Array<{ date: string; tasks: number }> = [];
  for (let d = report.periodStart; d <= report.periodEnd; d = addDays(d, 1)) {
    days.push({ date: d, tasks: perDay.find((p) => p.date === d)?.tasks ?? 0 });
  }
  const max = Math.max(1, ...days.map((d) => d.tasks));
  const byCrew = Array.isArray(m.byCrew) ? (m.byCrew as Array<{ roleKey: CrewRoleKey; tasks: number }>) : [];
  const top = byCrew.slice(0, 5);
  const others = byCrew.slice(5);
  const crewMax = Math.max(1, ...byCrew.map((c) => c.tasks));
  const crew = [
    ...top.map((c) => ({
      name: CREW[c.roleKey]?.title ?? c.roleKey,
      value: formatNumber(c.tasks),
      percent: (c.tasks / crewMax) * 100,
    })),
    ...(others.length
      ? [
          {
            name: `Others (${others.length})`,
            value: formatNumber(others.reduce((s, c) => s + c.tasks, 0)),
            percent: (others.reduce((s, c) => s + c.tasks, 0) / crewMax) * 100,
          },
        ]
      : []),
  ];
  const from = typeof m.baselineFrom === 'string' ? m.baselineFrom : null;
  const to = typeof m.baselineTo === 'string' ? m.baselineTo : null;
  const narrative = report.narrative as { en?: Narrative; ar?: Narrative } | null;
  return {
    label: typeof m.label === 'string' ? m.label : report.periodStart,
    tasks: formatNumber(num(m.tasks)),
    hours: `~${formatNumber(num(m.hoursFreed))} h`,
    caught: formatMoney(num(m.errorsCaughtMinor), currency),
    bars: days.map((d) => ({
      label:
        report.periodKind === 'week'
          ? DAYS[['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(weekdayOf(d.date))]!
          : String(Number(d.date.slice(8, 10))),
      value: formatNumber(d.tasks),
      percent: (d.tasks / max) * 100,
      top: d.tasks === max && d.tasks > 0,
    })),
    crew,
    table: Array.isArray(m.table) ? (m.table as BeforeAfterRow[]) : [],
    baselineText: from && to ? rangeText(from, to) : null,
    narrative: narrative?.en && narrative.ar ? { en: narrative.en, ar: narrative.ar } : null,
  };
}

const TASK_LABELS: Record<TaskAction, string> = {
  'message.processed': 'Email linked to its shipment',
  'document.extracted': 'Document read',
  'document.checked': 'Documents cross-checked',
  'invoice.checked': 'Supplier invoice checked',
  'quote.drafted': 'Quote drafted',
  'chase.drafted': 'Chase drafted',
  'followup.drafted': 'Follow-up drafted',
  'rate_request.drafted': 'Rate request drafted',
  'rate_reply.parsed': 'Partner rate read',
  'whatsapp.answered': 'WhatsApp answered',
  'reminder.drafted': 'Payment reminder drafted',
  'brief.sent': 'Morning brief',
  'report.composed': 'Results report',
  'tender.priced': 'Tender priced',
  'knowledge.answered': 'Question answered',
  'margin.scanned': 'Margin checked',
  'checkin.drafted': 'Customer check-in drafted',
};

/** The minutes-per-task table behind "~N h, estimated" (02 §2.12 info tooltip), in the tenant's settings. */
export function minutesTable(minutesPerTask: Partial<Record<TaskAction, number>>): string[] {
  return TASK_ACTIONS.filter((a) => (minutesPerTask[a] ?? 0) > 0).map(
    (a) => `${TASK_LABELS[a]}: ${minutesPerTask[a]} min`,
  );
}
