import {
  diffSettings,
  isOperatorOnlyPath,
  parseRules,
  unavailableSettingsIn,
  type FieldError,
  type Rules,
  type SettingsChange,
} from '@marsa/core/rules';
import { anchorNow, type Anchor } from '@marsa/core/anchor';
import type { CrewRoleKey, Package } from '@marsa/core/crew';
import type { CrewMode, MailboxPurpose } from '@marsa/core/enums';
import { and, asc, desc, eq, gte, inArray, isNotNull, notLike, sql } from 'drizzle-orm';
import { withAudit, writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { auditLog, connections, evalRuns, mailboxes, tenantCrew, tenants, users } from '../schema';

export type Tenant = typeof tenants.$inferSelect;

export async function getTenant(scope: TenantDb): Promise<Tenant> {
  const rows = await unwrap(scope).select().from(tenants).where(eq(tenants.id, scope.tenantId)).limit(1);
  if (!rows[0]) throw new Error(`Tenant ${scope.tenantId} not found`);
  return rows[0];
}

async function activeOwnerIds(scope: TenantDb): Promise<string[]> {
  const rows = await unwrap(scope)
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, scope.tenantId), eq(users.role, 'owner'), eq(users.isActive, true)))
    .orderBy(asc(users.createdAt));
  return rows.map((r) => r.id);
}

/**
 * Stored overrides plus the defaults that come from the tenant itself: timezone and currency from the
 * tenant row (its one source of truth), and the morning brief going to the owner (02 §2.2) until someone
 * picks recipients.
 */
function withTenantDefaults(settings: unknown, tenant: Tenant, ownerIds: string[]): Record<string, unknown> {
  const stored = isPlainObject(settings) ? settings : {};
  return mergeSettings(
    {
      general: { timezone: tenant.timezone, currency: tenant.currency },
      brief: { recipients: ownerIds.slice(0, 1) },
    },
    stored,
  ) as Record<string, unknown>;
}

/** The tenant's rules with defaults applied, read fresh every time (no cache longer than one job). */
export async function getRules(scope: TenantDb): Promise<Rules> {
  const tenant = await getTenant(scope);
  const parsed = parseRules(withTenantDefaults(tenant.settings, tenant, await activeOwnerIds(scope)));
  if (!parsed.ok)
    throw new Error(
      `Stored settings for tenant ${scope.tenantId} are invalid: ${JSON.stringify(parsed.errors)}`,
    );
  return parsed.rules;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep merge for settings patches: objects merge, arrays and scalars replace. */
export function mergeSettings(base: unknown, patch: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch === undefined ? base : patch;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) out[key] = mergeSettings(base[key], value);
  return out;
}

export type UpdateSettingsResult =
  { ok: true; rules: Rules; changes: SettingsChange[] } | { ok: false; errors: FieldError[] };

/**
 * Saves a settings patch (02 §2.2): validated by RulesSchema, nothing saved on error, operator-only
 * sections refused for client roles, and exactly one `settings.updated` audit entry with the diff.
 * Only the tenant's overrides are stored, so improved defaults reach tenants that never changed them.
 */
