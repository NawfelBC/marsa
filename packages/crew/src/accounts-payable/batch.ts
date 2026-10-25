import { createHash } from 'node:crypto';
import { formatMoney } from '@marsa/core/format';
import { toBase } from '@marsa/core/invoices';
import { localDateString } from '@marsa/core/time';
import { supplierInvoicesRepo } from '@marsa/db';
import { proposeApproval } from '../shared/propose';
import type { PayablesDeps } from './process-invoice';

// The day's batch of clean invoices (02 §2.5.1, D8): every invoice whose checks all passed goes into one
// `post_supplier_invoice` approval at `invoices.invoiceBatchTime`, so the queue shows one item, not
// fourteen. A person may remove invoices before approving. Flagged invoices always have their own.

export async function prepareBatch(
  deps: PayablesDeps,
  input: { timeZone: string },
): Promise<{ approvalId: string; count: number; totalMinor: number } | null> {
  const ready = await supplierInvoicesRepo.readyToPost(deps.scope);
  if (ready.length === 0) return null;
  const fx = deps.rules.invoices.fx;
  const totalMinor = ready.reduce((s, i) => s + toBase(Number(i.totalMinor ?? 0), i.currency, fx), 0);
  const day = localDateString(deps.now, input.timeZone);
  const result = await proposeApproval(
    {
      scope: deps.scope,
      notifier: deps.notifier,
      rules: deps.rules,
      now: deps.now,
      ...(deps.log ? { log: deps.log } : {}),
    },
    {
      crewRoleKey: 'accounts_payable_officer',
      kind: 'post_supplier_invoice',
      title: `All checks passed · ready to post ${ready.length} invoice${ready.length === 1 ? '' : 's'}`,
      summary: `${formatMoney(totalMinor, fx.base)} in total`,
      payload: { invoiceIds: ready.map((i) => i.id) },
      evidence: { batch: true, count: ready.length, totalMinor },
      amountMinor: totalMinor,
      currency: fx.base,
      // The same invoices on the same day are one batch, however often it is prepared; invoices ready
      // later make the next batch.
      idempotencyKey: `post_supplier_invoice:batch:${day}:${createHash('sha256')
        .update(
          ready
            .map((i) => i.id)
            .sort()
            .join(','),
        )
        .digest('hex')
        .slice(0, 16)}`,
      auditSummary: `Accounts Payable Officer prepared today's batch: ${ready.length} invoices, ${formatMoney(totalMinor, fx.base)}`,
    },
  );
  if (result.created) {
    await supplierInvoicesRepo.setStatus(
      deps.scope,
      ready.map((i) => i.id),
      'pending_approval',
      deps.now,
      ['ready_to_post'],
    );
  }
  return { approvalId: result.id, count: ready.length, totalMinor };
}
