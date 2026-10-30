import type { AiRuntime } from '@marsa/ai';
import {
  moneyReviewDue,
  quoteLineCode,
  reviewShipmentMoney,
  type BilledItem,
  type CostItem,
  type QuotedLine,
} from '@marsa/core/cost-control';
import { formatMoney } from '@marsa/core/format';
import { floorFor } from '@marsa/core/freight';
import { displayOrganizationName } from '@marsa/core/names';
import type { Rules } from '@marsa/core/rules';
import { costControlRepo, pricingRepo, writeAudit, type TenantDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { AiUnavailable } from '../operations-coordinator/process-message';
import { chargeCodesFor } from '../shared/charge-codes';
import { crewTask, emitCrewEvent } from '../shared/live';
import { proposeApproval } from '../shared/propose';

// The Cost Controller (02 §3.10): once a shipment is invoiced, closed or a week past delivery, compare
// what it cost (supplier invoice lines, credit notes netted) with what was billed (customer invoice
// lines), by charge code, in the base currency. Code finds unbilled extra costs, costs above the quote
// and a margin under the floor; each unbilled item becomes a `bill_unbilled_cost` approval (once).

export interface CostDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

export type ReviewOutcome =
  | { kind: 'not_found' | 'not_due' }
  | { kind: 'reviewed'; unbilled: number; belowFloor: boolean; proposed: string[] };

export async function reviewShipment(deps: CostDeps, shipmentId: string): Promise<ReviewOutcome> {
  const { scope, rules, now } = deps;
  const inputs = await costControlRepo.moneyInputs(scope, shipmentId);
  if (!inputs) return { kind: 'not_found' };
  const { shipment } = inputs;
  const customerInvoiced = inputs.billed.length > 0;
  if (
    !moneyReviewDue({
      stage: shipment.stage,
      customerInvoiced,
      deliveredAt: shipment.closedAt ?? inputs.deliveredAt ?? shipment.ata,
      now,
    })
  )
    return { kind: 'not_due' };

  const task = await crewTask(
    scope,
    {
      roleKey: 'cost_controller',
      kind: 'margin.scan',
      title: `${shipment.ref} · money review`,
      subjectType: 'shipment',
      subjectId: shipmentId,
      href: `/app/shipments/${shipment.ref}`,
    },
    deps.log,
  );
  await task.step(
    `Comparing ${inputs.costs.length === 1 ? '1 supplier invoice' : `${inputs.costs.length} supplier invoices`} with what was billed`,
    { stage: 'read' },
  );
  const ctx = {
    tenantId: scope.tenantId,
    traceId: scope.ctx.traceId,
    crewRoleKey: 'cost_controller' as const,
    anchor: deps.anchor ?? null,
  };
  const ai = { scope, ai: deps.ai, rules, ...(deps.jobId ? { jobId: deps.jobId } : {}) };
  // Lines without a code are mapped (cache first, then the AI), per supplier and per customer.
  const costs: CostItem[] = [];
  for (const inv of inputs.costs) {
    const uncoded = inv.lines.map((l) => (l.chargeCode ? '' : l.description));
    const mapped = uncoded.some(Boolean)
      ? await chargeCodesFor(ai, ctx, {
          organizationId: inv.supplierId,
          sourceKind: 'supplier_invoice',
          descriptions: uncoded,
        })
      : [];
    inv.lines.forEach((l, i) =>
      costs.push({
        chargeCode: l.chargeCode ?? mapped[i] ?? null,
        description: l.description,
        amountMinor: l.amountMinor,
        currency: inv.currency,
        credit: inv.documentKind === 'credit_note',
        ref: inv.id,
      }),
    );
  }
  const billed: BilledItem[] = [];
  for (const inv of inputs.billed) {
    const uncoded = inv.lines.map((l) => (l.chargeCode ? '' : l.description));
    const mapped = uncoded.some(Boolean)
      ? await chargeCodesFor(ai, ctx, {
          organizationId: inv.customerId,
          sourceKind: 'customer_invoice',
          descriptions: uncoded,
        })
      : [];
    inv.lines.forEach((l, i) =>
      billed.push({
        chargeCode: l.chargeCode ?? mapped[i] ?? null,
        description: l.description,
        amountMinor: l.amountMinor,
        currency: inv.currency,
      }),
    );
  }

  // A billing proposal executed is billed (the instruction is in the export, the invoice may follow).
  const decisions = await costControlRepo.billingDecisions(scope, shipmentId);
  for (const [code, d] of decisions)
    if (d.status === 'executed')
      billed.push({
        chargeCode: code,
        description: 'Billing instruction',
        amountMinor: d.amountMinor,
        currency: d.currency ?? review0Currency(inputs),
      });

  // What the accepted quote priced in: its cost lines (by charge code) and every code it covered.
  const codes = rules.invoices.chargeCodes.map((c) => c.code);
  const option = (inputs.quote?.option ?? null) as Record<string, unknown> | null;
  const costLines = Array.isArray(option?.costLines)
    ? (option.costLines as Array<Record<string, unknown>>)
    : [];
  const engineLines = Array.isArray(option?.lines) ? (option.lines as Array<Record<string, unknown>>) : [];
  const quoted: QuotedLine[] = [
    ...costLines
      .filter((l) => typeof l.chargeCode === 'string' && typeof l.amountMinor === 'number')
      .map((l) => ({
        chargeCode: l.chargeCode as string,
        costMinor: l.amountMinor as number,
        currency: String(l.currency ?? 'AED'),
      })),
    ...engineLines.flatMap((l) => {
      const code = typeof l.code === 'string' ? quoteLineCode(l.code, codes) : null;
      return code && typeof l.costMinor === 'number'
        ? [{ chargeCode: code, costMinor: l.costMinor, currency: String(option?.currency ?? 'AED') }]
        : [];
    }),
  ];
  const includedCodes = [...new Set(quoted.map((q) => q.chargeCode))];

  const floor = shipment.mode
    ? floorFor(
        await pricingRepo.marginRulesOf(scope),
        {
          mode: shipment.mode,
          customerId: shipment.customerId,
          originCode: shipment.originCode ?? '',
          destinationCode: shipment.destinationCode ?? '',
        },
        rules.pricing.minimumMarginPercent,
      )
    : rules.pricing.minimumMarginPercent;
  const computed = reviewShipmentMoney({
    costs,
    billed,
    quoted: quoted.length ? quoted : null,
    includedCodes,
    floorPercent: floor,
    fx: rules.invoices.fx,
    unbilledMinimumMinor: rules.invoices.unbilledMinimumMinor,
    expectedCostThreshold: rules.invoices.expectedCostThreshold,
  });
  // A cost a person chose not to bill is not a finding any more (it stays a cost in the margin).
  const review = {
    ...computed,
    unbilled: computed.unbilled.filter((u) => decisions.get(u.chargeCode)?.status !== 'rejected'),
  };
  await costControlRepo.saveMoneyReview(scope, { shipmentId, review, floorPercent: floor, now });

  // Each unbilled item once: one proposed before (waiting, rejected, expired) is not proposed again.
  const customer = shipment.customerName ? displayOrganizationName(shipment.customerName) : 'the customer';
  const openInvoice = inputs.billed.find((b) => b.status === 'open' || b.status === 'partially_paid') ?? null;
  const proposed: string[] = [];
  for (const u of review.unbilled) {
    const key = `bill_unbilled_cost:${shipmentId}:${u.chargeCode}`;
    if (decisions.has(u.chargeCode)) continue;
    const amount = formatMoney(u.amountMinor, review.currency);
    const result = await proposeApproval(
      { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
      {
        crewRoleKey: 'cost_controller',
        kind: 'bill_unbilled_cost',
        title: `Bill ${amount} of ${u.description.toLowerCase()} to ${customer}`,
        summary: `${amount} of ${u.description.toLowerCase()} is a real cost on ${shipment.ref}. Add it to ${customer}'s invoice?`,
        payload: {
          shipmentId,
          customerId: shipment.customerId,
          customerInvoiceId: openInvoice?.id ?? null,
          chargeCode: u.chargeCode,
          description: u.description,
          amountMinor: u.amountMinor,
          currency: review.currency,
          costIds: u.refs,
        },
        evidence: {
          shipmentRef: shipment.ref,
          costTotalMinor: review.costTotalMinor,
          billedTotalMinor: review.billedTotalMinor,
          markupPercent: review.markupPercent,
          quoteNumber: inputs.quote?.number ?? null,
        },
        subjectType: 'shipment',
        subjectId: shipmentId,
        shipmentId,
        organizationId: shipment.customerId,
        amountMinor: u.amountMinor,
        currency: review.currency,
        idempotencyKey: key,
        auditSummary: `Cost Controller found ${amount} of ${u.description.toLowerCase()} not billed on ${shipment.ref}`,
      },
    );
    proposed.push(result.id);
    // A concrete catch for "Money protected": a real cost found not billed, linked to its shipment.
    if (result.created)
      await emitCrewEvent(
        scope,
        {
          type: 'catch',
          roleKey: 'cost_controller',
          kind: 'unbilled',
          amountMinor: u.amountMinor,
          currency: review.currency,
          caption: `Cost Controller found ${u.description.toLowerCase()} not billed on ${shipment.ref}`,
          href: `/app/shipments/${shipment.ref}`,
          source: `approval:${result.id}`,
        },
        deps.log,
      );
  }
  await task.step(
    review.unbilled.length
      ? `${review.unbilled.length === 1 ? '1 cost' : `${review.unbilled.length} costs`} not billed to ${customer}`
      : 'Nothing unbilled',
    { stage: 'check' },
  );
  if (proposed[0]) await task.waiting(proposed[0], 'Asked you to bill it');
  else await task.done(review.belowFloor ? 'Margin under the floor' : 'Nothing unbilled');
  await writeAudit(scope, {
    action: 'margin.scanned',
    summary: `Cost Controller checked the money on ${shipment.ref}: ${review.unbilled.length ? `${review.unbilled.length} unbilled ${review.unbilled.length === 1 ? 'cost' : 'costs'}` : 'nothing unbilled'}${review.belowFloor ? ', margin under the floor' : ''}`,
    subjectType: 'shipment',
    subjectId: shipmentId,
    feed: review.unbilled.length > 0 || review.belowFloor,
  });
  return { kind: 'reviewed', unbilled: review.unbilled.length, belowFloor: review.belowFloor, proposed };
}

/** `margin.scan_closing` (daily): every shipment due a look (02 §3.10 trigger). */
export async function scanClosing(deps: CostDeps): Promise<{ reviewed: number; unbilled: number }> {
  let reviewed = 0;
  let unbilled = 0;
  for (const s of await costControlRepo.shipmentsToReview(deps.scope, deps.now)) {
    try {
      const out = await reviewShipment(deps, s.id);
      if (out.kind === 'reviewed') {
        reviewed++;
        unbilled += out.unbilled;
      }
    } catch (error) {
      // One shipment's failure never stops the others; tomorrow's scan tries it again.
      deps.log?.warn({ event: 'margin.review_failed', shipmentRef: s.ref, err: error });
      // An AI outage is the job's to retry, for every shipment.
      if (error instanceof AiUnavailable) throw error;
    }
  }
  return { reviewed, unbilled };
}

/** The currency billing is counted in when an approval carries none: the shipment's invoices'. */
function review0Currency(inputs: {
  billed: Array<{ currency: string }>;
  costs: Array<{ currency: string }>;
}): string {
  return inputs.billed[0]?.currency ?? inputs.costs[0]?.currency ?? 'AED';
}
