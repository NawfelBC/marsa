import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Static tenant guard (10-testing §3.2), alongside the isolation suite: in tenant-scoped modules, every
// query chain that starts at `unwrap(...)` must filter by the scope's tenant (`tenantWhere(` or
// `<scope>.tenantId`). A query that is deliberately global carries a `cross-tenant:` comment saying why.

/** Modules that take a SystemDb or OperatorDb by design (sign-in, operator console, system jobs). */
const NOT_TENANT_SCOPED = new Set([
  'repos/auth.ts',
  'repos/ops.ts',
  'repos/ops-console.ts',
  'repos/ops-alerts.ts',
  'repos/evals.ts',
  'repos/approval-expiry.ts',
  'repos/retention.ts',
  'repos/whatsapp-system.ts',
  'repos/tenant-admin.ts',
  'heartbeats.ts',
  'readiness.ts',
  'observability.ts',
  'scope.ts',
  'client.ts',
]);

const SRC = new URL('.', import.meta.url).pathname;

function modules(): string[] {
  const top = readdirSync(SRC).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const repos = readdirSync(join(SRC, 'repos'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `repos/${f}`);
  return [...top, ...repos].filter((f) => !NOT_TENANT_SCOPED.has(f));
}

/** Each `unwrap(...)` query chain up to the end of its statement, with the comment lines just above it. */
function queryChains(source: string): Array<{ chain: string; context: string; handle: string }> {
  const chains: Array<{ chain: string; context: string; handle: string }> = [];
  const pattern = /unwrap\((\w+)\)\s*\.(select|insert|update|delete|execute)\b/g;
  for (const match of source.matchAll(pattern)) {
    const start = match.index;
    let depth = 0;
    let end = start;
    for (; end < source.length; end++) {
      const char = source[end];
      if (char === '(' || char === '{' || char === '[') depth++;
      else if (char === ')' || char === '}' || char === ']') {
        if (depth === 0) break;
        depth--;
      } else if (char === ';' && depth === 0) break;
    }
    const before = source
      .slice(Math.max(0, start - 400), start)
      .split('\n')
      .slice(-6)
      .join('\n');
    chains.push({ chain: source.slice(start, end), context: before, handle: match[1]! });
  }
  return chains;
}

function isTenantFiltered({ chain, context, handle }: { chain: string; context: string; handle: string }) {
  if (/cross-tenant:/.test(context)) return true;
  // The scope's own tenant id: `scope.tenantId` / `tx.tenantId` (filter, insert value or lock key).
  const scopeTenant = new RegExp(`\\b(scope|tx|${handle})\\.tenantId\\b`);
  return /tenantWhere\(/.test(chain) || scopeTenant.test(chain);
}

describe('tenant guard', () => {
  it('finds query chains (self-check)', () => {
    const sample = `await unwrap(scope).select().from(users).where(eq(users.email, x));\nawait unwrap(scope).select().from(users).where(tenantWhere(scope, users.tenantId));`;
    const found = queryChains(sample);
    expect(found).toHaveLength(2);
    expect(found.map(isTenantFiltered)).toEqual([false, true]);
  });

  it.each(modules())('every query in %s filters by tenant', (file) => {
    const source = readFileSync(join(SRC, file), 'utf8');
    const unfiltered = queryChains(source)
      .filter((c) => !isTenantFiltered(c))
      .map((c) => c.chain.slice(0, 120));
    expect(unfiltered).toEqual([]);
  });
});
