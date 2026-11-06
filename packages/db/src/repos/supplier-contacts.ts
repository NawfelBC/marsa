import {
  coverageOf,
  hasTags,
  suggestCoverage,
  supplierOfSender,
  supplierTypeOf,
  type ContactCoverage,
  type ContactInput,
  type RoutableContact,
  type SupplierType,
} from '@marsa/core/freight';
import type { Mode, OrganizationKind } from '@marsa/core/enums';
import { emailDomain, isFreeMailDomain } from '@marsa/core/names';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { contacts, organizations } from '../schema';

// A supplier's contacts (B271): the people of one supplier company, each with the legs, modes, lanes and
// cargo they handle, a priority and an active flag; one is the default (the fallback when no contact fits
// a leg). They are `contacts` rows of the supplier organisation, so messages and approvals that already
// name a contact keep doing so. The supplier's address list (`organizations.emails`) holds every
// contact's address: replies are matched to the company by it everywhere.

const SUPPLIER_KINDS: readonly OrganizationKind[] = ['partner_agent', 'carrier', 'supplier'];

const isSupplier = (o: { kind: OrganizationKind; roles: OrganizationKind[] }) =>
  SUPPLIER_KINDS.includes(o.kind) || o.roles.some((r) => SUPPLIER_KINDS.includes(r));

export interface SupplierRow {
  id: string;
  name: string;
  kind: OrganizationKind;
  type: SupplierType;
  country: string | null;
  city: string | null;
  tags: string[];
  emails: string[];
  /** How many contacts are asked per leg (B271), best first. */
  contactsPerLeg: number;
  archived: boolean;
}

/** A supplier of this company, or null (not found, another tenant's, or a customer). */
export async function getSupplier(scope: TenantDb, id: string): Promise<SupplierRow | null> {
  const [o] = await unwrap(scope)
    .select()
    .from(organizations)
    .where(tenantWhere(scope, organizations.tenantId, eq(organizations.id, id)))
    .limit(1);
  if (!o || !isSupplier(o)) return null;
  return {
    id: o.id,
    name: o.name,
    kind: o.kind,
    type: supplierTypeOf(o.tags, o.kind),
    country: o.country,
    city: o.city,
    tags: o.tags,
    emails: o.emails,
    contactsPerLeg: clampPerLeg(o.flags.contactsPerLeg),
    archived: o.archivedAt !== null,
  };
}

const clampPerLeg = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(5, Math.floor(n))) : 1;

export interface ContactStats {
  asked: number;
  answered: number;
  medianReplyHours: number | null;
}

export interface SupplierContactRow {
  id: string;
  organizationId: string;
  name: string;
  email: string | null;
  phone: string | null;
  roleTitle: string | null;
  notes: string | null;
  active: boolean;
  isDefault: boolean;
  priority: number;
  coverage: ContactCoverage;
  suggestedCoverage: ContactCoverage | null;
  addedBy: string | null;
  createdAt: Date;
  stats: ContactStats;
}

/** Requests sent to each contact and how many they answered (a price or a "no"), with the median time. */
async function statsFor(scope: TenantDb, contactIds: string[]): Promise<Map<string, ContactStats>> {
  if (contactIds.length === 0) return new Map();
  const rows = await unwrap(scope).execute<{
    contact: string;
    asked: number;
    answered: number;
    median_hours: number | null;
  }>(sql`
    select c.contact_id as contact,
      count(*)::int as asked,
      count(*) filter (where c.status in ('replied', 'declined'))::int as answered,
      percentile_cont(0.5) within group (order by extract(epoch from c.replied_at - (q.lane->>'sentAt')::timestamptz) / 3600)
        filter (where c.replied_at is not null and q.lane ? 'sentAt') as median_hours
    from rate_request_recipients c
    join rate_requests q on q.id = c.rate_request_id and q.tenant_id = c.tenant_id
    where c.tenant_id = ${scope.tenantId}
      and c.contact_id in (${sql.join(
        contactIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      and (q.lane ? 'sentAt' or q.status in ('sent', 'partially_answered', 'answered'))
    group by c.contact_id`);
  return new Map(
    rows.rows.map((r) => [
      r.contact,
      {
        asked: r.asked,
        answered: r.answered,
        medianReplyHours: r.median_hours === null ? null : Number(r.median_hours),
      },
    ]),
  );
}

