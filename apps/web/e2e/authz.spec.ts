import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { DEMO_TENANT } from '@marsa/fixtures';
import { expect, test, type APIResponse, type Browser } from '@playwright/test';
import { and, eq, isNotNull } from 'drizzle-orm';
import { DEMO, signedIn } from './helpers';

// The runtime half of the authorization matrix (10-testing §6.4, `security/authz-matrix.ts`): every
// route handler called as each role — signed out, staff, manager, owner, the operator, and the owner of
// another company — with the answer each must get. Server actions are covered by the static half and
// by each milestone's flows.

type Role = 'anon' | 'staff' | 'manager' | 'owner' | 'operator' | 'other';
/** ok: 2xx (with the demo's data when `marker` is set); login / ops: redirected there; nf: 404; deny: 401 or 403. */
type Outcome = 'ok' | 'login' | 'ops' | 'nf' | 'deny' | 'ok-empty';

interface RouteCase {
  name: string;
  method?: 'GET' | 'POST';
  path: (ids: Ids) => string;
  marker?: string;
  form?: Record<string, string>;
  expect: Record<Role, Outcome>;
}

interface Ids {
  fileId: string;
  rateSheetId: string;
}

const APP_USERS = { staff: 'ok', manager: 'ok', owner: 'ok' } as const;
const NONE = '00000000-0000-4000-8000-000000000000';

const CASES: RouteCase[] = [
  {
    name: 'health',
    path: () => '/api/health',
    expect: { anon: 'ok', staff: 'ok', manager: 'ok', owner: 'ok', operator: 'ok', other: 'ok' },
  },
  {
    name: 'add-in manifest',
    path: () => '/addin/manifest.xml',
    expect: { anon: 'ok', staff: 'ok', manager: 'ok', owner: 'ok', operator: 'ok', other: 'ok' },
  },
  {
    name: 'search results',
    path: () => '/app/search/results?q=KCS-10342',
    // The answer echoes the query: the customer's name shows that a result came back.
    marker: 'Gulf Steel Works',
    expect: { anon: 'login', ...APP_USERS, operator: 'ops', other: 'ok-empty' },
  },
  {
    // An Excel file: status only (its tenant scoping is the shipment list's, tested in tenancy).
    name: 'shipments export',
    path: () => '/app/shipments/export',
    expect: { anon: 'login', ...APP_USERS, operator: 'ops', other: 'ok' },
  },
  {
    name: 'weekly report PDF',
    path: () => '/app/reports/2026-W43/pdf',
    expect: { anon: 'login', ...APP_USERS, operator: 'ops', other: 'nf' },
  },
  {
    // Each company's own figures: another company gets its own (empty) results.
    name: 'results PDF',
    path: () => '/app/results/pdf?period=week',
    expect: { anon: 'login', ...APP_USERS, operator: 'ops', other: 'ok' },
  },
  {
    name: 'stored file',
    path: (ids) => `/api/files/${ids.fileId}`,
    expect: { anon: 'nf', ...APP_USERS, operator: 'nf', other: 'nf' },
  },
  {
    name: 'rate sheet rows not imported',
    path: (ids) => `/app/settings/rate-sheets/${ids.rateSheetId}/errors`,
    // Signed out: the proxy sends every /app URL to sign-in before the route runs.
    expect: { anon: 'login', ...APP_USERS, operator: 'nf', other: 'nf' },
  },
  {
    name: 'tender output of another company',
    path: () => `/app/tenders/${NONE}/output`,
    expect: { anon: 'login', staff: 'nf', manager: 'nf', owner: 'nf', operator: 'nf', other: 'nf' },
  },
  {
    name: 'operator audit export',
    path: () => '/ops/audit/export',
    // Signed in but not an operator: a 404, never a hint that /ops exists (02 §2.1).
    expect: { anon: 'login', staff: 'nf', manager: 'nf', owner: 'nf', operator: 'ok', other: 'nf' },
  },
  {
    name: 'audit log export',
    method: 'POST',
    path: () => '/app/settings/audit/export',
    expect: { anon: 'login', staff: 'deny', manager: 'ok', owner: 'ok', operator: 'ops', other: 'ok' },
  },
  {
    name: 'all-data export (refused before any data is read)',
    method: 'POST',
    path: () => '/app/settings/data/export',
    expect: { anon: 'login', staff: 'deny', manager: 'deny', owner: 'ok', operator: 'ops', other: 'ok' },
  },
  {
    name: 'WhatsApp webhook subscription check without the verify token',
    path: () => '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=guess&hub.challenge=1',
    expect: { anon: 'deny', staff: 'deny', manager: 'deny', owner: 'deny', operator: 'deny', other: 'deny' },
  },
  {
    name: 'WhatsApp webhook delivery without Meta’s signature',
    method: 'POST',
    path: () => '/api/webhooks/whatsapp',
    expect: { anon: 'deny', staff: 'deny', manager: 'deny', owner: 'deny', operator: 'deny', other: 'deny' },
  },
  {
    name: 'add-in API without its bearer token',
    path: () => '/api/addin/message?id=x',
    expect: { anon: 'deny', staff: 'deny', manager: 'deny', owner: 'deny', operator: 'deny', other: 'deny' },
  },
];

