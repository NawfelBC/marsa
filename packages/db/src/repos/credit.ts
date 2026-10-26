import type { ArInvoice, ReminderStep } from '@marsa/core/collections';
import { REMINDER_STEPS } from '@marsa/core/collections';
import { and, desc, eq, gt, inArray, notInArray, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { approvals, contacts, customerInvoices, organizations } from '../schema';

// The Credit Controller's data (02 §3.11): customers who owe money and their open invoices, the latest
// reminder that covered them, the promise and escalation kept on the customer, balances refreshed from
// the accounting system, and disputes recorded from replies.

/** Reminders that count as given: waiting, on their way or sent (rejected and withdrawn ones do not). */
const LIVE_REMINDER = ['pending', 'approved', 'executing', 'executed', 'copied'] as const;

export interface ArCustomer {
  id: string;
  name: string;
  preferredLanguage: string;
  creditLimitMinor: number | null;
  noAutoReminders: boolean;
  promisedUntil: string | null;
  escalatedAt: Date | null;
  invoices: Array<ArInvoice & { issueDate: string }>;
}

const toAr = (r: typeof customerInvoices.$inferSelect) => ({
  id: r.id,
  number: r.number,
  issueDate: r.issueDate,
  dueDate: r.dueDate,
  currency: r.currency,
  totalMinor: r.totalMinor,
  balanceMinor: r.balanceMinor,
  status: r.status,
});

/** Every customer with something still owed, with those invoices (02 §3.11 step 1). */
export async function customersOwing(scope: TenantDb): Promise<ArCustomer[]> {
  const rows = await unwrap(scope)
    .select({ invoice: customerInvoices, org: organizations })
    .from(customerInvoices)
    .innerJoin(
      organizations,
      and(
        eq(organizations.id, customerInvoices.customerId),
        eq(organizations.tenantId, customerInvoices.tenantId),
      ),
    )
    .where(
      tenantWhere(
        scope,
        customerInvoices.tenantId,
        gt(customerInvoices.balanceMinor, 0),
        notInArray(customerInvoices.status, ['paid', 'written_off']),
      ),
    )
    .orderBy(customerInvoices.dueDate);
  const byCustomer = new Map<string, ArCustomer>();
  for (const { invoice, org } of rows) {
    const entry = byCustomer.get(org.id) ?? {
      id: org.id,
      name: org.name,
      preferredLanguage: org.preferredLanguage,
      creditLimitMinor: org.creditLimitMinor,
      noAutoReminders: org.flags.noAutoReminders === true,
      promisedUntil: org.flags.paymentPromisedUntil ?? null,
      escalatedAt: org.flags.collectionsEscalatedAt ? new Date(org.flags.collectionsEscalatedAt) : null,
      invoices: [],
    };
    entry.invoices.push(toAr(invoice));
    byCustomer.set(org.id, entry);
  }
  return [...byCustomer.values()];
}

/** One customer's open invoices (the reply reader and a single customer's run). */
export async function openInvoicesOf(scope: TenantDb, customerId: string) {
  const rows = await unwrap(scope)
    .select()
    .from(customerInvoices)
    .where(
      tenantWhere(
        scope,
        customerInvoices.tenantId,
        eq(customerInvoices.customerId, customerId),
        gt(customerInvoices.balanceMinor, 0),
        notInArray(customerInvoices.status, ['paid', 'written_off']),
      ),
    )
    .orderBy(customerInvoices.dueDate);
  return rows.map(toAr);
}

export async function invoicesByIds(scope: TenantDb, ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await unwrap(scope)
    .select()
    .from(customerInvoices)
    .where(tenantWhere(scope, customerInvoices.tenantId, inArray(customerInvoices.id, ids)));
  return rows.map((r) => ({ ...toAr(r), customerId: r.customerId, updatedAt: r.updatedAt }));
}

/**
 * The latest reminder given to this customer that covered one of these invoices: a reminder about debts
 * settled long ago does not count for new ones.
 */
export async function lastReminder(
  scope: TenantDb,
  customerId: string,
  invoiceIds: string[],
): Promise<{ id: string; step: ReminderStep; at: Date; status: string } | null> {
  if (invoiceIds.length === 0) return null;
  const [row] = await unwrap(scope)
    .select({
      id: approvals.id,
      payload: approvals.payload,
      createdAt: approvals.createdAt,
      executedAt: approvals.executedAt,
      status: approvals.status,
    })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_payment_reminder'),
        eq(approvals.organizationId, customerId),
        inArray(approvals.status, [...LIVE_REMINDER]),
        sql`${approvals.payload} -> 'invoiceIds' ?| array[${sql.join(
          invoiceIds.map((i) => sql`${i}`),
          sql`, `,
        )}]::text[]`,
      ),
    )
    .orderBy(desc(sql`coalesce(${approvals.executedAt}, ${approvals.createdAt})`))
    .limit(1);
  if (!row) return null;
  const level = Number(row.payload.cadenceStep);
  const step = REMINDER_STEPS[Math.min(Math.max(level, 1), 3) - 1]!;
  // The rest between reminders runs from when one went out, not from when it was drafted.
  return { id: row.id, step, at: row.executedAt ?? row.createdAt, status: row.status };
}