type ContactDbRow = typeof contacts.$inferSelect;

const toRow = (c: ContactDbRow, stats: Map<string, ContactStats>): SupplierContactRow => ({
  id: c.id,
  organizationId: c.organizationId,
  name: c.name,
  email: c.email,
  phone: c.phone,
  roleTitle: c.roleTitle,
  notes: c.notes,
  active: c.active,
  isDefault: c.isPrimary,
  priority: c.priority,
  coverage: coverageOf(c.coverage),
  suggestedCoverage: c.suggestedCoverage ? coverageOf(c.suggestedCoverage) : null,
  addedBy: c.addedBy,
  createdAt: c.createdAt,
  stats: stats.get(c.id) ?? { asked: 0, answered: 0, medianReplyHours: null },
});

/** A supplier's contacts: the default first, then active by priority, then the inactive ones. */
export async function listSupplierContacts(
  scope: TenantDb,
  organizationId: string,
): Promise<SupplierContactRow[]> {
  const rows = await unwrap(scope)
    .select()
    .from(contacts)
    .where(tenantWhere(scope, contacts.tenantId, eq(contacts.organizationId, organizationId)))
    .orderBy(asc(contacts.priority), asc(contacts.name));
  const stats = await statsFor(
    scope,
    rows.map((r) => r.id),
  );
  return rows
    .map((r) => toRow(r, stats))
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        Number(b.isDefault) - Number(a.isDefault) ||
        a.priority - b.priority ||
        a.name.localeCompare(b.name),
    );
}

/**
 * The contacts the Procurement Officer can route to, per supplier, with their history (B271). A supplier
 * with an address but no contact at all (made before 0039 by a path that adds none) gets its first
 * address as an untagged default, so it is still asked as before.
 */
export async function routableContacts(
  scope: TenantDb,
  organizationIds: string[],
): Promise<Map<string, RoutableContact[]>> {
  const out = new Map<string, RoutableContact[]>();
  if (organizationIds.length === 0) return out;
  const rows = await unwrap(scope)
    .select()
    .from(contacts)
    .where(tenantWhere(scope, contacts.tenantId, inArray(contacts.organizationId, organizationIds)))
    .orderBy(asc(contacts.priority), asc(contacts.createdAt), asc(contacts.id));
  const stats = await statsFor(
    scope,
    rows.map((r) => r.id),
  );
  for (const r of rows) {
    const list = out.get(r.organizationId) ?? [];
    list.push({
      id: r.id,
      name: r.name,
      email: r.email,
      active: r.active,
      isDefault: r.isPrimary,
      priority: r.priority,
      coverage: coverageOf(r.coverage),
      stats: stats.get(r.id) ?? null,
    });
    out.set(r.organizationId, list);
  }
  return out;
}

export type ContactResult =
  { ok: true; id: string } | { ok: false; reason: 'not_found' | 'duplicate_email' | 'inactive' };

/** One write per supplier at a time: two adds of one address cannot both pass the duplicate check. */
const lockSupplier = (tx: TenantDb, organizationId: string) =>
  unwrap(tx).execute(
    sql`select pg_advisory_xact_lock(hashtext(${`supplier-contacts:${tx.tenantId}:${organizationId}`}))`,
  );

