import { draftLanguage } from '@marsa/core/drafts';
import { callAi, type AiRuntime } from '@marsa/ai';
import { overdueInvoices, reminderPlan, statementTotals, type ReminderStep } from '@marsa/core/collections';
import { formatMoney } from '@marsa/core/format';
import { toBase } from '@marsa/core/invoices';
import { fullDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import type { Rules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import { creditRepo, tenantsRepo, usersRepo, writeAudit, type TenantDb } from '@marsa/db';
import type { FileStorage, Notifier, ReceivablesReader } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { AiUnavailable } from '../operations-coordinator/process-message';
import { recordTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';
import { storeStatement } from './statement';

// The Credit Controller (02 §3.11): every working day at 10:00, balances are refreshed from the
// accounting system, then each customer who owes money gets what code's cadence says: a friendly, firm
// or final reminder drafted for approval with the statement attached, or, after the final one, the
// account handed to a person. Disputed invoices, customers excluded from automatic reminders and
// promised payments are left alone. The AI writes the words only; every amount and date is code's.

export interface CreditDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  /** The tenant's accounting system, when it holds receivables (Zoho Books); null for the demo. */
  accounting: ReceivablesReader | null;
  rules: Rules;
  now: Date;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

const LEVEL: Record<ReminderStep, 1 | 2 | 3> = { friendly: 1, firm: 2, final: 3 };

export type CustomerOutcome =
  | { kind: 'drafted'; approvalId: string; step: ReminderStep }
  | { kind: 'escalated' }
  | { kind: 'skipped'; reason: string };

export interface ScanResult {
  synced: number;
  drafted: number;
  escalated: number;
  /** Customers flagged "no automatic reminders" who owe money: listed for a person (02 §3.11). */
  excluded: string[];
  /** Customers with nobody to write to. */
  noContact: string[];
}

/** Balances refreshed from the accounting system before anything is decided (02 §3.11 step 1). */
export async function syncBalances(deps: CreditDeps, numbers: string[]): Promise<number> {
  if (!deps.accounting || numbers.length === 0) return 0;
  const balances = await deps.accounting.invoiceBalances(numbers);
  if (!balances.ok) {
    // Yesterday's balances are still the best there is; the executor re-checks before sending (D10).
    deps.log?.warn({ event: 'ar.sync_failed', err: balances.error.message });
    return 0;
  }
  return balances.value ? creditRepo.applyBalances(deps.scope, balances.value, deps.now) : 0;
}

export async function scanOverdue(deps: CreditDeps): Promise<ScanResult> {
  const before = await creditRepo.customersOwing(deps.scope);
  const synced = await syncBalances(
    deps,
    before.flatMap((c) => c.invoices.map((i) => i.number)),
  );
  const customers = synced ? await creditRepo.customersOwing(deps.scope) : before;
  const result: ScanResult = { synced, drafted: 0, escalated: 0, excluded: [], noContact: [] };
  for (const customer of customers) {
    try {
      const outcome = await remindCustomer(deps, customer);
      if (outcome.kind === 'drafted') result.drafted++;
      else if (outcome.kind === 'escalated') result.escalated++;
      else if (outcome.reason === 'excluded') result.excluded.push(displayOrganizationName(customer.name));
      else if (outcome.reason === 'no_contact') result.noContact.push(displayOrganizationName(customer.name));
    } catch (error) {
      // An AI outage is the job's to retry; anything else stops one customer, not the others.
      if (error instanceof AiUnavailable) throw error;
      deps.log?.warn({ event: 'ar.customer_failed', customerId: customer.id, err: error });
    }
  }
  if (result.drafted || result.escalated) {
    await writeAudit(deps.scope, {
      action: 'reminder.drafted',
      summary: `Credit Controller drafted ${result.drafted} payment reminder${result.drafted === 1 ? '' : 's'}${result.escalated ? ` and handed ${result.escalated} account${result.escalated === 1 ? '' : 's'} to finance` : ''}`,
      feed: true,
    });
  }
  return result;
}

/** One customer, as the cadence says today. */
export async function remindCustomer(
  deps: CreditDeps,
  customer: creditRepo.ArCustomer,
): Promise<CustomerOutcome> {
  const { scope, rules, now, timeZone } = deps;
  const today = localDateString(now, timeZone);
  const overdue = overdueInvoices(customer.invoices, today);
  // Everything settled: a case handed to a person is closed, so new debts start the cadence again.
  if (overdue.length === 0) {
    if (customer.escalatedAt) await creditRepo.setEscalated(scope, customer.id, null, now);
    return { kind: 'skipped', reason: 'nothing_overdue' };
  }
  const last = await creditRepo.lastReminder(
    scope,
    customer.id,
    overdue.map((i) => i.id),
  );
  if (last?.status === 'pending') return { kind: 'skipped', reason: 'waiting_for_approval' };
  const plan = reminderPlan({
    invoices: customer.invoices,
    now,
    timeZone,
    cadence: rules.collections.cadenceDaysOverdue,
    workingDays: rules.general.workingDays,
    publicHolidays: rules.general.publicHolidays,
    excluded: customer.noAutoReminders,
    promisedUntil: customer.promisedUntil,
    last: last ? { step: last.step, at: last.at } : null,
    escalatedAt: customer.escalatedAt,
  });
  if (plan.action === 'none') return { kind: 'skipped', reason: plan.reason };
  const name = displayOrganizationName(customer.name);
  const owed = customer.invoices.reduce(
    (sum, i) => sum + toBase(i.balanceMinor, i.currency, rules.invoices.fx),
    0,
  );
  const overLimit = customer.creditLimitMinor !== null && owed > customer.creditLimitMinor;
  const totals = statementTotals(plan.invoices)
    .map((t) => formatMoney(t.balanceMinor, t.currency, { decimals: 'always' }))
    .join(' + ');

  if (plan.action === 'escalate') {
    if (!rules.collections.escalateAfterFinal) return { kind: 'skipped', reason: 'escalation_off' };
    await creditRepo.setEscalated(scope, customer.id, now, now);
    const to = [rules.escalation.financeUserId, rules.escalation.salesUserId].filter((id): id is string =>
      Boolean(id),
    );
    if (to.length) {
      await deps.notifier
        .notify({
          tenantId: scope.tenantId,
          recipients: [...new Set(to)].map((userId) => ({ userId })),
          channels: ['in_app', 'email'],
          kind: 'system',
          title: `${name} has not paid after the final reminder: ${totals} overdue`,
          body: [
            `${plan.invoices.length} invoice${plan.invoices.length === 1 ? '' : 's'} overdue, the oldest by ${plan.invoices[0]!.daysOverdue} days. No more reminders will be drafted: a call is the next step.`,
            ...(overLimit
              ? [
                  `The account is over its credit limit: ${formatMoney(owed, rules.invoices.fx.base)} owed against ${formatMoney(customer.creditLimitMinor!, rules.invoices.fx.base)}.`,
                ]
              : []),
          ].join(' '),
          link: `/app/customers/${customer.id}`,
          traceId: scope.ctx.traceId,
        })
        .catch((error: unknown) => deps.log?.warn({ event: 'ar.escalation_notify_failed', err: error }));
    }
    await writeAudit(scope, {
      action: 'collections.escalated',
      summary: `Credit Controller handed ${name}'s overdue account (${totals}) to finance after the final reminder`,
      subjectType: 'organization',
      subjectId: customer.id,
      feed: true,
    });
    return { kind: 'escalated' };
  }

  const contact = await creditRepo.reminderContact(scope, customer.id);
  const channel = rules.collections.channels.find((c) =>
    c === 'email' ? Boolean(contact?.email) : Boolean(contact?.whatsappPhone),
  );
  if (!contact || !channel) return { kind: 'skipped', reason: 'no_contact' };

  const tenant = await tenantsRepo.getTenant(scope);
  const finance = rules.escalation.financeUserId
    ? await usersRepo.getUser(scope, rules.escalation.financeUserId)
    : null;
  const signature = finance ? `${finance.name}\nFinance, ${tenant.name}` : `Finance team\n${tenant.name}`;
  const issued = new Map(customer.invoices.map((i) => [i.id, i.issueDate]));
  const statement = rules.collections.attachStatement
    ? await storeStatement(scope, deps.storage, {
        company: { name: tenant.name, legalName: tenant.legalName ?? null },
        customer: name,
        dateText: fullDate(today),
        invoices: plan.invoices.map((i) => ({ ...i, issueDate: fullDate(issued.get(i.id) ?? i.dueDate) })),
        customerId: customer.id,
        dateKey: today,
      })
    : null;
  const language = draftLanguage(rules, customer.preferredLanguage);
  const level = LEVEL[plan.step];
  const lines = plan.invoices.map((i) => ({
    number: i.number,
    issueDate: fullDate(issued.get(i.id) ?? i.dueDate),
    dueDate: fullDate(i.dueDate),
    daysOverdue: i.daysOverdue,
    balance: formatMoney(i.balanceMinor, i.currency, { decimals: 'always' }),
    currency: i.currency,
  }));
  const drafted = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'credit_controller',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'reminder.draft',
    input: {
      customer: { name },
      contact: { name: contact.name },
      language,
      level,
      invoices: lines.slice(0, 30),
      totalOverdue: totals,
      statementAttached: statement !== null,
      staffSignature: signature,
    },
    memoryScope: { organizationId: customer.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!drafted.ok && drafted.error.retryable) throw new AiUnavailable(drafted.error.message);
  // A draft the checks refused becomes code's plain reminder: the same facts, nothing invented.
  const draft = drafted.ok
    ? { subject: drafted.data.subject, body: drafted.data.body }
    : fallbackReminder({
        name,
        contact: contact.name,
        level,
        lines,
        totals,
        statement: statement !== null,
        signature,
      });
  const attachments = statement ? [{ fileId: statement.fileId, filename: statement.filename }] : [];
  const message =
    channel === 'email'
      ? {
          channel: 'email' as const,
          fromMailboxId:
            (await tenantsRepo.mailboxFor(scope, 'accounts')) ??
            (await tenantsRepo.mailboxFor(scope, 'general')),
          to: [{ email: contact.email!, name: contact.name, contactId: contact.contactId }],
          subject: draft.subject,
          body: draft.body,
          language,
          attachments,
        }
      : {
          channel: 'whatsapp' as const,
          to: contact.whatsappPhone!,
          contactId: contact.contactId,
          body: draft.body,
          language,
          attachments,
        };
  const base = statementTotals(plan.invoices)[0]!;
  const step = plan.step;
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'credit_controller',
      kind: 'send_payment_reminder',
      title: `${step === 'friendly' ? 'Friendly' : step === 'firm' ? 'Firm' : 'Final'} payment reminder to ${name}: ${totals} overdue`,
      summary: `${plan.invoices.length} invoice${plan.invoices.length === 1 ? '' : 's'} overdue, the oldest by ${plan.invoices[0]!.daysOverdue} days${statement ? ' · statement attached' : ''}`,
      payload: {
        customerId: customer.id,
        invoiceIds: plan.invoices.map((i) => i.id),
        cadenceStep: level,
        message,
      },
      evidence: {
        step,
        invoices: plan.invoices.map((i) => ({
          number: i.number,
          dueDate: i.dueDate,
          daysOverdue: i.daysOverdue,
          balanceMinor: i.balanceMinor,
          currency: i.currency,
        })),
        totals: statementTotals(plan.invoices),
        statementFileId: statement?.fileId ?? null,
        overCreditLimit: overLimit,
        ...(drafted.ok ? {} : { draftedBy: 'template' }),
      },
      subjectType: 'organization',
      subjectId: customer.id,
      organizationId: customer.id,
      amountMinor: base.balanceMinor,
      currency: base.currency,
      idempotencyKey: `send_payment_reminder:${customer.id}:${level}:${today}`,
      auditSummary: `Credit Controller drafted a ${step} reminder to ${name} for ${totals}`,
    },
  );
  if (result.created)
    await recordTask(
      scope,
      {
        roleKey: 'credit_controller',
        kind: 'reminder.draft',
        title: `${name} · ${totals} overdue`,
        subjectType: 'organization',
        subjectId: customer.id,
        href: `/app/customers/${customer.id}`,
        steps: [
          {
            label: `${plan.invoices.length === 1 ? '1 invoice' : `${plan.invoices.length} invoices`} overdue · the oldest by ${plan.invoices[0]!.daysOverdue} days`,
            stage: 'check',
          },
          { label: `${step.charAt(0).toUpperCase()}${step.slice(1)} reminder is next`, stage: 'rule' },
          { label: `Reminder drafted${statement ? ' with the statement' : ''}`, stage: 'draft' },
        ],
        summary: 'Waiting for your approval',
        approvalId: result.id,
      },
      deps.log,
    );
  return { kind: 'drafted', approvalId: result.id, step };
}

function fallbackReminder(input: {
  name: string;
  contact: string | null;
  level: 1 | 2 | 3;
  lines: Array<{ number: string; dueDate: string; daysOverdue: number; balance: string }>;
  totals: string;
  statement: boolean;
  signature: string;
}) {
  const opening =
    input.level === 1
      ? 'These invoices seem to have slipped through. Could you arrange payment, or let us know if anything is unclear?'
      : input.level === 2
        ? 'These invoices are now well overdue. Please arrange payment, or send us a payment date this week.'
        : 'This is our final reminder before the account goes to our account manager. Please arrange payment or call us.';
  return {
    subject: `${input.name}: overdue invoices`,
    body: [
      `Dear ${input.contact ?? `${input.name} accounts team`},`,
      '',
      opening,
      '',
      ...input.lines.map((l) => `${l.number}, due ${l.dueDate}, ${l.daysOverdue} days overdue: ${l.balance}`),
      `Total overdue: ${input.totals}`,
      ...(input.statement ? ['', 'Our statement of account is attached.'] : []),
      '',
      input.signature,
    ].join('\n'),
  };
}