export async function updateSettings(
  scope: TenantDb,
  patch: Record<string, unknown>,
  /** Paths whose value in the patch replaces the stored one instead of merging into it ("invoices.fx.rates"). */
  replace: readonly string[] = [],
): Promise<UpdateSettingsResult> {
  const tenant = await getTenant(scope);
  const owners = await activeOwnerIds(scope);
  const before = parseRules(withTenantDefaults(tenant.settings, tenant, owners));
  if (!before.ok) throw new Error('Stored settings are invalid');
  const unavailable = unavailableSettingsIn(patch);
  if (unavailable.length > 0) return { ok: false, errors: unavailable };
  const merged = mergeSettings(tenant.settings, patch) as Record<string, unknown>;
  for (const path of replace) {
    const keys = path.split('.');
    const value = keys.reduce<unknown>(
      (v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined),
      patch,
    );
    if (value === undefined) continue;
    let target = merged;
    for (const k of keys.slice(0, -1)) {
      target[k] = { ...((target[k] as Record<string, unknown> | undefined) ?? {}) };
      target = target[k] as Record<string, unknown>;
    }
    target[keys[keys.length - 1]!] = value;
  }
  const after = parseRules(withTenantDefaults(merged, tenant, owners));
  if (!after.ok) return after;
  const changes = diffSettings(before.rules, after.rules);
  // Nothing changed: nothing to save and nothing to record.
  if (changes.length === 0) return { ok: true, rules: after.rules, changes };
  const isOperator = scope.ctx.actor.type === 'operator' || Boolean(scope.ctx.actor.operatorId);
  const forbidden = isOperator ? [] : changes.filter((c) => isOperatorOnlyPath(c.path));
  if (forbidden.length > 0) {
    return {
      ok: false,
      errors: forbidden.map((c) => ({ path: c.path, message: 'Only your Marsa operator can change this.' })),
    };
  }
  await withAudit(
    scope,
    {
      action: 'settings.updated',
      summary: changes.length === 1 ? `Changed ${changes[0]!.path}` : `Changed ${changes.length} settings`,
      subjectType: 'tenant',
      subjectId: scope.tenantId,
      details: { changes },
    },
    async (tx) => {
      await unwrap(tx)
        .update(tenants)
        .set({
          settings: merged,
          timezone: after.rules.general.timezone,
          currency: after.rules.general.currency,
        })
        .where(eq(tenants.id, scope.tenantId));
    },
  );
  return { ok: true, rules: after.rules, changes };
}

export async function listCrew(scope: TenantDb) {
  return unwrap(scope).select().from(tenantCrew).where(eq(tenantCrew.tenantId, scope.tenantId));
}

/**
 * A demo tenant's package switch (09 §3.6): the package, and the crew members it hires or lets go, in
 * one transaction. Only demo tenants: a client's package changes with a contract, not a button.
 */
export async function switchDemoPackage(
  scope: TenantDb,
  input: {
    package: Package;
    crew: Array<{ roleKey: CrewRoleKey; enabled: boolean; mode: CrewMode }>;
    now: Date;
  },
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const db = unwrap(tx);
    const rows = await db
      .update(tenants)
      .set({ package: input.package, updatedAt: input.now })
      .where(and(eq(tenants.id, tx.tenantId), eq(tenants.isDemo, true)))
      .returning({ id: tenants.id });
    if (rows.length === 0) return false;
    for (const c of input.crew)
      await db
        .insert(tenantCrew)
        .values({
          tenantId: tx.tenantId,
          roleKey: c.roleKey,
          enabled: c.enabled,
          mode: c.mode,
          enabledAt: c.enabled ? input.now : null,
        })
        .onConflictDoUpdate({
          target: [tenantCrew.tenantId, tenantCrew.roleKey],
          set: {
            enabled: c.enabled,
            mode: c.mode,
            enabledAt: c.enabled ? input.now : null,
            updatedAt: input.now,
          },
        });
    await writeAudit(tx, {
      action: 'tenant.package_switched',
      summary: `The demo switched to the ${input.package === 'full' ? 'Full' : 'Growth'} package`,
      subjectType: 'tenant',
      subjectId: tx.tenantId,
    });
    return true;
  });
}

export async function listConnections(scope: TenantDb) {
  return unwrap(scope)
    .select({
      id: connections.id,
      kind: connections.kind,
      status: connections.status,
      displayName: connections.displayName,
      config: connections.config,
      lastSyncAt: connections.lastSyncAt,
      lastError: connections.lastError,
    })
    .from(connections)
    .where(eq(connections.tenantId, scope.tenantId));
}

/**
 * The demo clock offset (09 §1.3): how far the last demo seed's anchor is from the moment it ran. A
 * seed that "pretends today is a working day" moves the anchor back to a working day; screens of demo
 * tenants then run that far behind real time so "today" is the seeded day. Null outside demo tenants.
 */
