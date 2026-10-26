import { createHash } from 'node:crypto';
import { requiredRoleFor } from '@marsa/core/approvals';
import { formatMoney } from '@marsa/core/format';
import { toBase } from '@marsa/core/invoices';
import { policyOn } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import { supplierInvoicesRepo } from '@marsa/db';
import { proposeApproval } from '../shared/propose';
import type { PayablesDeps } from './process-invoice';

// The day's batch of clean invoices (02 §2.5.1, D8): every invoice whose checks all passed goes into one
// `post_supplier_invoice` approval at `invoices.invoiceBatchTime`, so the queue shows one item, not
// fourteen. A person may remove invoices before approving. Flagged invoices always have their own. With
// the clean-invoice policy unlocked (02 §2.5.3), a batch within the staff limit is posted without a person.

export async function prepareBatch(
  deps: PayablesDeps,
  input: { timeZone: string },
): Promise<{ approvalId: string; count: number; totalMinor: number } | null> {
  // Claimed first: a batch prepared at the same moment by the 16:00 job and by "Post all" gets none twice.
  const ready = await supplierInvoicesRepo.claimReadyToPost(deps.scope, deps.now);
  if (ready.length === 0) return null;
  const fx = deps.rules.invoices.fx;
  const totalMinor = ready.reduce((s, i) => s + toBase(Number(i.totalMinor ?? 0), i.currency, fx), 0);
  const day = localDateString(deps.now, input.timeZone);
  const ids = ready.map((i) => i.id);
  // Only a total that is known in the base currency: an invoice in a currency without a rate is never
  // posted by policy, whatever its converted total looks like.
  const convertible = ready.every((i) => i.currency === fx.base || fx.rates[i.currency] !== undefined);
  const withinStaffLimit =
    convertible &&
    requiredRoleFor({ kind: 'post_supplier_invoice', amountMinor: totalMinor }, deps.rules) === 'staff';
  try {
    const result = await proposeApproval(
      {
        scope: deps.scope,
        notifier: deps.notifier,
        rules: deps.rules,
        now: deps.now,
        ...(deps.log ? { log: deps.log } : {}),
        ...(deps.execute ? { execute: deps.execute } : {}),
      },
      {
        crewRoleKey: 'accounts_payable_officer',
        kind: 'post_supplier_invoice',
        policy:
          withinStaffLimit && policyOn(deps.rules, 'autoPostCleanInvoices') ? 'autoPostCleanInvoices' : null,
        title: `All checks passed · ready to post ${ready.length} invoice${ready.length === 1 ? '' : 's'}`,
        summary: `${formatMoney(totalMinor, fx.base)} in total`,
        payload: { invoiceIds: ids },
        evidence: { batch: true, count: ready.length, totalMinor },
        amountMinor: totalMinor,
        currency: fx.base,
        // The same invoices on the same day are one batch, however often it is prepared.
        idempotencyKey: `post_supplier_invoice:batch:${day}:${createHash('sha256')
          .update([...ids].sort().join(','))
          .digest('hex')
          .slice(0, 16)}`,
        auditSummary: `Accounts Payable Officer prepared today's batch: ${ready.length} invoices, ${formatMoney(totalMinor, fx.base)}`,
      },
    );
    return { approvalId: result.id, count: ready.length, totalMinor };
  } catch (e) {
    // Nothing holds them if the approval could not be made: back to "ready to post".
    await supplierInvoicesRepo.setStatus(deps.scope, ids, 'ready_to_post', deps.now, ['pending_approval']);
    throw e;
  }
}