const ROLES: Role[] = ['anon', 'staff', 'manager', 'owner', 'operator', 'other'];
const otherPassword = 'authz-other-password-1';

async function context(browser: Browser, role: Role, otherOwner: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const email = { staff: DEMO.sara, manager: DEMO.faisal, owner: DEMO.khalid, operator: DEMO.operator }[
    role as 'staff'
  ];
  if (role === 'other') await signedIn(page, otherOwner, '/app', otherPassword);
  else if (role !== 'anon') await signedIn(page, email, role === 'operator' ? '/ops' : '/app');
  return { ctx, page };
}

function assertOutcome(
  res: APIResponse,
  body: string,
  outcome: Outcome,
  marker: string | undefined,
  label: string,
) {
  const status = res.status();
  const location = res.headers()['location'] ?? '';
  if (outcome === 'ok' || outcome === 'ok-empty') {
    expect(status, label).toBeGreaterThanOrEqual(200);
    expect(status, label).toBeLessThan(300);
    if (marker && outcome === 'ok') expect(body, label).toContain(marker);
    if (marker && outcome === 'ok-empty') expect(body, label).not.toContain(marker);
  } else if (outcome === 'login') {
    expect([302, 303, 307, 308], label).toContain(status);
    expect(location, label).toContain('/login');
  } else if (outcome === 'ops') {
    expect([302, 303, 307, 308], label).toContain(status);
    expect(location, label).toMatch(/\/ops(\?|$)/);
  } else if (outcome === 'nf') expect(status, label).toBe(404);
  else expect([401, 403], label).toContain(status);
}

test.describe('Authorization matrix: route handlers × roles (10-testing §6.4)', () => {
  // Playwright reads the fixtures from the first argument's pattern, so it must be a pattern.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'HTTP checks: one viewport is enough');
  });

  test('every route answers each role as the matrix says', async ({ browser }) => {
    test.setTimeout(180_000);
    const db = testDb();
    let ids: Ids;
    let otherOwner = '';
    try {
      const raw = rawDb(db);
      const [demo] = await raw
        .select({ id: schema.tenants.id })
        .from(schema.tenants)
        .where(eq(schema.tenants.slug, DEMO_TENANT.slug));
      const [file] = await raw
        .select({ id: schema.files.id })
        .from(schema.files)
        .where(eq(schema.files.tenantId, demo!.id))
        .limit(1);
      const [sheet] = await raw
        .select({ id: schema.rateSheets.id })
        .from(schema.rateSheets)
        .where(and(eq(schema.rateSheets.tenantId, demo!.id), isNotNull(schema.rateSheets.id)))
        .limit(1);
      ids = { fileId: file!.id, rateSheetId: sheet!.id };
      const t = await createTestTenant(db, { name: 'Authz Other Co' });
      otherOwner = `authz-other-${Date.now()}@example.com`;
      await createTestUser(db, t.id, { role: 'owner', email: otherOwner, password: otherPassword });
    } finally {
      await db.close();
    }
    for (const role of ROLES) {
      const { ctx, page } = await context(browser, role, otherOwner);
      try {
        for (const c of CASES) {
          const url = c.path(ids);
          const res =
            c.method === 'POST'
              ? await page.request.post(url, { maxRedirects: 0, form: c.form ?? {} })
              : await page.request.get(url, { maxRedirects: 0 });
          const body = res.status() < 300 && c.marker ? await res.text() : '';
          assertOutcome(res, body, c.expect[role], c.marker, `${c.name} as ${role}`);
        }
      } finally {
        await ctx.close();
      }
    }
  });

  test('security headers: a CSP everywhere, framing only for the Outlook add-in', async ({ request }) => {
    const page = await request.get('/login');
    expect(page.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(page.headers()['x-frame-options']).toBe('DENY');
    expect(page.headers()['strict-transport-security']).toContain('max-age=');
    const addin = await request.get('/addin/outlook');
    expect(addin.headers()['content-security-policy']).toContain('https://outlook.office.com');
    expect(addin.headers()['content-security-policy']).toContain('https://appsforoffice.microsoft.com');
    expect(addin.headers()['x-frame-options']).toBeUndefined();
  });
});
