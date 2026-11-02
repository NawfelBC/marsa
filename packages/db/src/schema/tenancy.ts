import {
  CONNECTION_KINDS,
  CONNECTION_STATUSES,
  CREW_MODES,
  DEPARTMENTS,
  LANGUAGES,
  LOCATION_KINDS,
  MAILBOX_PURPOSES,
  NOTIFICATION_KINDS,
  ROLES,
  THEMES,
  USER_TOKEN_PURPOSES,
  type ConnectionKind,
  type ConnectionStatus,
  type CrewMode,
  type Department,
  type Language,
  type LocationKind,
  type MailboxPurpose,
  type NotificationKind,
  type Role,
  type Theme,
  type UserTokenPurpose,
} from '@marsa/core/enums';
import { CREW_ROLE_KEYS, PACKAGES, type CrewRoleKey, type Package } from '@marsa/core/crew';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, money, ts, updatedAt } from './columns';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** One row per client (and the demo tenant). `settings` is validated by RulesSchema on every save. */
export const tenants = pgTable(
  'tenants',
  {
    id: id(),
    name: text().notNull(),
    slug: text().notNull(),
    legalName: text(),
    country: text().notNull().default('AE'),
    timezone: text().notNull().default('Asia/Dubai'),
    currency: text().notNull().default('AED'),
    refPrefix: text().notNull(),
    package: text().$type<Package>().notNull().default('core'),
    isDemo: boolean().notNull().default(false),
    settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    aiConfig: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** "Delete company" (B225): set when the operator schedules it; the nightly purge deletes it 7 days on. */
    deletionScheduledAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('tenants_slug_uq').on(t.slug), enumCheck('tenants_package_check', t.package, PACKAGES)],
);

/** Client users have a tenant; operators (Marsa staff) have none. */
export const users = pgTable(
  'users',
  {
    id: id(),
    tenantId: uuid().references(() => tenants.id),
    email: text().notNull(),
    name: text().notNull(),
    role: text().$type<Role>().notNull(),
    department: text().$type<Department>(),
    title: text(),
    passwordHash: text(),
    entraOid: text(),
    whatsappPhone: text(),
    locale: text().$type<Language>().notNull().default('en'),
    approvalLimitMinor: money(),
    salutation: text(),
    /** Light or dark interface; null until the person first switches (the cookie and route default apply). */
    theme: text().$type<Theme>(),
    sessionVersion: integer().notNull().default(1),
    isActive: boolean().notNull().default(true),
    lastLoginAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Emails are compared case-insensitively everywhere (Entra may differ in case).
    uniqueIndex('users_email_uq').on(sql`lower(${t.email})`),
    index('users_tenant_idx').on(t.tenantId),
    enumCheck('users_role_check', t.role, ROLES),
    enumCheck('users_department_check', t.department, DEPARTMENTS),
    enumCheck('users_locale_check', t.locale, LANGUAGES),
    enumCheck('users_theme_check', t.theme, THEMES),
    // Operators (and only operators) have no tenant.
    check('users_operator_tenant_check', sql`(${t.role} = 'operator') = (${t.tenantId} is null)`),
  ],
);

/** Single-use, hashed tokens for invites (7 days) and password resets (1 hour). */
export const userTokens = pgTable(
  'user_tokens',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    tenantId: uuid().references(() => tenants.id),
    purpose: text().$type<UserTokenPurpose>().notNull(),
    tokenHash: text().notNull(),
    expiresAt: ts().notNull(),
    usedAt: ts(),
    createdBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('user_tokens_hash_uq').on(t.tokenHash),
    index('user_tokens_user_idx').on(t.userId, t.purpose),
    enumCheck('user_tokens_purpose_check', t.purpose, USER_TOKEN_PURPOSES),
  ],
);

/** Every sign-in attempt, for the 5-per-15-minutes lock (02 §2.1). Not tenant-owned. */
export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: id(),
    email: text().notNull(),
    ip: text(),
    succeeded: boolean().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('login_attempts_email_idx').on(sql`lower(${t.email})`, t.createdAt)],
);