async function supplierIn(tx: TenantDb, organizationId: string) {
  const [o] = await unwrap(tx)
    .select({
      id: organizations.id,
      kind: organizations.kind,
      roles: organizations.roles,
      emails: organizations.emails,
    })
    .from(organizations)
    .where(
      tenantWhere(
        tx,
        organizations.tenantId,
        eq(organizations.id, organizationId),
        isNull(organizations.archivedAt),
      ),
    )
    .limit(1);
  return o && isSupplier(o) ? o : null;
}

/** A contact of a supplier of this tenant; of that very supplier when the caller names it. */
async function contactIn(tx: TenantDb, contactId: string, supplierId?: string) {
  const [c] = await unwrap(tx)
    .select()
    .from(contacts)
    .where(tenantWhere(tx, contacts.tenantId, eq(contacts.id, contactId)))
    .limit(1);
  if (!c || (supplierId && c.organizationId !== supplierId)) return null;
  return (await supplierIn(tx, c.organizationId)) ? c : null;
}

/** The supplier's address list gets the contact's address (replies from it then find the company). */
async function addAddress(tx: TenantDb, organizationId: string, email: string) {
  const address = email.trim().toLowerCase();
  const domain = emailDomain(address);
  await unwrap(tx)
    .update(organizations)
    .set({
      emails: sql`case when ${address} = any(${organizations.emails}) then ${organizations.emails} else array_append(${organizations.emails}, ${address}) end`,
      emailDomains:
        domain && !isFreeMailDomain(domain)
          ? sql`case when ${domain} = any(${organizations.emailDomains}) then ${organizations.emailDomains} else array_append(${organizations.emailDomains}, ${domain}) end`
          : organizations.emailDomains,
      updatedAt: sql`now()`,
    })
    .where(tenantWhere(tx, organizations.tenantId, eq(organizations.id, organizationId)));
}

async function emailTaken(tx: TenantDb, organizationId: string, email: string, exceptId: string | null) {
  const rows = await unwrap(tx)
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      tenantWhere(
        tx,
        contacts.tenantId,
        eq(contacts.organizationId, organizationId),
        sql`lower(trim(${contacts.email})) = ${email.trim().toLowerCase()}`,
      ),
    );
  return rows.some((r) => r.id !== exceptId);
}

