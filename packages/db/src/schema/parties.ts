import { LANGUAGES, ORGANIZATION_KINDS, type Language, type OrganizationKind } from '@marsa/core/enums';
import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, enumArrayCheck, enumCheck, id, money, ts, updatedAt } from './columns';
import { tenants } from './tenancy';

export interface OrganizationFlags {
  requiresCertificateOfOrigin?: boolean;
  requiresLegalisedDocs?: boolean;
  alwaysManualQuotes?: boolean;
  noAutoReminders?: boolean;
  optedOutWhatsApp?: boolean;
  /** The Credit Controller (02 §3.11): a promised payment day (YYYY-MM-DD), reminders wait until then. */
  paymentPromisedUntil?: string;
  /** The Credit Controller handed the overdue account to a person after the final reminder (ISO time). */
  collectionsEscalatedAt?: string;
}

/** Customers and counterparties; `kind` is the primary role, `roles` lists all roles it plays. */
export const organizations = pgTable(
  'organizations',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    name: text().notNull(),
    nameNormalized: text().notNull(),
    kind: text().$type<OrganizationKind>().notNull(),
    roles: text()
      .array()
      .$type<OrganizationKind[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    flags: jsonb().$type<OrganizationFlags>().notNull().default({}),
    trn: text(),
    country: text(),
    city: text(),
    emails: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    emailDomains: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    phones: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    whatsappPhone: text(),
    paymentTermsDays: integer(),
    creditLimitMinor: money(),
    preferredLanguage: text().$type<Language>().notNull().default('en'),
    notes: text(),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    tmsRef: text(),
    accountingRef: text(),
    archivedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('organizations_tenant_kind_idx').on(t.tenantId, t.kind),
    index('organizations_name_trgm').using('gin', sql`${t.nameNormalized} gin_trgm_ops`),
    index('organizations_domains_idx').using('gin', t.emailDomains),
    index('organizations_trn_idx').on(t.tenantId, t.trn),
    enumCheck('organizations_kind_check', t.kind, ORGANIZATION_KINDS),
    enumArrayCheck('organizations_roles_check', t.roles, ORGANIZATION_KINDS),
    enumCheck('organizations_language_check', t.preferredLanguage, LANGUAGES),
  ],
);

export const contacts = pgTable(
  'contacts',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    name: text().notNull(),
    salutation: text(),
    email: text(),
    phone: text(),
    whatsappPhone: text(),
    roleTitle: text(),
    isPrimary: boolean().notNull().default(false),
    optedOutAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    index('contacts_org_idx').on(t.tenantId, t.organizationId),
    index('contacts_email_idx').on(t.tenantId, sql`lower(${t.email})`),
    index('contacts_whatsapp_idx').on(t.tenantId, t.whatsappPhone),
  ],
);
