import type { QuoteOption } from '@marsa/core/freight';
import { quotePreferences } from '@marsa/core/memory';
import { displayOrganizationName } from '@marsa/core/names';
import { approvalsRepo, inboxRepo, memoryRepo, quotesRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { draftQuoteReply, orderedForCustomer, type PricingDeps } from './price-quote';

// A rule confirmed after a quote was drafted (09 §1.5 Al Majid: "confirming the rule and re-drafting
// puts Option B first"): the customer's quotes still waiting for approval are drafted again with the
// options in the rule's order. Only drafts nobody has edited: a person's words are never overwritten.
// Prices do not change; the letters stay with their options.

export interface RedraftOutcome {
  redrafted: string[];
}

export async function redraftForRule(
  deps: PricingDeps,
  input: { memoryId: string },
): Promise<RedraftOutcome> {
  const { scope, now } = deps;
  const item = await memoryRepo.getMemoryItem(scope, input.memoryId);
  if (!item || item.kind !== 'rule' || !item.active || !item.confirmedAt) return { redrafted: [] };
  const order = quotePreferences([item.action]).optionOrder;
  if (!order || item.crewRoleKey !== 'pricing_officer') return { redrafted: [] };
  const organizationId = item.scope.organizationId ?? null;
  const waiting = (await approvalsRepo.pendingQueue(scope)).filter(
    (a) => a.kind === 'send_quote' && a.crewRoleKey === 'pricing_officer',
  );
  const tenant = await tenantsRepo.getTenant(scope);
  const redrafted: string[] = [];
  for (const approval of waiting) {
    const payload = approval.payload as { quoteId?: string; message?: Record<string, unknown> };
    if (!payload.quoteId || !payload.message) continue;
    const quote = await quotesRepo.getQuoteDetail(scope, payload.quoteId);
    if (!quote?.requestMessageId || !quote.validUntil) continue;
    if (organizationId && quote.customerId !== organizationId) continue;
    const options = quote.options as unknown as QuoteOption[];
    // Each quote's own order: a customer's rule wins over a rule for everyone (codeRulesFor's order).
    const ordered = await orderedForCustomer(scope, options, quote.customerId, now);
    if (ordered.every((o, i) => o.id === options[i]?.id)) continue;
    const message = await inboxRepo.getForProcessing(scope, quote.requestMessageId);
    if (!message) continue;
    const evidence = approval.evidence as { requestSummary?: string; assumptions?: string[] };
    const reply = await draftQuoteReply(deps, {
      quote: { id: quote.id, number: quote.number },
      message,
      customer: quote.customerId
        ? { id: quote.customerId, name: displayOrganizationName(quote.customerName ?? 'Customer') }
        : null,
      language: payload.message.language === 'ar' ? 'ar' : 'en',
      tenantName: tenant.name,
      summary:
        evidence.requestSummary ??
        `${quote.originName ?? quote.originCode} to ${quote.destinationName ?? quote.destinationCode}`,
      options: ordered,
      validUntil: quote.validUntil,
      assumptions: Array.isArray(evidence.assumptions) ? evidence.assumptions : [],
    });
    const message2 = {
      ...payload.message,
      body: reply.body,
      ...(reply.subject ? { subject: reply.subject } : {}),
    };
    const replaced = await approvalsRepo.replacePendingDraft(scope, {
      id: approval.id,
      payload: { ...payload, message: message2 },
      evidence: {
        ...approval.evidence,
        redraftedForRule: item.instruction ?? item.title,
        draftSimplified: reply.simplified,
        // The quote is saved again below at `now`: that is the version this draft shows. Keeping the first
        // draft's version would refuse every approve as "changed since it was drafted".
        subjectVersion: now.toISOString(),
      },
      now,
    });
    if (!replaced) continue;
    await quotesRepo.saveQuotePricing(scope, quote.id, {
      options: ordered.map((o) => ({ ...o })),
      chargeableWeightKg: quote.chargeableWeightKg === null ? null : Number(quote.chargeableWeightKg),
      validUntil: quote.validUntil,
      status: quote.status,
      now,
    });
    await writeAudit(scope, {
      action: 'quote.redrafted',
      summary: `Pricing Officer drafted ${quote.number} again with the rule "${item.instruction ?? item.title}"`,
      subjectType: 'quote',
      subjectId: quote.id,
      details: { approvalId: approval.id, order: ordered.map((o) => o.id) },
      aiCallId: reply.aiCallId,
      feed: true,
    });
    redrafted.push(approval.id);
  }
  return { redrafted };
}
