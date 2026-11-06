import { policyOn } from '@marsa/core/rules';
import { followUpStep } from '@marsa/core/freight';
import { quotesRepo, rateRequestsRepo, writeAudit } from '@marsa/db';
import { proposeApproval } from '../shared/propose';
import { tellSales } from '../shared/tell-sales';
import type { ProcurementDeps } from './request-rates';

// What happens while suppliers are asked (02 §3.7 steps 4 and 7, B253): a supplier still silent
// `followUpAfterBusinessHours` working hours after the request gets one polite follow-up (an approval,
// like every email out), and one still silent that long after the follow-up is flagged to a person. Working
// hours are the company's days and hours. A request nobody answered is extended once with the sales team
// told, then closed and the quote handed to a person. Run by `rates.deadline_check`.

const SETTLED = new Set(['sent', 'won', 'lost', 'expired', 'cancelled']);

/** Drafts follow-ups and flags silent suppliers; returns how many follow-ups were drafted. */
export async function chaseSlowPartners(deps: ProcurementDeps): Promise<number> {
  const { scope, rules, now } = deps;
  const rows = await rateRequestsRepo.awaitingReplies(scope, now);
  const byRequest = new Map<string, typeof rows>();
  for (const r of rows) byRequest.set(r.id, [...(byRequest.get(r.id) ?? []), r]);
  const g = rules.general;
  const clock = {
    timeZone: deps.timeZone,
    workingDays: g.workingDays,
    publicHolidays: g.publicHolidays,
    workdayStart: g.workdayStart,
    workdayEnd: g.workdayEnd,
  };
  let drafted = 0;
  for (const suppliers of byRequest.values()) {
    const request = suppliers[0]!;
    const sentAt = typeof request.lane.sentAt === 'string' ? new Date(request.lane.sentAt) : null;
    if (!sentAt) continue;
    // Once the quote went to the customer (or ended), chasing a price helps nobody; a late reply is still
    // read and kept (B256).
    const quote = request.quoteId ? await quotesRepo.getQuoteDetail(scope, request.quoteId) : null;
    if (quote && SETTLED.has(quote.status)) continue;
    const lane = `${String(request.lane.origin ?? '')} to ${String(request.lane.destination ?? '')}`;
    const chased: string[] = [];
    const flagged: string[] = [];
    for (const p of suppliers) {
      const step = followUpStep({
        sentAt,
        chasedAt: p.chasedAt,
        now,
        hours: rules.procurement.followUpAfterBusinessHours,
        clock,
      });
      if (step === 'flag') {
        flagged.push(p.partnerName);
        await rateRequestsRepo.markFlagged(scope, request.id, [p.partnerId], now);
        continue;
      }
      // To the people the request went to (B271), else the company's first address.
      const picks = (
        (p.routing as { picks?: Array<{ id: string | null; name: string; email: string }> } | null)?.picks ??
        []
      ).filter((x) => typeof x.email === 'string' && x.email.includes('@'));
      const to = picks.length
        ? picks.map((x) => ({ email: x.email, name: x.name, contactId: x.id }))
        : p.emails[0]
          ? [{ email: p.emails[0], name: p.partnerName, contactId: null }]
          : [];
      if (step !== 'follow_up' || to.length === 0) continue;
      const person = to.length === 1 && to[0]!.name !== p.partnerName ? to[0]!.name : null;
      await proposeApproval(
        {
          scope,
          notifier: deps.notifier,
          rules,
          now,
          ...(deps.log ? { log: deps.log } : {}),
          ...(deps.execute ? { execute: deps.execute } : {}),
        },
        {
          crewRoleKey: 'procurement_officer',
          kind: 'send_email',
          // A routine chase (02 §3.7 step 4): once, in fixed words, to the address the request went to.
          policy: policyOn(rules, 'autoSendRoutineChases') ? 'autoSendRoutineChases' : null,
          title: `Follow up ${p.partnerName} on ${request.ref}`,
          summary: `No reply in ${rules.procurement.followUpAfterBusinessHours} working hours`,
          payload: {
            message: {
              channel: 'email',
              fromMailboxId: null,
              to,
              subject: `RE: [${request.ref}] Rate request: ${lane}`,
              body: [
                person ? `Dear ${person},` : `Dear ${p.partnerName} team,`,
                '',
                `Just following up on our rate request ${request.ref} (${lane}). Could you send your offer when you can? If you cannot quote this one, a short "no" helps us too.`,
                '',
                'Thank you.',
              ].join('\n'),
              language: 'en',
            },
          },
          evidence: { ref: request.ref, sentAt: sentAt.toISOString() },
          subjectType: 'rate_request',
          subjectId: request.id,
          shipmentId: null,
          idempotencyKey: `rate_chase:${request.id}:${p.partnerId}`,
          aiCallId: null,
          auditSummary: `Procurement Officer drafted a follow-up to ${p.partnerName} (${request.ref})`,
        },
      );
      chased.push(p.partnerId);
      drafted++;
    }
    await rateRequestsRepo.markChased(scope, request.id, chased, now);
    if (flagged.length) {
      flagged.sort((x, y) => x.localeCompare(y));
      await tellSales(deps, request.quoteId, {
        title: `${flagged.join(', ')} ${flagged.length === 1 ? 'has' : 'have'} not answered ${request.ref}`,
        body: 'No reply after a follow-up. Call them, or go ahead with the offers in.',
      });
      await writeAudit(scope, {
        action: 'rate_request.no_reply',
        summary: `No reply after a follow-up: ${flagged.join(', ')} (${request.ref})`,
        subjectType: 'rate_request',
        subjectId: request.id,
        feed: true,
      });
    }
  }
  return drafted;
}

/** Nobody answered by the deadline: it was extended once, and the sales team hears so. */
export async function noRepliesYet(
  deps: ProcurementDeps,
  request: { ref: string; quoteId: string | null },
  newDeadline: Date,
): Promise<void> {
  await tellSales(deps, request.quoteId, {
    title: `No partner has answered ${request.ref} yet`,
    body: `Waiting until ${new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: deps.timeZone }).format(newDeadline)}, then it goes to a person.`,
  });
}

/** Still nobody after the extension: the request closes and the quote goes to a person. */
export async function noRepliesClosed(
  deps: ProcurementDeps,
  request: { id: string; ref: string; quoteId: string | null },
): Promise<void> {
  await rateRequestsRepo.updateRequest(deps.scope, request.id, { status: 'closed', now: deps.now });
  if (request.quoteId) {
    await quotesRepo.setQuoteStatus(deps.scope, request.quoteId, {
      status: 'draft',
      handedToPersonReason: `No partner answered ${request.ref}: price it by hand`,
      now: deps.now,
    });
  }
  await writeAudit(deps.scope, {
    action: 'rate_request.closed_unanswered',
    summary: `Procurement Officer closed ${request.ref}: no partner answered`,
    subjectType: 'rate_request',
    subjectId: request.id,
    feed: true,
  });
  await tellSales(deps, request.quoteId, {
    title: `No partner answered ${request.ref}`,
    body: 'The quote needs a person to price it.',
  });
}
