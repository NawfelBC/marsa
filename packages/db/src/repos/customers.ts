import type { Language } from '@marsa/core/enums';
import { normalizeOrganizationName } from '@marsa/core/names';
import { asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  customerInvoices,
  knowledgeSources,
  marginRules,
  memoryItems,
  messages,
  organizations,
  quotes,
  shipments,
} from '../schema';
import { listContacts } from './organizations';

// The light customer screens (02 §2.13): who the customers are, what they ship, what they owe and what
// the crew knows about them. Money stays in minor units per currency; the screen formats it.

const UNPAID = ['open', 'partially_paid', 'overdue', 'disputed'] as const;
const CLOSED_STAGES = ['closed', 'cancelled'] as const;

export interface CustomerRow {
  id: string;
  name: string;
  city: string | null;
  country: string | null;
  activeShipments: number;
  openQuotes: number;
  /** Unpaid balance per currency, and the part past its due date. */
  balances: Array<{ currency: string; openMinor: number; overdueMinor: number }>;
  lastShipmentAt: Date | null;
}

/** Every customer with its live figures, by name. `today` is the tenant's local date (YYYY-MM-DD). */
export async function listCustomers(scope: TenantDb, today: string): Promise<CustomerRow[]> {
  const db = unwrap(scope);
  const orgs = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      city: organizations.city,
      country: organizations.country,
      // Outer columns written out: drizzle leaves a select-list column unqualified ("id"), which inside
      // the subquery would bind to the inner table.
      activeShipments: sql<number>`(select count(*)::int from shipments s where s.tenant_id = organizations.tenant_id and s.customer_id = organizations.id and s.stage not in ('closed', 'cancelled'))`,
      openQuotes: sql<number>`(select count(*)::int from quotes q where q.tenant_id = organizations.tenant_id and q.customer_id = organizations.id and q.status in ('draft', 'sent'))`,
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
  const balances = await balancesOf(scope, today);
  return orgs.map((o) => ({
    ...o,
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
  const [contacts, active, recentQuotes, decided, invoices, rules, knowledge, memory, balances] =
    await Promise.all([
      listContacts(scope, id),
      db
        .select({
          id: shipments.id,
          ref: shipments.ref,
          mode: shipments.mode,
          stage: shipments.stage,
          originName: shipments.originName,
          destinationName: shipments.destinationName,
          eta: shipments.eta,
        })
        .from(shipments)
        .where(
          tenantWhere(
            scope,
            shipments.tenantId,
            eq(shipments.customerId, id),
            notInArray(shipments.stage, [...CLOSED_STAGES]),
          ),
        )
        .orderBy(desc(shipments.createdAt))
        .limit(20),
      db
        .select({
          id: quotes.id,
          number: quotes.number,
          status: quotes.status,
          mode: quotes.mode,
          originCode: quotes.originCode,
          destinationCode: quotes.destinationCode,
          options: quotes.options,
          selectedOptionIndex: quotes.selectedOptionIndex,
          createdAt: quotes.createdAt,
          outcomeReason: quotes.outcomeReason,
        })
        .from(quotes)
        .where(tenantWhere(scope, quotes.tenantId, eq(quotes.customerId, id)))
        .orderBy(desc(quotes.createdAt))
        .limit(8),
      db
        .select({
          won: sql<number>`count(*) filter (where ${quotes.status} = 'won')::int`,
          // Expired quotes count as not won (02 §3.8 step 4; the Quotes pipeline's win rate, B64).
          lost: sql<number>`count(*) filter (where ${quotes.status} in ('lost', 'expired'))::int`,
        })
        .from(quotes)
        .where(tenantWhere(scope, quotes.tenantId, eq(quotes.customerId, id))),
      db
        .select({
          id: customerInvoices.id,
          number: customerInvoices.number,
          dueDate: customerInvoices.dueDate,
          currency: customerInvoices.currency,
          balanceMinor: customerInvoices.balanceMinor,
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
        .limit(6),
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
  const { won, lost } = decided[0] ?? { won: 0, lost: 0 };
  return {
    org,
    contacts,
    activeShipments: active,
    quotes: recentQuotes,
    winRate: won + lost > 0 ? Math.round((won / (won + lost)) * 100) : null,
    decidedQuotes: won + lost,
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
