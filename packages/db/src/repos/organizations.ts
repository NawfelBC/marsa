import type { OrganizationKind } from '@marsa/core/enums';
import { emailDomain, isFreeMailDomain, normalizeOrganizationName } from '@marsa/core/names';
import { asc, eq, isNull, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { contacts, organizations, type OrganizationFlags } from '../schema';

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
