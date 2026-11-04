import { approvalsRepo, quotesRepo, rateRequestsRepo, writeAudit } from '@marsa/db';
import { priceFromPartnerRates } from '../pricing-officer/partner-rates';
import type { PricingOutcome } from '../pricing-officer/price-quote';
import type { ProcurementDeps } from './request-rates';

// A person picks another offer than the one recommended (02 §3.7 step 6, B252): the quote is priced
// again from it. A draft still waiting for approval is withdrawn and drafted again; a quote already sent
// to the customer is not changed here (a revised quote is its own approval).

export type UseOfferOutcome = PricingOutcome | { kind: 'refused'; reason: string };

export async function useOffer(
  deps: ProcurementDeps,
  input: { rateRequestId: string; responseId: string | null; by: string },
): Promise<UseOfferOutcome> {
  const { scope, now } = deps;
  const request = await rateRequestsRepo.requestByIdWithQuote(scope, input.rateRequestId);
  if (!request?.quoteId) return { kind: 'refused', reason: 'The rate request was not found' };
  const quote = await quotesRepo.getQuoteDetail(scope, request.quoteId);
  if (!quote) return { kind: 'refused', reason: 'The quote was not found' };
  if (!['needs_rates', 'draft', 'pending_approval'].includes(quote.status))
    return { kind: 'refused', reason: `${quote.number} was already sent: draft a revised quote instead` };
  const offers = await rateRequestsRepo.responsesOf(scope, request.id);
  if (input.responseId && !offers.some((o) => o.id === input.responseId))
    return { kind: 'refused', reason: 'That offer is not part of this request' };
  // Approved and about to go (queued, or held by a sending limit): pricing again would send two quotes.
  const subject = { subjectType: 'quote', subjectId: quote.id, kind: 'send_quote' as const };
  if (await approvalsRepo.decidedForSubject(scope, subject))
    return {
      kind: 'refused',
      reason: `${quote.number} was approved and is going out: draft a revised quote instead`,
    };
  if (quote.status === 'pending_approval') {
    const pending = await approvalsRepo.pendingForSubject(scope, subject);
    if (
      pending &&
      !(await approvalsRepo.cancelApproval(scope, pending.id, `${input.by} picked another offer`, now))
    )
      return { kind: 'refused', reason: 'The draft was decided meanwhile' };
  }
  // Stored only once the old draft is out of the way, so a refusal leaves the pick as it was.
  await rateRequestsRepo.chooseResponse(scope, request.id, input.responseId, now);
  await quotesRepo.setQuoteStatus(scope, quote.id, { status: 'needs_rates', now });
  await writeAudit(scope, {
    action: 'rate_request.offer_chosen',
    summary: `${input.by} picked an offer for ${quote.number} (${request.ref})`,
    subjectType: 'quote',
    subjectId: quote.id,
    details: { rateRequestId: request.id, responseId: input.responseId },
    feed: true,
  });
  return priceFromPartnerRates(deps, { quoteId: quote.id });
}
