import { draftLanguage } from '@marsa/core/drafts';
import { callAi, type PromptInput } from '@marsa/ai';
import { formatMoney } from '@marsa/core/format';
import { displayOrganizationName } from '@marsa/core/names';
import { outcomeAction } from '@marsa/core/sales';
import { inboxRepo, organizationsRepo, quotesRepo, salesRepo, writeAudit } from '@marsa/db';
import { reviseQuote } from '../pricing-officer/revise';
import { tellSales } from '../shared/tell-sales';
import { longDay, type SalesDeps } from './followups';

// A customer's answer to a quote (02 §3.8 replies): found by the thread or the quote number, read by the
// AI (`quote.classify_outcome`), and acted on by code: a sure "yes" books it (a shipment opens), a sure
// "no" records the reason, anything less sure waits for a salesperson to confirm, a request for a better
// price or a question goes to the team. Any answer withdraws the follow-up still waiting.

export type QuoteReplyOutcome =
  | { kind: 'not_a_reply' | 'not_found' | 'unreadable' }
  | { kind: 'won' | 'lost'; quoteId: string; applied: boolean; shipmentRef: string | null }
  | { kind: 'revision' | 'open' | 'question'; quoteId: string };

const QUOTE_NUMBER = /\bQ-\d{3,7}\b/gi;

/** Quote numbers a message names ("Q-1194"), upper-case. */
export function quoteNumbersIn(text: string): string[] {
  return [...new Set([...text.matchAll(QUOTE_NUMBER)].map((m) => m[0].toUpperCase()))];
}

