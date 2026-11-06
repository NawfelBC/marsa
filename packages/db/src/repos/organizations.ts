import type { OrganizationKind } from '@marsa/core/enums';
import { emailDomain, isFreeMailDomain, normalizeOrganizationName } from '@marsa/core/names';
import { SUPPLIER_TYPES } from '@marsa/core/freight';
import { partnerFromTags, partnerTags, type PartnerInput } from '@marsa/core/partners';
import { asc, eq, isNull, sql } from 'drizzle-orm';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { contacts, organizations, type OrganizationFlags } from '../schema';
import { syncContactsWithEmails } from './supplier-contacts';

export type Organization = typeof organizations.$inferSelect;

export interface OrganizationInput {
  name: string;
  kind: OrganizationKind;
  roles?: OrganizationKind[];
  flags?: OrganizationFlags;
  trn?: string | null;
  country?: string | null;
  city?: string | null;
  emails?: string[];
  phones?: string[];
  whatsappPhone?: string | null;
  paymentTermsDays?: number | null;
  creditLimitMinor?: number | null;
  preferredLanguage?: 'en' | 'ar';
  tags?: string[];
  notes?: string | null;
}

export async function createOrganization(scope: TenantDb, input: OrganizationInput): Promise<Organization> {
  const emails = (input.emails ?? []).map((e) => e.trim().toLowerCase());
  const domains = [
    ...new Set(emails.map(emailDomain).filter((d): d is string => d !== null && !isFreeMailDomain(d))),
  ];
  const [row] = await unwrap(scope)
    .insert(organizations)
    .values({
      tenantId: scope.tenantId,
      name: input.name.trim(),
      nameNormalized: normalizeOrganizationName(input.name),
      kind: input.kind,
      roles: [...new Set([input.kind, ...(input.roles ?? [])])],
      flags: input.flags ?? {},
      trn: input.trn ?? null,
      country: input.country ?? null,
      city: input.city ?? null,
      emails,
      emailDomains: domains,
      phones: input.phones ?? [],
      whatsappPhone: input.whatsappPhone ?? null,
      paymentTermsDays: input.paymentTermsDays ?? null,
      creditLimitMinor: input.creditLimitMinor ?? null,
      preferredLanguage: input.preferredLanguage ?? 'en',
      tags: input.tags ?? [],
      notes: input.notes ?? null,
    })
    .returning();
  return row!;
}

export async function getOrganization(scope: TenantDb, id: string): Promise<Organization | null> {
  const rows = await unwrap(scope)
    .select()
    .from(organizations)
    .where(tenantWhere(scope, organizations.tenantId, eq(organizations.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

export async function listOrganizations(
  scope: TenantDb,
  filter: { kind?: OrganizationKind } = {},
): Promise<Organization[]> {
  return unwrap(scope)
    .select()
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        isNull(organizations.archivedAt),
        filter.kind ? sql`${filter.kind} = any(${organizations.roles})` : undefined,
      ),
    )
    .orderBy(asc(organizations.name));
}

export async function createContact(
  scope: TenantDb,
  input: {
    organizationId: string;
    name: string;
    salutation?: string | null;
    email?: string | null;
    phone?: string | null;
    whatsappPhone?: string | null;
    roleTitle?: string | null;
    isPrimary?: boolean;
  },
) {
  const org = await getOrganization(scope, input.organizationId);
  if (!org) throw new Error('Organization not found in this tenant');
  const [row] = await unwrap(scope)
    .insert(contacts)
    .values({
      tenantId: scope.tenantId,
      organizationId: input.organizationId,
      name: input.name,
      salutation: input.salutation ?? null,
      email: input.email?.trim().toLowerCase() ?? null,
      phone: input.phone ?? null,
      whatsappPhone: input.whatsappPhone ?? null,
      roleTitle: input.roleTitle ?? null,
      isPrimary: input.isPrimary ?? false,
    })
    .returning();
  return row!;
}

export async function listContacts(scope: TenantDb, organizationId: string) {
  return unwrap(scope)
    .select()
    .from(contacts)
    .where(tenantWhere(scope, contacts.tenantId, eq(contacts.organizationId, organizationId)))
    .orderBy(asc(contacts.name));
}

// ---------- Partners (B232) ----------

export type SavePartnerResult =
  | { ok: true; id: string; created: boolean }
  | { ok: false; reason: 'not_found' | 'duplicate' }
  | { ok: false; reason: 'other_kind'; kind: OrganizationKind };

/** Tags a partner keeps that the partner form does not own ("needs_review", a tender tag). */
const otherTags = (tags: readonly string[]) => {
  const own = partnerFromTags(tags);
  return tags.filter(
    (t) =>
      !own.covers.includes(t) &&
      !(own.services as string[]).includes(t) &&
      t !== 'preferred' &&
      !(SUPPLIER_TYPES as readonly string[]).includes(t),
  );
};

async function writePartner(
  scope: TenantDb,
  row: Organization,
  p: PartnerInput,
  roles: OrganizationKind[],
  keepEmails = false,
) {
  // A supplier made a partner keeps its invoice addresses (its domain matches its invoices) after the
  // partner's own, which come first: the first address is the one asked for rates.
  const emails = [
    ...new Set([...p.emails, ...(keepEmails ? row.emails : [])].map((e) => e.trim().toLowerCase())),
  ];
  await unwrap(scope)
    .update(organizations)
    .set({
      name: p.name.trim(),
      nameNormalized: normalizeOrganizationName(p.name),
      kind: 'partner_agent',
      roles: [...new Set<OrganizationKind>(['partner_agent', ...roles])],
      country: p.country,
      emails,
      emailDomains: [
        ...new Set(emails.map(emailDomain).filter((d): d is string => d !== null && !isFreeMailDomain(d))),
      ],
      preferredLanguage: p.language,
      tags: [...new Set([...partnerTags(p), ...otherTags(row.tags)])],
      updatedAt: sql`now()`,
    })
    .where(tenantWhere(scope, organizations.tenantId, eq(organizations.id, row.id)));
  // Its contacts follow the list (B271): a new address is a contact, one taken off is deactivated.
  await syncContactsWithEmails(scope, row.id, {
    name: p.name.trim(),
    emails,
    removed: row.emails.filter((e) => !emails.includes(e.trim().toLowerCase())),
    added: emails.filter((e) => !row.emails.some((x) => x.trim().toLowerCase() === e)),
  });
}

/**
 * Adds a partner (`id` null) or changes one. The same name as another partner is refused; a supplier of
 * that name (made from a partner's first invoice) becomes the partner and keeps its supplier role; a
 * customer, carrier or shipper of that name is refused, never turned into an agent.
 */
export async function savePartner(
  scope: TenantDb,
  id: string | null,
  p: PartnerInput,
): Promise<SavePartnerResult> {
  const normalized = normalizeOrganizationName(p.name);
  // One save per name at a time: a double submit or two imports at once would otherwise both find no
  // partner of that name and add it twice, and the agent would get two rate requests (review of B232).
  return inTransaction(scope, async (tx) => {
    await unwrap(tx).execute(
      sql`select pg_advisory_xact_lock(hashtext(${`partner:${tx.tenantId}:${normalized}`}))`,
    );
    return savePartnerLocked(tx, id, p, normalized);
  });
}

async function savePartnerLocked(
  scope: TenantDb,
  id: string | null,
  p: PartnerInput,
  normalized: string,
): Promise<SavePartnerResult> {
  const same = await unwrap(scope)
    .select()
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        eq(organizations.nameNormalized, normalized),
        isNull(organizations.archivedAt),
      ),
    );
  const clash = same.find((o) => o.id !== id);
  if (id) {
    const row = await getOrganization(scope, id);
    if (!row || row.kind !== 'partner_agent' || row.archivedAt) return { ok: false, reason: 'not_found' };
    if (clash) return clash.kind === 'partner_agent' ? { ok: false, reason: 'duplicate' } : otherKind(clash);
    await writePartner(scope, row, p, row.roles);
    return { ok: true, id, created: false };
  }
  if (clash?.kind === 'partner_agent') return { ok: false, reason: 'duplicate' };
  if (clash?.kind === 'supplier') {
    await writePartner(scope, clash, p, clash.roles, true);
    return { ok: true, id: clash.id, created: false };
  }
  if (clash) return otherKind(clash);
  const created = await createOrganization(scope, {
    name: p.name,
    kind: 'partner_agent',
    country: p.country,
    emails: p.emails,
    preferredLanguage: p.language,
    tags: partnerTags(p),
  });
  await syncContactsWithEmails(scope, created.id, { name: created.name, emails: created.emails });
  return { ok: true, id: created.id, created: true };
}