export const tenantCrew = pgTable(
  'tenant_crew',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    roleKey: text().$type<CrewRoleKey>().notNull(),
    enabled: boolean().notNull().default(false),
    mode: text().$type<CrewMode>().notNull().default('off'),
    settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    enabledAt: ts(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('tenant_crew_uq').on(t.tenantId, t.roleKey),
    enumCheck('tenant_crew_role_check', t.roleKey, CREW_ROLE_KEYS),
    enumCheck('tenant_crew_mode_check', t.mode, CREW_MODES),
  ],
);

export const connections = pgTable(
  'connections',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().$type<ConnectionKind>().notNull(),
    status: text().$type<ConnectionStatus>().notNull().default('disconnected'),
    displayName: text().notNull(),
    config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    credentialsEncrypted: bytea(),
    lastSyncAt: ts(),
    lastError: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('connections_tenant_idx').on(t.tenantId, t.kind),
    // One Marsa tenant per Microsoft directory (B52): another tenant can never claim it.
    uniqueIndex('connections_outlook_directory_uq')
      .on(sql`(${t.config}->>'directoryId')`)
      .where(sql`${t.kind} = 'outlook' and ${t.config} ? 'directoryId'`),
    // One forwarding alias belongs to one tenant: routing never has two candidates for it (B102).
    uniqueIndex('connections_forwarding_address_uq')
      .on(sql`lower(${t.config}->>'address')`)
      .where(sql`${t.kind} = 'forwarding'`),
    enumCheck('connections_kind_check', t.kind, CONNECTION_KINDS),
    enumCheck('connections_status_check', t.status, CONNECTION_STATUSES),
  ],
);

export const mailboxes = pgTable(
  'mailboxes',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    connectionId: uuid()
      .notNull()
      .references(() => connections.id),
    address: text().notNull(),
    purpose: text().$type<MailboxPurpose>().notNull().default('general'),
    syncCursor: text(),
    isActive: boolean().notNull().default(true),
    /** Graph change-notification subscription (renewed by graph.subscriptions_renew). */
    subscriptionId: text(),
    subscriptionExpiresAt: ts(),
    lastSyncAt: ts(),
    lastError: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('mailboxes_address_uq').on(t.tenantId, sql`lower(${t.address})`),
    uniqueIndex('mailboxes_subscription_uq').on(t.subscriptionId),
    enumCheck('mailboxes_purpose_check', t.purpose, MAILBOX_PURPOSES),
  ],
);

/** Per-tenant overrides of cron schedules. */
export const schedules = pgTable(
  'schedules',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    jobKey: text().notNull(),
    cron: text().notNull(),
    timezone: text().notNull(),
    enabled: boolean().notNull().default(true),
  },
  (t) => [uniqueIndex('schedules_uq').on(t.tenantId, t.jobKey)],
);

/** Human-readable reference counters per tenant (KCS-10318, Q-1194). */
export const sequences = pgTable(
  'sequences',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    name: text().notNull(),
    nextValue: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.name] })],
);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    kind: text().$type<NotificationKind>().notNull(),
    title: text().notNull(),
    body: text(),
    link: text(),
    readAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_user_idx').on(t.tenantId, t.userId, t.createdAt),
    enumCheck('notifications_kind_check', t.kind, NOTIFICATION_KINDS),
  ],
);

/** UN/LOCODE reference data (not tenant-owned). */
export const locations = pgTable(
  'locations',
  {
    code: text().primaryKey(),
    name: text().notNull(),
    country: text().notNull(),
    kind: text().$type<LocationKind>().notNull(),
    aliases: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    groupCode: text(),
    iata: text(),
  },
  (t) => [
    index('locations_name_trgm').using('gin', sql`${t.name} gin_trgm_ops`),
    enumCheck('locations_kind_check', t.kind, LOCATION_KINDS),
  ],
);
