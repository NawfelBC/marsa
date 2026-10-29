import type { Language } from '@marsa/core/enums';
import { normalizeOrganizationName } from '@marsa/core/names';
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  customerInvoices,
  knowledgeSources,
  marginRules,
  memoryItems,
  messages,
  organizations,
  shipmentFinancials,
  shipments,
} from '../schema';
import { listContacts } from './organizations';

export type { OrganizationFlags as CustomerFlags } from '../schema';

// The light customer screens (02 §2.13): who the customers are, what they ship, what they owe and what
// the crew knows about them. Money stays in minor units per currency; the screen formats it.

const UNPAID = ['open', 'partially_paid', 'overdue', 'disputed'] as const;
const CLOSED_STAGES = ['closed', 'cancelled'] as const;
/** The customer page's Invoices tab lists this many unpaid invoices, oldest due first. */
const INVOICES_SHOWN = 50;

/** A quote still moving (being priced, drafted, waiting for approval or sent), the one a list notes. */
export interface QuoteInProgress {
  status: 'extracting' | 'pricing' | 'needs_rates' | 'draft' | 'pending_approval' | 'sent';
  /** When it was sent, else when it was asked for. */
  at: Date;
}

export interface CustomerRow {
  id: string;
  name: string;
  city: string | null;
  country: string | null;
  emails: string[];
  /** Contact names and emails, for search. */
  contactsText: string;
  paymentTermsDays: number | null;
  activeShipments: number;
  openQuotes: number;
  /** Quotes asked for since `yearStart`, and how many of them were won (the approval's "This customer"). */
  quotesThisYear: number;
  wonThisYear: number;
  /** Margin rules of their own (02 §2.11). */
  marginRules: number;
  /** The quote most worth a line: waiting for approval, then rates, a draft, then the latest sent. */
  quoteInProgress: QuoteInProgress | null;
  /** A follow-up the Sales Coordinator drafted waits for approval. */
  followupDrafted: boolean;
  /** Unpaid balance per currency, and the part past its due date. */
  balances: Array<{ currency: string; openMinor: number; overdueMinor: number }>;
  lastShipmentAt: Date | null;
}

const IN_PROGRESS = ['extracting', 'pricing', 'needs_rates', 'draft', 'pending_approval', 'sent'] as const;

/**
 * Every customer with its live figures, by name. `today` is the tenant's local date (YYYY-MM-DD);
 * `yearStart` the first instant of the tenant's local year.
 */
export async function listCustomers(
  scope: TenantDb,
  options: { today: string; yearStart: Date },
): Promise<CustomerRow[]> {
  const db = unwrap(scope);
  const yearStart = options.yearStart.toISOString();
  const orgs = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      city: organizations.city,
      country: organizations.country,
      emails: organizations.emails,
      paymentTermsDays: organizations.paymentTermsDays,
      // Outer columns written out: drizzle leaves a select-list column unqualified ("id"), which inside
      // the subquery would bind to the inner table.
      contactsText: sql<string>`(select coalesce(string_agg(concat_ws(' ', c.name, c.email), ' '), '') from contacts c where c.tenant_id = organizations.tenant_id and c.organization_id = organizations.id)`,
      activeShipments: sql<number>`(select count(*)::int from shipments s where s.tenant_id = organizations.tenant_id and s.customer_id = organizations.id and s.stage not in ('closed', 'cancelled'))`,
      openQuotes: sql<number>`(select count(*)::int from quotes q where q.tenant_id = organizations.tenant_id and q.customer_id = organizations.id and q.status in ('draft', 'sent'))`,
      quotesThisYear: sql<number>`(select count(*)::int from quotes q where q.tenant_id = organizations.tenant_id and q.customer_id = organizations.id and q.created_at >= ${yearStart}::timestamptz)`,
      wonThisYear: sql<number>`(select count(*)::int from quotes q where q.tenant_id = organizations.tenant_id and q.customer_id = organizations.id and q.created_at >= ${yearStart}::timestamptz and q.status = 'won')`,
      marginRules: sql<number>`(select count(*)::int from margin_rules m where m.tenant_id = organizations.tenant_id and m.customer_id = organizations.id)`,
      quoteInProgress: sql<{
        status: QuoteInProgress['status'];
        at: string;
      } | null>`(select json_build_object('status', q.status, 'at', coalesce(q.sent_at, q.created_at)) from quotes q where q.tenant_id = organizations.tenant_id and q.customer_id = organizations.id and q.status in (${sql.join(
        IN_PROGRESS.map((v) => sql`${v}`),
        sql`, `,
      )}) order by case q.status when 'pending_approval' then 0 when 'needs_rates' then 1 when 'draft' then 2 when 'sent' then 4 else 3 end, coalesce(q.sent_at, q.created_at) desc limit 1)`,
      followupDrafted: sql<boolean>`exists (select 1 from approvals a where a.tenant_id = organizations.tenant_id and a.organization_id = organizations.id and a.kind = 'send_followup' and a.status = 'pending')`,
      lastShipmentAt: sql<Date | null>`(select max(coalesce(s.booked_at, s.created_at)) from shipments s where s.tenant_id = organizations.tenant_id and s.customer_id = organizations.id and s.stage <> 'cancelled')`,
    })
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        isNull(organizations.archivedAt),
        sql`'customer' = any(${organizations.roles})`,
      ),
    )
    .orderBy(asc(organizations.name));
  const balances = await balancesOf(scope, options.today);
  return orgs.map((o) => ({
    ...o,
    quoteInProgress: o.quoteInProgress
      ? { status: o.quoteInProgress.status, at: new Date(o.quoteInProgress.at) }
      : null,
    lastShipmentAt: o.lastShipmentAt ? new Date(o.lastShipmentAt) : null,
    balances: balances.get(o.id) ?? [],
  }));
}

