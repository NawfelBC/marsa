import type { CrewRoleKey } from '@marsa/core/crew';
import type { AuditActorType, Role } from '@marsa/core/enums';
import { newTraceId } from '@marsa/core/trace';
import { getContext } from '@marsa/observability';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Database, DbHandle } from './client';

// Tenancy (04-architecture §6): every tenant query needs a TenantContext. Callers outside this package
// only ever hold opaque handles; the drizzle instance behind them is reachable only from repository code
// in packages/db (via `unwrap`, which is not exported from the package root).

/** Who is acting. Operators acting through impersonation carry both identities. */
export interface Actor {
  type: AuditActorType;
  userId: string | null;
  role: Role | null;
  crewRoleKey?: CrewRoleKey | null;
  /** Set when an operator acts while viewing as a client user. */
  operatorId?: string | null;
}

export interface TenantContext {
  tenantId: string;
  actor: Actor;
  traceId: string;
  ip?: string | null;
}

declare const brand: unique symbol;

/** Opaque database handle given to apps (created by `connect`). */
export interface Db {
  readonly [brand]: 'Db';
  close(): Promise<void>;
}

/** Tenant-scoped access: the only way to read or write tenant-owned rows. */
export interface TenantDb {
  readonly [brand]: 'TenantDb';
  readonly ctx: TenantContext;
  readonly tenantId: string;
}

/** Cross-tenant access for authentication and scheduled system jobs (no user data is returned wholesale). */
export interface SystemDb {
  readonly [brand]: 'SystemDb';
  readonly traceId: string;
}

/** Cross-tenant access for the operator console; requires an operator user. */
export interface OperatorDb {
  readonly [brand]: 'OperatorDb';
  readonly operatorId: string;
  readonly traceId: string;
}

// Process-wide registries: a bundler may load this module more than once (Next bundles route handlers
// apart from pages), and a handle created by one copy must be usable by the other.
// The key is a registered symbol rather than a plain property, so it never shows up in enumeration and
// only code that deliberately asks for it can find it; packages/db stays the only caller.
const REGISTRY = Symbol.for('marsa.db.handleRegistry');
const registry = globalThis as unknown as Record<
  symbol,
  { handles: WeakMap<object, Database>; dbHandles: WeakMap<Db, DbHandle> } | undefined
>;
const shared = (registry[REGISTRY] ??= { handles: new WeakMap(), dbHandles: new WeakMap() });
const handles = shared.handles;
const dbHandles = shared.dbHandles;

function wrap<T extends object>(target: T, database: Database): T {
  handles.set(target, database);
  return Object.freeze(target);
}

/** The drizzle instance behind any handle. Internal to packages/db. */
export function unwrap(handle: Db | TenantDb | SystemDb | OperatorDb): Database {
  const database = handles.get(handle);
  if (!database) throw new Error('Unknown database handle');
  return database;
}

export function fromHandle(handle: DbHandle): Db {
  const db = { close: () => handle.close() } as unknown as Db;
  dbHandles.set(db, handle);
  return wrap(db, handle.db);
}

/** The pool behind a Db (admin use: migrations, tests). Internal. */
export function handleOf(db: Db): DbHandle {
  const handle = dbHandles.get(db);
  if (!handle) throw new Error('Unknown database handle');
  return handle;
}

export function forTenant(db: Db, ctx: TenantContext): TenantDb {
  if (!ctx.tenantId) throw new Error('forTenant requires a tenantId');
  return wrap({ ctx, tenantId: ctx.tenantId } as unknown as TenantDb, unwrap(db));
}

export function asSystem(db: Db, traceId: string = getContext()?.traceId ?? newTraceId()): SystemDb {
  return wrap({ traceId } as unknown as SystemDb, unwrap(db));
}

export function asOperator(
  db: Db,
  operator: { userId: string; role: Role },
  traceId: string = getContext()?.traceId ?? newTraceId(),
): OperatorDb {
  if (operator.role !== 'operator') throw new Error('Operator access requires the operator role');
  return wrap({ operatorId: operator.userId, traceId } as unknown as OperatorDb, unwrap(db));
}

/** A system-actor context for crew jobs and schedules running for one tenant. */
export function systemContext(
  tenantId: string,
  traceId: string,
  crewRoleKey: CrewRoleKey | null = null,
): TenantContext {
  return {
    tenantId,
    traceId,
    actor: { type: crewRoleKey ? 'crew' : 'system', userId: null, role: null, crewRoleKey },
  };
}

/** The same handle kind bound to another drizzle instance (a transaction). Internal to packages/db. */
export function rewrap<T extends SystemDb | OperatorDb>(handle: T, database: Database): T {
  return wrap({ ...handle } as T, database);
}

/** A tenant scope bound to a drizzle instance (the demo seed's transaction). Internal to packages/db. */
export function tenantScopeOn(database: Database, ctx: TenantContext): TenantDb {
  return wrap({ ctx, tenantId: ctx.tenantId } as unknown as TenantDb, database);
}

/** Runs `fn` in one transaction with a scope bound to it. */
export async function inTransaction<T>(scope: TenantDb, fn: (tx: TenantDb) => Promise<T>): Promise<T> {
  return unwrap(scope).transaction(async (tx) =>
    fn(wrap({ ctx: scope.ctx, tenantId: scope.tenantId } as unknown as TenantDb, tx as unknown as Database)),
  );
}

/**
 * A read-only transaction (M14 dry run): Postgres refuses every write inside it, so code run here can
 * read the tenant's data but can never create a quote, approval, task or memory, whatever it tries.
 */
export async function readOnlyTransaction<T>(scope: TenantDb, fn: (tx: TenantDb) => Promise<T>): Promise<T> {
  return unwrap(scope).transaction(async (tx) => {
    await tx.execute(sql`set transaction read only`);
    return fn(
      wrap({ ctx: scope.ctx, tenantId: scope.tenantId } as unknown as TenantDb, tx as unknown as Database),
    );
  });
}

/** `tenant_id = scope.tenantId AND …`: every tenant query's WHERE clause starts here. */
export function tenantWhere(
  scope: TenantDb,
  tenantColumn: PgColumn,
  ...conditions: Array<SQL | undefined>
): SQL {
  return and(eq(tenantColumn, scope.tenantId), ...conditions) as SQL;
}
