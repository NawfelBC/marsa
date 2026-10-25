import { randomUUID } from 'node:crypto';
import type { ClientRole, Department } from '@marsa/core/enums';
import type { Package } from '@marsa/core/crew';
import { newTraceId } from '@marsa/core/trace';
import { connect } from '../src/client';
import { hashPassword } from '../src/passwords';
import { forTenant, unwrap, type Db, type TenantDb } from '../src/scope';
import { tenants, users } from '../src/schema';
import { TEST_DATABASE_URL } from './db';

// Factories for integration tests: each test creates its own tenants (unique slugs), so tests never
// depend on each other or on the demo seed (10-testing §2).

export function testDb(): Db {
  return connect(TEST_DATABASE_URL, { max: 4 });
}

export interface TestTenant {
  id: string;
  slug: string;
  owner: { id: string; email: string };
  scope: TenantDb;
  scopeFor(userId: string | null, role?: ClientRole | null): TenantDb;
}

export async function createTestTenant(
  db: Db,
  options: { package?: Package; settings?: Record<string, unknown>; isDemo?: boolean; name?: string } = {},
): Promise<TestTenant> {
  const suffix = randomUUID().slice(0, 8);
  const database = unwrap(db);
  const [tenant] = await database
    .insert(tenants)
    .values({
      name: options.name ?? `Test Forwarder ${suffix}`,
      slug: `test-${suffix}`,
      refPrefix: `T${suffix.slice(0, 5).toUpperCase()}`,
      package: options.package ?? 'growth',
      isDemo: options.isDemo ?? false,
      settings: options.settings ?? {},
    })
    .returning();
  const [owner] = await database
    .insert(users)
    .values({
      tenantId: tenant!.id,
      email: `owner-${suffix}@test.marsa`,
      name: 'Test Owner',
      role: 'owner',
      department: 'management',
    })
    .returning();
  const scopeFor = (userId: string | null, role: ClientRole | null = userId ? 'owner' : null) =>
    forTenant(db, {
      tenantId: tenant!.id,
      traceId: newTraceId(),
      actor: { type: userId ? 'user' : 'system', userId, role },
    });
  return {
    id: tenant!.id,
    slug: tenant!.slug,
    owner: { id: owner!.id, email: owner!.email },
    scope: scopeFor(owner!.id),
    scopeFor,
  };
}

export async function createTestUser(
  db: Db,
  tenantId: string | null,
  input: {
    role: ClientRole | 'operator';
    department?: Department | null;
    password?: string;
    name?: string;
    email?: string;
  },
) {
  const [row] = await unwrap(db)
    .insert(users)
    .values({
      tenantId,
      email: input.email ?? `${input.role}-${randomUUID().slice(0, 8)}@test.marsa`,
      name: input.name ?? `Test ${input.role}`,
      role: input.role,
      department: input.department ?? null,
      passwordHash: input.password ? await hashPassword(input.password) : null,
    })
    .returning();
  return row!;
}

/** Drizzle wraps driver errors; this collects the message and the Postgres cause for assertions. */
export async function dbErrorText(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    const parts: string[] = [];
    let current: unknown = err;
    while (current instanceof Error) {
      parts.push(current.message);
      const pg = current as Error & { constraint?: string; detail?: string };
      if (pg.constraint) parts.push(pg.constraint);
      if (pg.detail) parts.push(pg.detail);
      current = current.cause;
    }
    return parts.join(' | ');
  }
  throw new Error('expected the database to refuse the query');
}