async function hasDefault(tx: TenantDb, organizationId: string) {
  const [row] = await unwrap(tx)
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      tenantWhere(
        tx,
        contacts.tenantId,
        eq(contacts.organizationId, organizationId),
        eq(contacts.isPrimary, true),
        eq(contacts.active, true),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Adds a contact to a supplier; the first active one becomes the default. */
export async function addSupplierContact(
  scope: TenantDb,
  organizationId: string,
  input: ContactInput,
  options: { addedBy?: string; by?: string } = {},
): Promise<ContactResult> {
  return inTransaction(scope, async (tx) => {
    await lockSupplier(tx, organizationId);
    const supplier = await supplierIn(tx, organizationId);
    if (!supplier) return { ok: false, reason: 'not_found' };
    if (await emailTaken(tx, organizationId, input.email, null))
      return { ok: false, reason: 'duplicate_email' };
    const isDefault = !(await hasDefault(tx, organizationId));
    const [row] = await unwrap(tx)
      .insert(contacts)
      .values({
        tenantId: tx.tenantId,
        organizationId,
        name: input.name,
        email: input.email.trim().toLowerCase(),
        phone: input.phone,
        roleTitle: input.roleTitle,
        notes: input.notes,
        priority: input.priority,
        coverage: input.coverage as unknown as Record<string, unknown>,
        isPrimary: isDefault,
        active: true,
        addedBy: options.addedBy ?? 'person',
      })
      .returning({ id: contacts.id });
    await addAddress(tx, organizationId, input.email);
    await writeAudit(tx, {
      action: 'supplier_contact.added',
      summary: `${options.by ?? 'Someone'} added ${input.name} as a contact`,
      subjectType: 'organization',
      subjectId: organizationId,
      details: { contactId: row!.id },
    });
    return { ok: true, id: row!.id };
  });
}

/** Changes a contact's details, tags and priority. */
export async function updateSupplierContact(
  scope: TenantDb,
  contactId: string,
  input: ContactInput,
  options: { by?: string; supplierId?: string } = {},
): Promise<ContactResult> {
  return inTransaction(scope, async (tx) => {
    const found = await contactIn(tx, contactId, options.supplierId);
    if (!found) return { ok: false, reason: 'not_found' };
    await lockSupplier(tx, found.organizationId);
    if (await emailTaken(tx, found.organizationId, input.email, contactId))
      return { ok: false, reason: 'duplicate_email' };
    await unwrap(tx)
      .update(contacts)
      .set({
        name: input.name,
        email: input.email.trim().toLowerCase(),
        phone: input.phone,
        roleTitle: input.roleTitle,
        notes: input.notes,
        priority: input.priority,
        coverage: input.coverage as unknown as Record<string, unknown>,
      })
      .where(tenantWhere(tx, contacts.tenantId, eq(contacts.id, contactId)));
    await addAddress(tx, found.organizationId, input.email);
    await writeAudit(tx, {
      action: 'supplier_contact.updated',
      summary: `${options.by ?? 'Someone'} changed the contact ${input.name}`,
      subjectType: 'organization',
      subjectId: found.organizationId,
      details: { contactId },
    });
    return { ok: true, id: contactId };
  });
}

/**
 * Deactivates a contact (never asked again; past requests and replies keep their name) or brings it back.
 * A deactivated default is no longer the default: a person sets another one.
 */
export async function setContactActive(
  scope: TenantDb,
  contactId: string,
  active: boolean,
  options: { by?: string; supplierId?: string } = {},
): Promise<ContactResult> {
  return inTransaction(scope, async (tx) => {
    const found = await contactIn(tx, contactId, options.supplierId);
    if (!found) return { ok: false, reason: 'not_found' };
    await lockSupplier(tx, found.organizationId);
    // Back on with no default left: it is the default again (else every untagged leg needs a pick).
    const makeDefault = active && !(await hasDefault(tx, found.organizationId));
    await unwrap(tx)
      .update(contacts)
      .set(
        active
          ? { active: true, ...(makeDefault ? { isPrimary: true } : {}) }
          : { active: false, isPrimary: false },
      )
      .where(tenantWhere(tx, contacts.tenantId, eq(contacts.id, contactId)));
    await writeAudit(tx, {
      action: active ? 'supplier_contact.activated' : 'supplier_contact.deactivated',
      summary: `${options.by ?? 'Someone'} ${active ? 'reactivated' : 'deactivated'} the contact ${found.name}`,
      subjectType: 'organization',
      subjectId: found.organizationId,
      details: { contactId },
    });
    return { ok: true, id: contactId };
  });
}

/** Makes an active contact the supplier's default (the fallback when no contact fits a leg). */
export async function setDefaultContact(
  scope: TenantDb,
  contactId: string,
  options: { by?: string; supplierId?: string } = {},
): Promise<ContactResult> {
  return inTransaction(scope, async (tx) => {
    const found = await contactIn(tx, contactId, options.supplierId);
    if (!found) return { ok: false, reason: 'not_found' };
    if (!found.active) return { ok: false, reason: 'inactive' };
    await lockSupplier(tx, found.organizationId);
    await unwrap(tx)
      .update(contacts)
      .set({ isPrimary: sql`${contacts.id} = ${contactId}::uuid` })
      .where(tenantWhere(tx, contacts.tenantId, eq(contacts.organizationId, found.organizationId)));
    await writeAudit(tx, {
      action: 'supplier_contact.default_set',
      summary: `${options.by ?? 'Someone'} made ${found.name} the default contact`,
      subjectType: 'organization',
      subjectId: found.organizationId,
      details: { contactId },
    });
    return { ok: true, id: contactId };
  });
}

/** How many contacts to ask per leg for this supplier: the top match (1) or the top N (up to 5). */
export async function setContactsPerLeg(
  scope: TenantDb,
  organizationId: string,
  n: number,
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    if (!(await supplierIn(tx, organizationId))) return false;
    const value = clampPerLeg(n);
    await unwrap(tx)
      .update(organizations)
      .set({
        flags: sql`${organizations.flags} || ${JSON.stringify({ contactsPerLeg: value })}::jsonb`,
        updatedAt: sql`now()`,
      })
      .where(tenantWhere(tx, organizations.tenantId, eq(organizations.id, organizationId)));
    return true;
  });
}