/** Reminders still waiting for a person, for this customer (withdrawn on a dispute, a promise or payment). */
export async function pendingReminders(scope: TenantDb, customerId: string) {
  return unwrap(scope)
    .select({ id: approvals.id, payload: approvals.payload })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_payment_reminder'),
        eq(approvals.organizationId, customerId),
        eq(approvals.status, 'pending'),
      ),
    );
}

/**
 * Whom a reminder goes to: the primary contact, else the first contact with an email or a WhatsApp
 * number, else the customer's own email address. Contacts who opted out are never chosen.
 */
export async function reminderContact(scope: TenantDb, customerId: string) {
  const rows = await unwrap(scope)
    .select({
      id: contacts.id,
      name: contacts.name,
      email: contacts.email,
      whatsappPhone: contacts.whatsappPhone,
      isPrimary: contacts.isPrimary,
    })
    .from(contacts)
    .where(
      tenantWhere(
        scope,
        contacts.tenantId,
        eq(contacts.organizationId, customerId),
        sql`(${contacts.email} is not null or ${contacts.whatsappPhone} is not null)`,
        sql`${contacts.optedOutAt} is null`,
      ),
    )
    .orderBy(desc(contacts.isPrimary), contacts.createdAt);
  const contact = rows[0];
  if (contact)
    return {
      contactId: contact.id,
      name: contact.name,
      email: contact.email ?? rows.find((r) => r.email)?.email ?? null,
      whatsappPhone: contact.whatsappPhone ?? rows.find((r) => r.whatsappPhone)?.whatsappPhone ?? null,
    };
  const [org] = await unwrap(scope)
    .select({ emails: organizations.emails })
    .from(organizations)
    .where(tenantWhere(scope, organizations.tenantId, eq(organizations.id, customerId)))
    .limit(1);
  const email = org?.emails[0];
  return email ? { contactId: null, name: null, email, whatsappPhone: null } : null;
}

/** Balances from the accounting system, applied by invoice number (02 §3.11 step 1, step 5). */
export async function applyBalances(
  scope: TenantDb,
  balances: Array<{ number: string; balanceMinor: number; status: ArInvoice['status'] }>,
  now: Date,
): Promise<number> {
  let changed = 0;
  for (const b of balances) {
    const rows = await unwrap(scope)
      .update(customerInvoices)
      // A dispute recorded here stands until a person clears it: only a full payment ends it.
      .set({
        balanceMinor: b.balanceMinor,
        status: sql`case when ${customerInvoices.status} = 'disputed' and ${b.status} <> 'paid' then 'disputed' else ${b.status} end`,
        updatedAt: now,
      })
      .where(
        tenantWhere(
          scope,
          customerInvoices.tenantId,
          eq(customerInvoices.number, b.number),
          sql`(${customerInvoices.balanceMinor} <> ${b.balanceMinor} or (${customerInvoices.status} <> ${b.status} and ${customerInvoices.status} <> 'disputed'))`,
        ),
      )
      .returning({ id: customerInvoices.id });
    changed += rows.length;
  }
  return changed;
}

/** "The customer disputes it": reminders stop for these invoices (02 §3.11 edge case). */
export async function markDisputed(
  scope: TenantDb,
  input: { invoiceIds: string[]; now: Date; summary: string },
): Promise<void> {
  if (input.invoiceIds.length === 0) return;
  await inTransaction(scope, async (tx) => {
    await unwrap(tx)
      .update(customerInvoices)
      .set({ status: 'disputed', updatedAt: input.now })
      .where(tenantWhere(tx, customerInvoices.tenantId, inArray(customerInvoices.id, input.invoiceIds)));
    await writeAudit(tx, {
      action: 'invoice.disputed',
      summary: input.summary,
      subjectType: 'organization',
      feed: true,
    });
  });
}

async function setFlags(
  scope: TenantDb,
  customerId: string,
  flags: { paymentPromisedUntil?: string | null; collectionsEscalatedAt?: string | null },
  now: Date,
) {
  const set = Object.entries(flags).filter(([, v]) => v !== null && v !== undefined);
  const unset = Object.entries(flags)
    .filter(([, v]) => v === null)
    .map(([k]) => k);
  let expr = sql`${organizations.flags}`;
  if (set.length) expr = sql`${expr} || ${JSON.stringify(Object.fromEntries(set))}::jsonb`;
  for (const k of unset) expr = sql`(${expr}) - ${k}::text`;
  await unwrap(scope)
    .update(organizations)
    .set({ flags: expr, updatedAt: now })
    .where(tenantWhere(scope, organizations.tenantId, eq(organizations.id, customerId)));
}

/** "Will pay on 5 Nov" or a dated cheque: reminders wait until that day (02 §3.11 edge case). */
export async function setPromise(scope: TenantDb, customerId: string, until: string, now: Date) {
  await setFlags(scope, customerId, { paymentPromisedUntil: until }, now);
}

/** After the final reminder a person has the account; cleared once nothing is overdue any more. */
export async function setEscalated(scope: TenantDb, customerId: string, at: Date | null, now: Date) {
  await setFlags(
    scope,
    customerId,
    { collectionsEscalatedAt: at ? at.toISOString() : null, ...(at ? {} : { paymentPromisedUntil: null }) },
    now,
  );
}