async function balancesOf(scope: TenantDb, today: string, customerId?: string) {
  const rows = await unwrap(scope)
    .select({
      customerId: customerInvoices.customerId,
      currency: customerInvoices.currency,
      openMinor: sql<number>`sum(${customerInvoices.balanceMinor})::bigint`,
      overdueMinor: sql<number>`(sum(${customerInvoices.balanceMinor}) filter (where ${customerInvoices.dueDate} < ${today}))::bigint`,
    })
    .from(customerInvoices)
    .where(
      tenantWhere(
        scope,
        customerInvoices.tenantId,
        inArray(customerInvoices.status, [...UNPAID]),
        sql`${customerInvoices.balanceMinor} > 0`,
        customerId ? eq(customerInvoices.customerId, customerId) : undefined,
      ),
    )
    .groupBy(customerInvoices.customerId, customerInvoices.currency);
  const map = new Map<string, CustomerRow['balances']>();
  for (const r of rows) {
    const list = map.get(r.customerId) ?? [];
    list.push({
      currency: r.currency,
      openMinor: Number(r.openMinor),
      overdueMinor: Number(r.overdueMinor ?? 0),
    });
    map.set(r.customerId, list);
  }
  return map;
}

/** One customer with everything the detail page shows, or null outside this tenant. */
export async function customerDetail(scope: TenantDb, id: string, today: string) {
  const db = unwrap(scope);
  const [org] = await db
    .select()
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        eq(organizations.id, id),
        sql`'customer' = any(${organizations.roles})`,
      ),
    )
    .limit(1);
  if (!org) return null;
  const [contacts, money, invoices, rules, knowledge, memory, balances] = await Promise.all([
    listContacts(scope, id),
    // What each shipment moving has billed and cost so far (the Cost Controller's figures).
    db
      .select({
        shipmentId: shipmentFinancials.shipmentId,
        currency: shipmentFinancials.currency,
        billedTotalMinor: shipmentFinancials.billedTotalMinor,
        costTotalMinor: shipmentFinancials.costTotalMinor,
      })
      .from(shipmentFinancials)
      .innerJoin(
        shipments,
        and(
          eq(shipments.id, shipmentFinancials.shipmentId),
          eq(shipments.tenantId, shipmentFinancials.tenantId),
        ),
      )
      .where(
        tenantWhere(
          scope,
          shipmentFinancials.tenantId,
          eq(shipments.customerId, id),
          notInArray(shipments.stage, [...CLOSED_STAGES]),
        ),
      ),
    db
      .select({
        id: customerInvoices.id,
        number: customerInvoices.number,
        dueDate: customerInvoices.dueDate,
        currency: customerInvoices.currency,
        balanceMinor: customerInvoices.balanceMinor,
        status: customerInvoices.status,
      })
      .from(customerInvoices)
      .where(
        tenantWhere(
          scope,
          customerInvoices.tenantId,
          eq(customerInvoices.customerId, id),
          inArray(customerInvoices.status, [...UNPAID]),
          sql`${customerInvoices.balanceMinor} > 0`,
        ),
      )
      .orderBy(asc(customerInvoices.dueDate))
      .limit(INVOICES_SHOWN),
    db
      .select()
      .from(marginRules)
      .where(tenantWhere(scope, marginRules.tenantId, eq(marginRules.customerId, id)))
      .orderBy(desc(marginRules.priority)),
    db
      .select({ id: knowledgeSources.id, title: knowledgeSources.title, kind: knowledgeSources.kind })
      .from(knowledgeSources)
      .where(tenantWhere(scope, knowledgeSources.tenantId, eq(knowledgeSources.organizationId, id)))
      .orderBy(asc(knowledgeSources.title)),
    db
      .select({
        id: memoryItems.id,
        title: memoryItems.title,
        crewRoleKey: memoryItems.crewRoleKey,
        instruction: memoryItems.instruction,
      })
      .from(memoryItems)
      .where(
        tenantWhere(
          scope,
          memoryItems.tenantId,
          eq(memoryItems.active, true),
          eq(memoryItems.kind, 'rule'),
          sql`${memoryItems.scope}->>'organizationId' = ${id}`,
        ),
      )
      .orderBy(asc(memoryItems.title)),
    balancesOf(scope, today, id),
  ]);
  return {
    org,
    contacts,
    financials: money,
    balances: balances.get(id) ?? [],
    unpaidInvoices: invoices.map((i) => ({ ...i, overdue: i.dueDate < today })),
    marginRules: rules,
    knowledge,
    memory,
  };
}

