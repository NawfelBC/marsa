import { callAi } from '@marsa/ai';
import { formatMoney } from '@marsa/core/format';
import { fullDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { localDateString } from '@marsa/core/time';
import { approvalsRepo, creditRepo, inboxRepo, organizationsRepo, writeAudit } from '@marsa/db';
import { AiUnavailable } from '../operations-coordinator/process-message';
import type { CreditDeps } from './reminders';

// A customer's email about money owed (02 §3.11 edge cases), read by `payment.read_reply`: a dispute
// marks the invoices it names disputed and stops reminders for them; a promised day ("will pay on 5
// Nov", a dated cheque) snoozes reminders until then; "we paid" asks finance to look. Reminders still
// waiting for approval are withdrawn in each case. What the AI read is acted on only when it is sure
// and its words are in the email; anything else goes to finance as it is.

export type ReplyOutcome =
  | { kind: 'not_found' | 'not_a_customer' | 'nothing_owed' }
  | { kind: 'disputed'; invoices: string[] }
  | { kind: 'promised'; until: string }
  | { kind: 'paid' | 'told_finance' | 'ignored' };

const SURE = 0.8;

export async function readPaymentReply(deps: CreditDeps, messageId: string): Promise<ReplyOutcome> {
  const { scope, now, timeZone, rules } = deps;
  const message = await inboxRepo.getForProcessing(scope, messageId);
  if (!message || message.direction !== 'inbound') return { kind: 'not_found' };
  const customer = message.organizationId
    ? await organizationsRepo.getOrganization(scope, message.organizationId)
    : null;
  if (!customer || !(customer.kind === 'customer' || customer.roles.includes('customer')))
    return { kind: 'not_a_customer' };
  const open = await creditRepo.openInvoicesOf(scope, customer.id);
  if (open.length === 0) return { kind: 'nothing_owed' };
  const name = displayOrganizationName(customer.name);
  const today = localDateString(now, timeZone);
  const answer = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'credit_controller',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'payment.read_reply',
    input: {
      customer: { name },
      today,
      openInvoices: open.slice(0, 30).map((i) => ({
        number: i.number,
        dueDate: fullDate(i.dueDate),
        balance: formatMoney(i.balanceMinor, i.currency, { decimals: 'always' }),
      })),
      reply: { subject: message.subject, bodyText: (message.bodyText ?? '').slice(0, 8000) },
    },
    subject: { type: 'message', id: messageId },
    memoryScope: { organizationId: customer.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!answer.ok && answer.error.retryable) throw new AiUnavailable(answer.error.message);
  const tell = async (title: string, body: string | null) => {
    const finance = rules.escalation.financeUserId;
    if (!finance) return;
    await deps.notifier
      .notify({
        tenantId: scope.tenantId,
        recipients: [{ userId: finance }],
        channels: ['in_app'],
        kind: 'system',
        title,
        body,
        link: `/app/inbox/${messageId}`,
        traceId: scope.ctx.traceId,
      })
      .catch((error: unknown) => deps.log?.warn({ event: 'ar.reply_notify_failed', err: error }));
  };
  if (!answer.ok || answer.confidence < SURE || answer.data.intent === 'question') {
    // Unsure, or a question for a person (a copy, the bank details): finance reads it as it is.
    await tell(`${name} wrote about their invoices`, answer.ok ? answer.data.notes : message.subject);
    return { kind: 'told_finance' };
  }
  const reply = answer.data;
  const withdraw = async (note: string) => {
    for (const r of await creditRepo.pendingReminders(scope, customer.id))
      await approvalsRepo.cancelApproval(scope, r.id, note, now);
  };
  if (reply.intent === 'dispute') {
    // The invoices named; with none named and only one owed, that one. Otherwise finance picks.
    const named = open.filter((i) => reply.invoiceNumbers.includes(i.number));
    const disputed = named.length ? named : open.length === 1 ? open : [];
    if (disputed.length === 0) {
      await tell(`${name} disputes an invoice but did not say which`, reply.notes ?? reply.quote);
      await withdraw('The customer disputes an invoice');
      return { kind: 'told_finance' };
    }
    const numbers = disputed.map((i) => i.number);
    await creditRepo.markDisputed(scope, {
      invoiceIds: disputed.map((i) => i.id),
      now,
      summary: `Credit Controller marked ${numbers.join(', ')} disputed: ${name} wrote "${reply.quote ?? ''}"`,
    });
    await withdraw(`The customer disputes ${numbers.join(', ')}`);
    await tell(
      `${name} disputes ${numbers.join(', ')}: no more reminders for ${numbers.length === 1 ? 'it' : 'them'}`,
      reply.notes ?? reply.quote,
    );
    return { kind: 'disputed', invoices: numbers };
  }
  if (reply.intent === 'promise' && reply.promisedDate) {
    await creditRepo.setPromise(scope, customer.id, reply.promisedDate, now);
    await withdraw(`The customer promised to pay on ${fullDate(reply.promisedDate)}`);
    await writeAudit(scope, {
      action: 'collections.promised',
      summary: `${name} promised to pay on ${fullDate(reply.promisedDate)}; reminders wait until then`,
      subjectType: 'organization',
      subjectId: customer.id,
      feed: true,
    });
    return { kind: 'promised', until: reply.promisedDate };
  }
  if (reply.intent === 'paid') {
    // The balance comes from the accounting system, never from the email: finance checks the payment.
    await withdraw('The customer says it is paid');
    await tell(`${name} says they paid: check the payment`, reply.notes ?? reply.quote);
    return { kind: 'paid' };
  }
  return { kind: 'ignored' };
}