export async function demoClockOffsetMs(scope: TenantDb): Promise<number | null> {
  // "Advance time" (09 §3.4) moves the clock forward too, though not the anchor recordings are keyed on.
  const last = await demoAnchorRow(scope, [...DATA_ANCHORS, 'demo.advanced']);
  return last ? anchorNow(last.anchor).getTime() - last.at.getTime() : null;
}

/**
 * When the demo clock was last set (seed, "Make it today", "Advance time"), in real time; null outside
 * demo tenants. Live and Home count the crew's real-time rows since then as "today" (B282).
 */
export async function demoClockSetAt(scope: TenantDb): Promise<Date | null> {
  const last = await demoAnchorRow(scope, [...DATA_ANCHORS, 'demo.advanced']);
  return last?.at ?? null;
}

/** The rows that say where the demo data's "now" is: the seed and "Make it today" (09 §3.2). */
const DATA_ANCHORS = ['demo.seeded', 'demo.shifted'];

/** The demo tenant's last anchor of these kinds and when it was set; null outside demo tenants. */
async function demoAnchorRow(
  scope: TenantDb,
  actions: string[] = DATA_ANCHORS,
): Promise<{ anchor: Anchor; at: Date } | null> {
  const tenant = await getTenant(scope);
  if (!tenant.isDemo) return null;
  const [row] = await unwrap(scope)
    .select({ details: auditLog.details, at: auditLog.createdAt })
    .from(auditLog)
    .where(tenantWhere(scope, auditLog.tenantId, inArray(auditLog.action, actions)))
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  const anchor = row?.details.anchor as Anchor | undefined;
  return row && anchor ? { anchor, at: row.at } : null;
}

/**
 * The demo anchor's "now" (D21): AI inputs of a demo tenant are hashed with their dates written relative
 * to it, so offline recordings still match after a reset on another day. Null outside demo tenants.
 */
export async function demoAnchorInstant(scope: TenantDb): Promise<Date | null> {
  const last = await demoAnchorRow(scope);
  return last ? anchorNow(last.anchor) : null;
}

/**
 * The business "now" of a tenant (09 §1.3): the pinned instant (APP_NOW, never in production) or real
 * time, shifted for a demo tenant by its seed's clock offset. Web and worker use the same rule, so a
 * demo approval is decided, sent and expired on one clock.
 */
export async function businessNow(scope: TenantDb, realNow: Date, pinned?: string | null): Promise<Date> {
  if (pinned) return new Date(pinned);
  const offset = await demoClockOffsetMs(scope);
  return new Date(realNow.getTime() + (offset ?? 0));
}

/** A crew member's mode for the tenant, or null when it is not hired. */
export async function crewMode(scope: TenantDb, roleKey: CrewRoleKey): Promise<CrewMode | null> {
  const [row] = await unwrap(scope)
    .select({ mode: tenantCrew.mode, enabled: tenantCrew.enabled })
    .from(tenantCrew)
    .where(tenantWhere(scope, tenantCrew.tenantId, eq(tenantCrew.roleKey, roleKey)))
    .limit(1);
  return row && row.enabled ? row.mode : null;
}

/**
 * A hired crew member's mode changes (D9: who may is decided by `canSwitchMode`), audited with the person
 * and both modes. Returns the mode before, or null when the crew member is not hired.
 */
export async function setCrewMode(
  scope: TenantDb,
  input: { roleKey: CrewRoleKey; mode: CrewMode; summary: string; now: Date },
): Promise<CrewMode | null> {
  return inTransaction(scope, async (tx) => {
    const [before] = await unwrap(tx)
      .select({ mode: tenantCrew.mode })
      .from(tenantCrew)
      .where(
        tenantWhere(
          tx,
          tenantCrew.tenantId,
          eq(tenantCrew.roleKey, input.roleKey),
          eq(tenantCrew.enabled, true),
        ),
      )
      .for('update')
      .limit(1);
    if (!before) return null;
    await unwrap(tx)
      .update(tenantCrew)
      .set({ mode: input.mode, updatedAt: input.now })
      .where(tenantWhere(tx, tenantCrew.tenantId, eq(tenantCrew.roleKey, input.roleKey)));
    await writeAudit(tx, {
      action: 'crew.mode_changed',
      summary: input.summary,
      subjectType: 'crew',
      details: { roleKey: input.roleKey, from: before.mode, to: input.mode },
    });
    return before.mode;
  });
}