/**
 * Tags suggested from past emails (B271): confirmed as suggested, or as a person edited them; the contact
 * is then active and routed to. Dismissing drops the suggestion and changes nothing else.
 */
export async function decideSuggestion(
  scope: TenantDb,
  contactId: string,
  decision: { confirm: true; coverage?: ContactCoverage } | { confirm: false },
  options: { by?: string; supplierId?: string } = {},
): Promise<ContactResult> {
  return inTransaction(scope, async (tx) => {
    const found = await contactIn(tx, contactId, options.supplierId);
    if (!found || !found.suggestedCoverage) return { ok: false, reason: 'not_found' };
    await lockSupplier(tx, found.organizationId);
    const coverage = decision.confirm ? (decision.coverage ?? coverageOf(found.suggestedCoverage)) : null;
    await unwrap(tx)
      .update(contacts)
      .set(
        coverage
          ? {
              coverage: coverage as unknown as Record<string, unknown>,
              suggestedCoverage: null,
              active: true,
            }
          : { suggestedCoverage: null, suggestionDismissedAt: sql`now()` },
      )
      .where(tenantWhere(tx, contacts.tenantId, eq(contacts.id, contactId)));
    // Confirmed: their address now finds the company (until then it was only a suggestion).
    if (coverage && found.email) await addAddress(tx, found.organizationId, found.email);
    if (coverage && !(await hasDefault(tx, found.organizationId)))
      await unwrap(tx)
        .update(contacts)
        .set({ isPrimary: true })
        .where(tenantWhere(tx, contacts.tenantId, eq(contacts.id, contactId)));
    await writeAudit(tx, {
      action: decision.confirm
        ? 'supplier_contact.suggestion_confirmed'
        : 'supplier_contact.suggestion_dismissed',
      summary: `${options.by ?? 'Someone'} ${decision.confirm ? 'confirmed' : 'dismissed'} the suggested tags for ${found.name}`,
      subjectType: 'organization',
      subjectId: found.organizationId,
      details: { contactId },
    });
    return { ok: true, id: contactId };
  });
}

/**
 * The supplier's address list as the partner form saved it (B271): a new address becomes an untagged
 * contact (the default if there is none); an address taken off the list deactivates its contact.
 */
