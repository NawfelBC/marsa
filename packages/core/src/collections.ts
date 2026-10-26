import { businessDaysBetween } from './sales';
import type { Weekday } from './enums';
import { localDateString } from './time';

// The Credit Controller's rules (02 §3.11), all code: which invoices are overdue, the reminder step per
// customer (friendly → firm → final by days overdue), at most one reminder per customer per 5 working
// days, each step once, escalation to a person after the final one; disputed invoices, customers
// excluded from automatic reminders and promised payments are left alone.

export type ReminderStep = 'friendly' | 'firm' | 'final';
export const REMINDER_STEPS: ReminderStep[] = ['friendly', 'firm', 'final'];

export interface ArInvoice {
  id: string;
  number: string;
  /** YYYY-MM-DD. */
  dueDate: string;
  currency: string;
  totalMinor: number;
  balanceMinor: number;
  status: 'open' | 'partially_paid' | 'paid' | 'overdue' | 'disputed' | 'written_off';
}

export interface OverdueInvoice extends ArInvoice {
  daysOverdue: number;
}

const DAY = 86_400_000;

/** Overdue: due before today, something still owed, not disputed, paid or written off (02 §3.11 step 1). */
export function overdueInvoices(invoices: ArInvoice[], today: string): OverdueInvoice[] {
  return invoices
    .filter(
      (i) =>
        i.dueDate < today &&
        i.balanceMinor > 0 &&
        i.status !== 'disputed' &&
        i.status !== 'paid' &&
        i.status !== 'written_off',
    )
    .map((i) => ({ ...i, daysOverdue: Math.round((Date.parse(today) - Date.parse(i.dueDate)) / DAY) }))
    .sort((a, b) => b.daysOverdue - a.daysOverdue);
}

/** The steps a cadence of 1–3 thresholds has: the last one is always "final". */
const STEPS_FOR: Record<number, ReminderStep[]> = {
  1: ['final'],
  2: ['friendly', 'final'],
  3: ['friendly', 'firm', 'final'],
};

/** The step reached by days overdue against the cadence (`[3, 10, 20]`), or null before the first. */
export function stepFor(daysOverdue: number, cadence: number[]): ReminderStep | null {
  const steps = STEPS_FOR[cadence.length] ?? REMINDER_STEPS;
  let reached: ReminderStep | null = null;
  cadence.forEach((days, i) => {
    if (daysOverdue >= days) reached = steps[i] ?? 'final';
  });
  return reached;
}

export type ReminderPlan =
  | {
      action: 'none';
      reason: 'nothing_overdue' | 'not_yet' | 'excluded' | 'promised' | 'too_soon' | 'escalated';
    }
  | { action: 'remind'; step: ReminderStep; invoices: OverdueInvoice[] }
  | { action: 'escalate'; invoices: OverdueInvoice[] };

/**
 * What to do for one customer today (02 §3.11 step 2). `last` is the latest reminder sent or drafted
 * (its step and when), `escalatedAt` when the case went to a person.
 */
export function reminderPlan(input: {
  invoices: ArInvoice[];
  now: Date;
  timeZone: string;
  cadence: number[];
  workingDays: Weekday[];
  publicHolidays: string[];
  /** "No automatic reminders" (a key account): skipped, listed in the report. */
  excluded: boolean;
  /** A promised payment date (PDC or "will pay on 5 Nov"), YYYY-MM-DD. */
  promisedUntil: string | null;
  last: { step: ReminderStep; at: Date } | null;
  escalatedAt: Date | null;
}): ReminderPlan {
  const today = localDateString(input.now, input.timeZone);
  const overdue = overdueInvoices(input.invoices, today);
  if (overdue.length === 0) return { action: 'none', reason: 'nothing_overdue' };
  if (input.excluded) return { action: 'none', reason: 'excluded' };
  if (input.promisedUntil && input.promisedUntil >= today) return { action: 'none', reason: 'promised' };
  if (input.escalatedAt) return { action: 'none', reason: 'escalated' };
  const calendar = {
    timeZone: input.timeZone,
    workingDays: input.workingDays,
    publicHolidays: input.publicHolidays,
  };
  const rested = !input.last || businessDaysBetween(input.last.at, input.now, calendar) >= 5;
  // After the final reminder: a person takes over, once the customer had 5 working days to answer.
  if (input.last?.step === 'final')
    return rested ? { action: 'escalate', invoices: overdue } : { action: 'none', reason: 'too_soon' };
  const step = stepFor(overdue[0]!.daysOverdue, input.cadence);
  if (!step) return { action: 'none', reason: 'not_yet' };
  const lastIndex = input.last ? REMINDER_STEPS.indexOf(input.last.step) : -1;
  // Each step once: a customer already reminded at this step waits for the next one.
  if (REMINDER_STEPS.indexOf(step) <= lastIndex) return { action: 'none', reason: 'not_yet' };
  if (!rested) return { action: 'none', reason: 'too_soon' };
  return { action: 'remind', step, invoices: overdue };
}

/** The totals a statement and a reminder show, per currency (02 §3.11 step 3). */
export function statementTotals(
  invoices: OverdueInvoice[],
): Array<{ currency: string; balanceMinor: number }> {
  const totals = new Map<string, number>();
  for (const i of invoices) totals.set(i.currency, (totals.get(i.currency) ?? 0) + i.balanceMinor);
  return [...totals.entries()].map(([currency, balanceMinor]) => ({ currency, balanceMinor }));
}

/** "Paid on {date} — reminder not sent": the executor's re-check (02 §3.11 step 5, D10). */
export function stillOwed(invoiceIds: string[], current: ArInvoice[]): boolean {
  return current.some((i) => invoiceIds.includes(i.id) && i.balanceMinor > 0 && i.status !== 'paid');
}

export interface ExcludedCustomer {
  name: string;
  invoices: number;
  /** What is overdue, per currency (largest first). */
  overdue: Array<{ currency: string; minor: number }>;
}

/**
 * Customers flagged "no automatic reminders" who have something overdue (02 §3.11 edge case: skipped by
 * the Credit Controller and listed in the report, so a person follows them up). Largest balance first.
 */
export function excludedFromReminders(
  customers: Array<{ name: string; noAutoReminders: boolean; invoices: ArInvoice[] }>,
  today: string,
): ExcludedCustomer[] {
  return customers
    .filter((c) => c.noAutoReminders)
    .map((c) => {
      const overdue = overdueInvoices(c.invoices, today);
      const byCurrency = new Map<string, number>();
      for (const i of overdue) byCurrency.set(i.currency, (byCurrency.get(i.currency) ?? 0) + i.balanceMinor);
      return {
        name: c.name,
        invoices: overdue.length,
        overdue: [...byCurrency.entries()]
          .map(([currency, minor]) => ({ currency, minor }))
          .sort((a, b) => b.minor - a.minor),
      };
    })
    .filter((c) => c.invoices > 0)
    .sort((a, b) => (b.overdue[0]?.minor ?? 0) - (a.overdue[0]?.minor ?? 0));
}
