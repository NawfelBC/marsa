import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTIONS, ROUTES, type Guard } from './authz-matrix';

// The static half of the authorization matrix (10-testing §6.4): every exported server action and route
// handler is classified in `authz-matrix.ts`, and its code reaches the guard the matrix names (directly
// or through a helper in the same file), with the role rule it promises.

const ROOT = new URL('..', import.meta.url).pathname;

function files(dir: string, keep: (path: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === 'node_modules' || name === '.next' ? [] : files(path, keep);
    return keep(path) ? [path] : [];
  });
}

/** Each exported action / handler of a file with the code it runs: its body plus the same-file helpers it calls. */
function exportsOf(source: string, names: RegExp): Map<string, string> {
  const out = new Map<string, string>();
  const starts = [...source.matchAll(/^export (?:const|async function|function) (\w+)/gm)];
  const helpers = new Map<string, string>();
  for (const m of source.matchAll(/^(?:async )?function (\w+)\([\s\S]*?^}/gm)) helpers.set(m[1]!, m[0]);
  for (const [i, m] of starts.entries()) {
    const name = m[1]!;
    if (!names.test(name)) continue;
    let body = source.slice(m.index, starts[i + 1]?.index ?? source.length);
    // One level of same-file helpers (`decider()`, `editor()`, `requireOwner()`, `demoScope()`).
    for (const [helperName, helper] of helpers)
      if (new RegExp(`\\b${helperName}\\b`).test(body) && !body.includes(helper)) body += `\n${helper}`;
    out.set(name, body);
  }
  return out;
}

const GUARD_CALL: Record<Guard['guard'], RegExp | null> = {
  public: null,
  webhook: null,
  // `getCurrentUser` + `scopeFor` where a refusal must be a bare 404 (file downloads).
  app: /requireAppUser\(|saveSection\(|getCurrentUser\(\)[\s\S]*scopeFor\(/,
  // `getSignedInUser` + an operator role check where a refusal must be a bare 404 (CSV export).
  operator: /requireOperator\(|getSignedInUser\(\)[\s\S]*role !== 'operator'/,
  addin: /requireAddinUser\(/,
  kiosk: /kioskScope\(/,
};

function check(key: string, guard: Guard, code: string) {
  const call = GUARD_CALL[guard.guard];
  if (call) expect(call.test(code), `${key} must call its ${guard.guard} guard`).toBe(true);
  if (guard.guard === 'public' || guard.guard === 'webhook')
    expect(guard.why.length, `${key} says why it is open`).toBeGreaterThan(10);
  // An operator-only action never trusts an app session, and the reverse.
  if (guard.guard === 'operator') expect(code, key).not.toMatch(/requireAppUser\(/);
  if (guard.guard === 'app' && guard.check)
    expect(code, `${key} applies ${guard.check}`).toContain(guard.check);
}

describe('authorization matrix (10-testing §6.4)', () => {
  it('classifies every server action, and each reaches its guard', () => {
    const found: string[] = [];
    for (const path of files(join(ROOT, 'app'), (p) => p.endsWith('.ts'))) {
      const source = readFileSync(path, 'utf8');
      if (!source.startsWith("'use server'")) continue;
      for (const [name, code] of exportsOf(source, /Action$/)) {
        const key = `${relative(ROOT, path)}#${name}`;
        found.push(key);
        const guard = ACTIONS[key];
        expect(guard, `${key} is missing from security/authz-matrix.ts`).toBeDefined();
        check(key, guard!, code);
      }
    }
    expect(
      Object.keys(ACTIONS).filter((k) => !found.includes(k)),
      'matrix entries with no action',
    ).toEqual([]);
    expect(found.length).toBeGreaterThan(80);
  });

  it('classifies every route handler, and each reaches its guard', () => {
    const found: string[] = [];
    for (const path of files(join(ROOT, 'app'), (p) => p.endsWith('/route.ts'))) {
      const source = readFileSync(path, 'utf8');
      for (const [method, code] of exportsOf(source, /^(GET|POST|PUT|PATCH|DELETE)$/)) {
        const key = `${relative(ROOT, path)}#${method}`;
        found.push(key);
        const guard = ROUTES[key];
        expect(guard, `${key} is missing from security/authz-matrix.ts`).toBeDefined();
        check(key, guard!, code);
      }
    }
    expect(
      Object.keys(ROUTES).filter((k) => !found.includes(k)),
      'matrix entries with no route',
    ).toEqual([]);
  });
});
