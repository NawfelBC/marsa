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
  /** A supplier (B271): how many contacts to ask per leg, best first; 1 (the top match) when not set. */
  contactsPerLeg?: number;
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
    /** The default contact: a customer's main person; a supplier's fallback when no contact fits a leg. */
    isPrimary: boolean().notNull().default(false),
    optedOutAt: ts(),
    // A supplier's contact (B271): routing by leg, mode, lane and cargo. Unused for customers' contacts.
    /** Deactivated contacts are kept (their past requests and replies) but never asked again. */
    active: boolean().notNull().default(true),
    /** 1 is the first choice among contacts covering the same lane. */
    priority: integer().notNull().default(1),
    notes: text(),
    /** `ContactCoverage`: modes, service legs, lanes, cargo types; an empty list means any. */
    coverage: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** Tags suggested from past emails, waiting for a person to confirm, edit or dismiss them. */
    suggestedCoverage: jsonb().$type<Record<string, unknown>>(),
    /** How the contact came to be: person, seed, rate_memory, migration (0039), migration_default. */
    addedBy: text(),
    /** A person dismissed the tags suggested from past emails (B274): not suggested again. */
    suggestionDismissedAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    index('contacts_org_idx').on(t.tenantId, t.organizationId),
    index('contacts_email_idx').on(t.tenantId, sql`lower(${t.email})`),
    index('contacts_whatsapp_idx').on(t.tenantId, t.whatsappPhone),
  ],
);