export async function handleQuoteReply(
  deps: SalesDeps,
  input: { messageId: string },
): Promise<QuoteReplyOutcome> {
  const { scope, now } = deps;
  const message = await inboxRepo.getForProcessing(scope, input.messageId);
  if (!message || message.direction !== 'inbound') return { kind: 'not_found' };
  const quote = await salesRepo.quoteForReply(scope, {
    threadId: message.threadId,
    organizationId: message.organizationId,
    numbers: quoteNumbersIn(`${message.subject ?? ''}\n${message.bodyText ?? ''}`),
    // On WhatsApp there is no thread: the customer's one quote of the last 14 days (02 §3.8).
    ...(message.channel === 'whatsapp' ? { recentSince: new Date(now.getTime() - 14 * 86_400_000) } : {}),
  });
  if (!quote) return { kind: 'not_a_reply' };
  await salesRepo.cancelPendingFollowups(scope, quote.id, 'The customer answered', now);

  const options = quote.options.map((o, i) => ({
    label: typeof o.label === 'string' ? o.label : `Option ${String.fromCharCode(65 + i)}`,
    sellTotal:
      typeof o.totalMinor === 'number' && typeof o.currency === 'string'
        ? formatMoney(o.totalMinor, o.currency)
        : '—',
  }));
  const customer = quote.customerId ? await organizationsRepo.getOrganization(scope, quote.customerId) : null;
  const read = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'sales_coordinator',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'quote.classify_outcome',
    input: {
      quote: {
        number: quote.number,
        options,
        validUntil: quote.validUntil ? longDay(quote.validUntil) : null,
      },
      reply: { from: message.fromAddress, bodyText: (message.bodyText ?? '').slice(0, 4_000) },
      language: draftLanguage(deps.rules, customer?.preferredLanguage),
    } satisfies PromptInput<'quote.classify_outcome'>,
    subject: { type: 'quote', id: quote.id },
    memoryScope: { organizationId: quote.customerId },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!read.ok) {
    if (read.error.retryable) throw new Error(`quote.classify_outcome: ${read.error.message}`);
    await tellSales(deps, quote.id, {
      title: `${quote.number}: the customer answered`,
      body: message.subject ?? null,
    });
    return { kind: 'unreadable' };
  }
  const name = customer ? displayOrganizationName(customer.name) : 'The customer';
  const action = outcomeAction(
    {
      outcome: read.data.outcome,
      chosenOptionLabel: read.data.chosenOptionLabel,
      lostReason: read.data.lostReason,
      confidence: read.confidence ?? read.data.confidence,
    },
    options.map((o) => o.label),
  );
  const audit = (summary: string, details: Record<string, unknown> = {}) =>
    writeAudit(scope, {
      action: 'quote.reply_read',
      summary,
      subjectType: 'quote',
      subjectId: quote.id,
      details: { messageId: message.id, outcome: read.data.outcome, ...details },
      aiCallId: read.aiCallId,
      feed: true,
    });

  if (action.kind === 'won' || action.kind === 'lost') {
    if (!action.apply) {
      // Not sure enough to record: the quote shows it for a person to confirm (06 §8.3).
      await salesRepo.setSuggestedOutcome(
        scope,
        quote.id,
        {
          outcome: action.kind,
          optionIndex: action.kind === 'won' ? action.optionIndex : null,
          reason: action.kind === 'lost' ? action.reason : null,
          quote: read.data.reasonQuote,
          messageId: message.id,
          at: now.toISOString(),
        },
        now,
      );
      await tellSales(deps, quote.id, {
        title: `${quote.number} looks ${action.kind}: please confirm`,
        body: read.data.reasonQuote ?? message.subject ?? null,
      });
      await audit(`Sales Coordinator read ${name}'s reply to ${quote.number} as ${action.kind}, to confirm`);
      return { kind: action.kind, quoteId: quote.id, applied: false, shipmentRef: null };
    }
    const result = await quotesRepo.recordOutcome(scope, quote.id, {
      outcome: action.kind,
      reason: action.kind === 'lost' ? action.reason : null,
      selectedOptionIndex: action.kind === 'won' ? action.optionIndex : null,
      shipmentId: quote.shipmentId,
      newShipment:
        action.kind === 'won' && !quote.shipmentId && quote.mode
          ? {
              mode: quote.mode,
              direction: quote.direction ?? 'export',
              stage: 'booked',
              customerId: quote.customerId,
              originCode: quote.originCode,
              originName: quote.originName,
              destinationCode: quote.destinationCode,
              destinationName: quote.destinationName,
              bookedAt: now,
            }
          : null,
      now,
    });
    if (!result.ok) return { kind: action.kind, quoteId: quote.id, applied: false, shipmentRef: null };
    await salesRepo.setSuggestedOutcome(scope, quote.id, null, now);
    await tellSales(deps, quote.id, {
      title:
        action.kind === 'won'
          ? `${quote.number} won${result.openedRef ? `: shipment ${result.openedRef} booked` : ''}`
          : `${quote.number} lost (${action.reason.replace(/_/g, ' ')})`,
      body: read.data.reasonQuote,
    });
    await audit(`Sales Coordinator recorded ${quote.number} as ${action.kind} from ${name}'s reply`, {
      shipmentRef: result.openedRef,
    });
    return { kind: action.kind, quoteId: quote.id, applied: true, shipmentRef: result.openedRef };
  }
  if (action.kind === 'open') {
    // "We'll confirm next week": the next follow-up waits a week.
    await salesRepo.snoozeFollowups(scope, quote.id, new Date(now.getTime() + 7 * 86_400_000), now);
    await audit(`${name} is still deciding on ${quote.number}: follow-ups wait a week`);
    return { kind: 'open', quoteId: quote.id };
  }
  // "Can you do better?": the Pricing Officer revises at the margin floor, or drafts a polite hold.
  const revision =
    action.kind === 'revision' ? await reviseQuote(deps, { quoteId: quote.id, messageId: message.id }) : null;
  await tellSales(deps, quote.id, {
    title:
      revision?.kind === 'revised'
        ? `${name} asked for a better price on ${quote.number}: a revised quote at the margin floor is ready`
        : revision?.kind === 'hold'
          ? `${name} asked for a better price on ${quote.number}: already at the floor, a reply is drafted`
          : action.kind === 'revision'
            ? `${name} asks for a better price or another option on ${quote.number}`
            : `${name} replied to ${quote.number}`,
    body: read.data.reasonQuote ?? message.subject ?? null,
  });
  await audit(
    action.kind === 'revision'
      ? `${name} asked for a revision of ${quote.number}`
      : `${name} replied to ${quote.number}: a person answers`,
  );
  return { kind: action.kind, quoteId: quote.id };
}