export async function syncContactsWithEmails(
  scope: TenantDb,
  organizationId: string,
  input: { name: string; emails: string[]; removed?: string[]; added?: string[] },
): Promise<void> {
  if (!(await supplierIn(scope, organizationId))) return;
  await lockSupplier(scope, organizationId);
  const kept = new Set(input.emails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  // Taken off first, so a replaced default address hands the default to the new one.
  const removed = [...new Set((input.removed ?? []).map((e) => e.trim().toLowerCase()))].filter(
    (e) => e && !kept.has(e),
  );
  if (removed.length)
    await unwrap(scope)
      .update(contacts)
      .set({ active: false, isPrimary: false })
      .where(
        tenantWhere(
          scope,
          contacts.tenantId,
          eq(contacts.organizationId, organizationId),
          inArray(sql`lower(trim(${contacts.email}))`, removed),
          // A desk set up on the supplier page (tagged) is managed there, not by the address list.
          sql`${contacts.coverage} = '{}'::jsonb`,
        ),
      );
  // An address put back on the list brings its deactivated contact back.
  const added = [...new Set((input.added ?? []).map((e) => e.trim().toLowerCase()))].filter((e) =>
    kept.has(e),
  );
  if (added.length)
    await unwrap(scope)
      .update(contacts)
      .set({ active: true })
      .where(
        tenantWhere(
          scope,
          contacts.tenantId,
          eq(contacts.organizationId, organizationId),
          eq(contacts.active, false),
          sql`${contacts.suggestedCoverage} is null`,
          inArray(sql`lower(trim(${contacts.email}))`, added),
        ),
      );
  const existing = await unwrap(scope)
    .select({ email: contacts.email })
    .from(contacts)
    .where(tenantWhere(scope, contacts.tenantId, eq(contacts.organizationId, organizationId)));
  const known = new Set(existing.map((c) => c.email?.trim().toLowerCase()).filter(Boolean));
  let needsDefault = !(await hasDefault(scope, organizationId));
  for (const email of kept) {
    if (known.has(email)) continue;
    await unwrap(scope).insert(contacts).values({
      tenantId: scope.tenantId,
      organizationId,
      name: input.name,
      email,
      isPrimary: needsDefault,
      active: true,
      addedBy: 'person',
    });
    needsDefault = false;
  }
  // Every active contact's address stays on the company's list, so their replies still find it.
  const active = await unwrap(scope)
    .select({ email: contacts.email })
    .from(contacts)
    .where(
      tenantWhere(
        scope,
        contacts.tenantId,
        eq(contacts.organizationId, organizationId),
        eq(contacts.active, true),
      ),
    );
  for (const c of active)
    if (c.email && !kept.has(c.email.trim().toLowerCase())) await addAddress(scope, organizationId, c.email);
}

/**
 * A sender of past quotes as a suggested contact of their supplier (rate memory, B271): a new contact is
 * added inactive with the suggested tags (a person confirms before anything is sent to them); a known one
 * keeps its tags and gets the suggestion beside them, unless it has tags already.
 */
export async function suggestContact(
  scope: TenantDb,
  organizationId: string,
  input: { email: string; name: string | null; coverage: ContactCoverage },
): Promise<'added' | 'suggested' | 'unchanged'> {
  return inTransaction(scope, async (tx) => {
    const supplier = await supplierIn(tx, organizationId);
    if (!supplier) return 'unchanged';
    await lockSupplier(tx, organizationId);
    const email = input.email.trim().toLowerCase();
    const [known] = await unwrap(tx)
      .select()
      .from(contacts)
      .where(
        tenantWhere(
          tx,
          contacts.tenantId,
          eq(contacts.organizationId, organizationId),
          sql`lower(trim(${contacts.email})) = ${email}`,
        ),
      )
      .limit(1);
    const suggested = input.coverage as unknown as Record<string, unknown>;
    if (known) {
      // A person's tags are never second-guessed; the same suggestion twice is no news.
      if (hasTags(coverageOf(known.coverage))) return 'unchanged';
      // A dismissed suggestion is not made again, nor a contact someone deactivated brought back.
      if (known.suggestionDismissedAt || !known.active) return 'unchanged';
      if (
        known.suggestedCoverage &&
        JSON.stringify(coverageOf(known.suggestedCoverage)) === JSON.stringify(coverageOf(input.coverage))
      )
        return 'unchanged';
      await unwrap(tx)
        .update(contacts)
        .set({ suggestedCoverage: suggested })
        .where(and(eq(contacts.tenantId, tx.tenantId), eq(contacts.id, known.id)));
      return 'suggested';
    }
    const [org] = await unwrap(tx)
      .select({ name: organizations.name })
      .from(organizations)
      .where(tenantWhere(tx, organizations.tenantId, eq(organizations.id, organizationId)))
      .limit(1);
    await unwrap(tx)
      .insert(contacts)
      .values({
        tenantId: tx.tenantId,
        organizationId,
        name: input.name?.trim() || org!.name,
        email,
        active: false,
        isPrimary: false,
        priority: 1,
        suggestedCoverage: suggested,
        addedBy: 'rate_memory',
      });
    // Their address joins the company's only when a person confirms them.
    return 'added';
  });
}

/** Suppliers with suggestions waiting, for the supplier list. */
export async function suggestionCounts(scope: TenantDb): Promise<Map<string, number>> {
  const rows = await unwrap(scope)
    .select({ org: contacts.organizationId, n: sql<number>`count(*)::int` })
    .from(contacts)
    .where(tenantWhere(scope, contacts.tenantId, sql`${contacts.suggestedCoverage} is not null`))
    .groupBy(contacts.organizationId);
  return new Map(rows.map((r) => [r.org, r.n]));
}

/**
 * Contacts and tags suggested from rate memory (B271): every sender of past prices (bought, not dismissed)
 * is grouped under their supplier company (the organisation code linked the price to, else their address,
 * company domain or the company in their signature, see `supplierOfSender`) and suggested with the modes,
 * main leg and ports they quoted. A person confirms or edits each suggestion. `email` limits it to one
 * sender (after their email is read).
 */
export async function suggestFromRateMemory(
  scope: TenantDb,
  only: { email?: string } = {},
): Promise<{ added: number; suggested: number; unmatched: number }> {
  const email = only.email?.trim().toLowerCase() ?? null;
  const rows = await unwrap(scope).execute<{
    sender: string;
    sender_name: string | null;
    organization_id: string | null;
    party_name: string | null;
    mode: Mode;
    origin_code: string | null;
    destination_code: string | null;
  }>(sql`
    select lower(trim(m.from_address)) as sender, m.from_name as sender_name, o.organization_id,
      o.evidence->>'partyName' as party_name, o.mode, o.origin_code, o.destination_code
    from rate_observations o
    join messages m on m.id = o.source_message_id and m.tenant_id = o.tenant_id
    where o.tenant_id = ${scope.tenantId} and o.kind = 'bought' and o.status <> 'dismissed'
      and m.from_address is not null and m.direction = 'inbound'
      ${email ? sql`and lower(trim(m.from_address)) = ${email}` : sql``}
    order by o.observed_at`);
  if (rows.rows.length === 0) return { added: 0, suggested: 0, unmatched: 0 };
  const suppliers = (
    await unwrap(scope)
      .select({
        id: organizations.id,
        name: organizations.name,
        kind: organizations.kind,
        roles: organizations.roles,
        emails: organizations.emails,
        emailDomains: organizations.emailDomains,
      })
      .from(organizations)
      .where(tenantWhere(scope, organizations.tenantId, isNull(organizations.archivedAt)))
  ).filter(isSupplier);
  const bySender = new Map<string, typeof rows.rows>();
  for (const r of rows.rows) bySender.set(r.sender, [...(bySender.get(r.sender) ?? []), r]);
  let added = 0;
  let suggested = 0;
  let unmatched = 0;
  for (const [sender, quoted] of bySender) {
    const linked = quoted
      .map((q) => q.organization_id)
      .find((id) => id && suppliers.some((s) => s.id === id));
    const organizationId =
      linked ??
      supplierOfSender(
        { email: sender, signatureCompany: quoted.map((q) => q.party_name).find(Boolean) ?? null },
        suppliers,
      );
    const coverage = suggestCoverage(
      quoted.map((q) => ({ mode: q.mode, originCode: q.origin_code, destinationCode: q.destination_code })),
    );
    if (!organizationId || !coverage) {
      unmatched++;
      continue;
    }
    const name = quoted.map((q) => q.sender_name?.trim()).find((n) => n && !n.includes('@')) ?? null;
    const out = await suggestContact(scope, organizationId, { email: sender, name, coverage });
    if (out === 'added') added++;
    else if (out === 'suggested') suggested++;
  }
  return { added, suggested, unmatched };
}
