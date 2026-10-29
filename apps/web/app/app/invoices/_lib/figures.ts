import 'server-only';
import { toBase } from '@marsa/core/invoices';
import { localDay, monthName, periodSoFar, quarterSoFar, untilReal } from '@marsa/core/metrics';
import type { Rules } from '@marsa/core/rules';
import { metrics, supplierInvoicesRepo, type TenantDb } from '@marsa/db';
import { accountingLabel } from '@marsa/integrations';
import { clock } from '@/lib/server';
import type { InvoicePeriod } from './list-query';

// What sits beside the Invoices list (design/screens/Invoices): the period's figures and the clean
// invoices waiting to be posted in today's batch. Every figure comes from the database.

export interface InvoiceFigures {
  period: InvoicePeriod;
  /** "October", "Today", "This quarter". */
  label: string;
  stats: metrics.InvoiceStats;
  accounting: string;
  /** Clean invoices, in the base currency; a live batch approval holds them once prepared (D8). */
  ready: { count: number; totalMinor: number; batchApprovalId: string | null };
  batchTime: string;
  base: string;
}

export async function loadFigures(
  scope: TenantDb,
  input: { period: InvoicePeriod; now: Date; timeZone: string; rules: Rules; isDemo: boolean },
): Promise<InvoiceFigures> {
  const { now, timeZone: tz, rules } = input;
  const window = untilReal(
    input.period === 'today'
      ? localDay(now, tz)
      : input.period === 'quarter'
        ? quarterSoFar(now, tz)
        : periodSoFar('month', now, tz, rules.general.workdayStart),
    clock.now(),
  );
  const [stats, readyRows, batch, accounting] = await Promise.all([
    metrics.invoiceStats(scope, window),
    supplierInvoicesRepo.readyToPost(scope),
    supplierInvoicesRepo.pendingBatch(scope),
    accountingLabel(scope, input.isDemo),
  ]);
  const fx = rules.invoices.fx;
  return {
    period: input.period,
    label:
      input.period === 'today' ? 'Today' : input.period === 'quarter' ? 'This quarter' : monthName(now, tz),
    stats,
    accounting,
    ready: batch
      ? { count: batch.count, totalMinor: batch.totalMinor, batchApprovalId: batch.id }
      : {
          count: readyRows.length,
          totalMinor: readyRows.reduce((s, i) => s + toBase(Number(i.totalMinor ?? 0), i.currency, fx), 0),
          batchApprovalId: null,
        },
    batchTime: rules.invoices.invoiceBatchTime,
    base: fx.base,
  };
}