/** The WhatsApp conversation with a customer's contacts (any of their numbers), oldest first. */
export async function customerConversation(scope: TenantDb, organizationId: string, limit = 30) {
  const numbers = (await listContacts(scope, organizationId))
    .flatMap((c) => [c.whatsappPhone, c.phone])
    .filter((n): n is string => Boolean(n))
    .map((n) => n.replace(/\D/g, ''))
    .filter((d) => d.length >= 7);
  const digits = [...new Set(numbers)];
  const linked = eq(messages.organizationId, organizationId);
  const byNumber =
    digits.length > 0
      ? sql`(regexp_replace(coalesce(${messages.fromAddress}, ''), '\\D', '', 'g') in ${digits} or exists (select 1 from unnest(${messages.to}) t where regexp_replace(t, '\\D', '', 'g') in ${digits}))`
      : undefined;
  const rows = await unwrap(scope)
    .select({
      id: messages.id,
      direction: messages.direction,
      text: messages.bodyText,
      at: sql<Date>`coalesce(${messages.sentAt}, ${messages.receivedAt}, ${messages.createdAt})`,
      state: messages.conversationState,
    })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.channel, 'whatsapp'),
        byNumber ? sql`(${linked} or ${byNumber})` : linked,
      ),
    )
    .orderBy(desc(sql`coalesce(${messages.sentAt}, ${messages.receivedAt}, ${messages.createdAt})`))
    .limit(limit);
  return rows.reverse().map((r) => ({ ...r, at: new Date(r.at), text: r.text ?? '' }));
}

export interface CustomerEdit {
  name: string;
  emails: string[];
  phones: string[];
  preferredLanguage: Language;
  paymentTermsDays: number | null;
}

/** The basic fields a person may edit (02 §2.13); false when the customer is not in this tenant. */
export async function updateCustomer(scope: TenantDb, id: string, edit: CustomerEdit, now: Date) {
  const rows = await unwrap(scope)
    .update(organizations)
    .set({
      name: edit.name,
      nameNormalized: normalizeOrganizationName(edit.name),
      emails: edit.emails,
      phones: edit.phones,
      preferredLanguage: edit.preferredLanguage,
      paymentTermsDays: edit.paymentTermsDays,
      updatedAt: now,
    })
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        eq(organizations.id, id),
        sql`'customer' = any(${organizations.roles})`,
      ),
    )
    .returning({ id: organizations.id });
  return rows.length > 0;
}