const otherKind = (o: Organization): SavePartnerResult => ({ ok: false, reason: 'other_kind', kind: o.kind });

/** Removes a partner from the list: archived, so its past requests and replies keep their names. */
export async function archivePartner(scope: TenantDb, id: string, now: Date): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(organizations)
    .set({ archivedAt: now, updatedAt: now })
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        eq(organizations.id, id),
        eq(organizations.kind, 'partner_agent'),
        isNull(organizations.archivedAt),
      ),
    )
    .returning({ id: organizations.id });
  return rows.length > 0;
}

const KIND_WORDS: Partial<Record<OrganizationKind, string>> = {
  customer: 'a customer',
  carrier: 'a carrier',
  shipper: 'a shipper',
};

/** A spreadsheet of partners: new names added, known partners updated, all or nothing. */
export async function importPartners(
  scope: TenantDb,
  partners: PartnerInput[],
  /** The optional columns the file has; a known partner keeps its stored values for the others. */
  columns: Record<'covers' | 'services' | 'preferred' | 'language' | 'type', boolean> = {
    covers: true,
    services: true,
    preferred: true,
    language: true,
    type: true,
  },
): Promise<{ added: number; updated: number; refused: Array<{ name: string; reason: string }> }> {
  return inTransaction(scope, async (tx) => {
    let added = 0;
    let updated = 0;
    const refused: Array<{ name: string; reason: string }> = [];
    for (const p of partners) {
      const [known] = await unwrap(tx)
        .select({ id: organizations.id, tags: organizations.tags, language: organizations.preferredLanguage })
        .from(organizations)
        .where(
          tenantWhere(
            tx,
            organizations.tenantId,
            eq(organizations.nameNormalized, normalizeOrganizationName(p.name)),
            eq(organizations.kind, 'partner_agent'),
            isNull(organizations.archivedAt),
          ),
        )
        .limit(1);
      const had = known ? partnerFromTags(known.tags) : null;
      const merged: PartnerInput =
        known && had
          ? {
              ...p,
              covers: columns.covers ? p.covers : had.covers,
              services: columns.services ? p.services : had.services,
              preferred: columns.preferred ? p.preferred : had.preferred,
              language: columns.language ? p.language : known.language,
              type: columns.type ? p.type : had.type,
            }
          : p;
      const r = await savePartner(tx, known?.id ?? null, merged);
      if (r.ok) {
        if (r.created) added++;
        else updated++;
      } else
        refused.push({
          name: p.name,
          reason:
            r.reason === 'other_kind'
              ? `Already in Marsa as ${KIND_WORDS[r.kind] ?? `a ${r.kind.replace(/_/g, ' ')}`}`
              : 'Another partner has this name',
        });
    }
    return { added, updated, refused };
  });
}