/**
 * The company's golden test (D9, 06 §14): every suite named ran for this tenant since `since` and the
 * latest run of each passed its thresholds.
 */
export async function goldenTestPassed(
  scope: TenantDb,
  input: { suites: readonly string[]; since: Date },
): Promise<boolean> {
  if (input.suites.length === 0) return false;
  const rows = await unwrap(scope)
    .selectDistinctOn([evalRuns.suite], {
      suite: evalRuns.suite,
      passed: sql<boolean>`coalesce((${evalRuns.summary} ->> 'thresholdsPassed')::boolean, false)`,
    })
    .from(evalRuns)
    .where(
      tenantWhere(
        scope,
        evalRuns.tenantId,
        inArray(evalRuns.suite, [...input.suites]),
        // A run on recorded answers proves the recordings, not the live model the company will get (D9).
        notLike(evalRuns.provider, 'fake%'),
        isNotNull(evalRuns.finishedAt),
        gte(evalRuns.finishedAt, input.since),
      ),
    )
    .orderBy(evalRuns.suite, desc(evalRuns.finishedAt));
  return rows.length === input.suites.length && rows.every((r) => r.passed);
}

/** A crew member's role-specific settings saved (Settings › Crew), audited with what changed. */
export async function setCrewSettings(
  scope: TenantDb,
  input: { roleKey: CrewRoleKey; settings: Record<string, unknown>; summary: string; now: Date },
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(tenantCrew)
      .set({ settings: input.settings, updatedAt: input.now })
      .where(tenantWhere(tx, tenantCrew.tenantId, eq(tenantCrew.roleKey, input.roleKey)))
      .returning({ id: tenantCrew.id });
    if (rows.length === 0) return false;
    await writeAudit(tx, {
      action: 'crew.settings_changed',
      summary: input.summary,
      subjectType: 'crew',
      details: { roleKey: input.roleKey, settings: input.settings },
    });
    return true;
  });
}

/** A crew member's role-specific settings (`tenant_crew.settings`), or {} when it is not hired. */
export async function crewSettings(scope: TenantDb, roleKey: CrewRoleKey): Promise<Record<string, unknown>> {
  const [row] = await unwrap(scope)
    .select({ settings: tenantCrew.settings })
    .from(tenantCrew)
    .where(tenantWhere(scope, tenantCrew.tenantId, eq(tenantCrew.roleKey, roleKey)))
    .limit(1);
  return row?.settings ?? {};
}

/** The tenant's active mailbox for a purpose (a check-in goes from quotes@), or null. */
export async function mailboxFor(scope: TenantDb, purpose: MailboxPurpose): Promise<string | null> {
  const [row] = await unwrap(scope)
    .select({ id: mailboxes.id })
    .from(mailboxes)
    .where(
      tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.purpose, purpose), eq(mailboxes.isActive, true)),
    )
    .orderBy(mailboxes.createdAt)
    .limit(1);
  return row?.id ?? null;
}

/** The purpose of a tenant mailbox (quotes@, accounts@), which biases classification (02 §3.1). */
export async function mailboxPurpose(scope: TenantDb, mailboxId: string | null): Promise<string | null> {
  if (!mailboxId) return null;
  const [row] = await unwrap(scope)
    .select({ purpose: mailboxes.purpose })
    .from(mailboxes)
    .where(tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.id, mailboxId)))
    .limit(1);
  return row?.purpose ?? null;
}
