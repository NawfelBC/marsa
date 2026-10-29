import AxeBuilder from '@axe-core/playwright';
import { DATA_LOCATION_STATEMENT } from '@marsa/core/copy';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { rawDb, schema } from '@marsa/db/admin';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { expect, test } from '@playwright/test';
import { DEMO, linkFromEmail, signIn, signOut, uniqueEmail } from './helpers';

// One short-lived pool per use: Playwright workers may run tests from this file after an afterAll hook.
async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

test.describe('sign-in', () => {
  test('the sign-in page is built in the kit and accessible', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to Marsa' })).toBeVisible();
    await expect(page.getByLabel('Work email')).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/login/forgot');
    await expect(page.getByRole('button', { name: /Switch to (light|dark) mode/ })).toBeVisible();
    await expect(page.getByText(DATA_LOCATION_STATEMENT)).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });

  test('a wrong password is refused with a plain message', async ({ page }) => {
    // A throwaway account, so repeated runs never lock a demo user.
    const user = await withDb(async (db) => {
      const tenant = await createTestTenant(db);
      return createTestUser(db, tenant.id, {
        role: 'staff',
        password: 'right-password-123',
        email: uniqueEmail('wrong'),
      });
    });
    await signIn(page, user.email, 'not-the-password');
    await expect(
      page.getByRole('alert').filter({ hasText: "That email and password don't match" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  for (const [who, email] of [
    ['owner', DEMO.khalid],
    ['manager', DEMO.faisal],
    ['staff', DEMO.sara],
  ] as const) {
    test(`a ${who} signs in to the app and signs out`, async ({ page }) => {
      await signIn(page, email);
      await expect(page).toHaveURL(/\/app$/);
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Good morning');
      await signOut(page);
      await page.goto('/app');
      await expect(page).toHaveURL(/\/login\?next=%2Fapp/);
    });
  }

  test('the operator signs in to the operator console, never the client app', async ({ page }) => {
    const action = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/login'));
    await signIn(page, DEMO.operator);
    // The browser loads /ops itself; an action redirect left the sign-in page showing at /ops on Azure.
    expect((await action).headers()['x-action-redirect']).toBeUndefined();
    await expect(page).toHaveURL(/\/ops$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await page.goto('/app');
    await expect(page).toHaveURL(/\/ops/);
  });

  test('signed-out visitors return to the page they asked for after signing in', async ({ page }) => {
    await page.goto('/app/settings/team');
    await expect(page).toHaveURL(/\/login\?next=%2Fapp%2Fsettings%2Fteam/);
    await page.getByLabel('Email').fill(DEMO.khalid);
    await page.getByLabel('Password').fill('e2e-demo-password-2026');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/settings\/team$/);
  });

  test('signing in writes an audit entry', async ({ page }) => {
    await signIn(page, DEMO.reema);
    await expect(page).toHaveURL(/\/app$/);
    const rows = await withDb((db) =>
      rawDb(db)
        .select({ action: schema.auditLog.action, summary: schema.auditLog.summary })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'auth.login_succeeded'))
        .orderBy(desc(schema.auditLog.createdAt))
        .limit(20),
    );
    expect(rows.some((r) => r.summary === 'Reema Haddad signed in')).toBe(true);
  });
});

test.describe('access rules', () => {
  test('staff and managers cannot open Team and access (404)', async ({ page }) => {
    await signIn(page, DEMO.sara);
    await expect(page).toHaveURL(/\/app$/);
    const res = await page.goto('/app/settings/team');
    expect(res?.status()).toBe(404);
    await page.goto('/app');
    await signOut(page);
    await signIn(page, DEMO.faisal);
    await expect(page).toHaveURL(/\/app$/);
    expect((await page.goto('/app/settings/team'))?.status()).toBe(404);
  });

  test('the operator console is a 404 for client roles', async ({ page }) => {
    await signIn(page, DEMO.khalid);
    await expect(page).toHaveURL(/\/app$/);
    expect((await page.goto('/ops'))?.status()).toBe(404);
    expect((await page.goto('/ops/tenants'))?.status()).toBe(404);
  });
});

test.describe('login lock (02 §2.1)', () => {
  test('after 5 failed attempts the 6th is refused even with the right password', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one run is enough; the lock is per email');
    const user = await withDb(async (db) => {
      const tenant = await createTestTenant(db);
      return createTestUser(db, tenant.id, {
        role: 'staff',
        password: 'right-password-123',
        email: uniqueEmail('lock'),
      });
    });
    for (let i = 0; i < 5; i++) {
      await signIn(page, user.email, 'wrong-password-123');
      await expect(page.getByRole('alert').filter({ hasText: "don't match" })).toBeVisible();
    }
    await signIn(page, user.email, 'right-password-123');
    await expect(page.getByRole('alert').filter({ hasText: 'Too many attempts' })).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe('login lock is per email and IP (B123)', () => {
  test('a stranger locking an email from one IP does not lock the real user out from theirs', async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one run is enough; the lock is per email and IP');
    const user = await withDb(async (db) => {
      const tenant = await createTestTenant(db);
      return createTestUser(db, tenant.id, {
        role: 'staff',
        password: 'right-password-123',
        email: uniqueEmail('lock-ip'),
      });
    });
    const from = async (ip: string) =>
      (await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': ip } })).newPage();
    const attacker = await from('198.51.100.7');
    for (let i = 0; i < 5; i++) {
      await signIn(attacker, user.email, 'wrong-password-123');
      await expect(attacker.getByRole('alert').filter({ hasText: "don't match" })).toBeVisible();
    }
    await signIn(attacker, user.email, 'right-password-123');
    await expect(attacker.getByRole('alert').filter({ hasText: 'Too many attempts' })).toBeVisible();

    const owner = await from('203.0.113.20');
    await signIn(owner, user.email, 'right-password-123');
    await owner.waitForURL((url) => !url.pathname.startsWith('/login'));
    await attacker.context().close();
    await owner.context().close();
  });
});

test.describe('invites, password reset and deactivation', () => {
  test('owner invites a staff member, who sets a password, resets it, and is signed out when deactivated', async ({
    page,
    browser,
  }) => {
    const email = uniqueEmail('new-staff');
    await signIn(page, DEMO.khalid, undefined, '/app/settings/team');
    // The Settings frame: its h1 is "Settings"; the section is named in the page title (both widths).
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeAttached();
    await expect(page).toHaveTitle('Team · Marsa');
    await page.getByLabel('Name').fill('Aisha Karim');
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Role').selectOption('staff');
    await page.getByLabel('Department').selectOption('operations');
    await page.getByRole('button', { name: 'Send invite', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: `Invite sent to ${email}` })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: email })).toContainText('Invited');

    // The invitee accepts in a fresh browser.
    const invitee = await browser.newContext();
    const inviteePage = await invitee.newPage();
    const inviteLink = await linkFromEmail(email, /invited you to Marsa/, '/invite/');
    await inviteePage.goto(inviteLink);
    await expect(
      inviteePage.getByRole('heading', { level: 1, name: 'Join Kanzara Cargo Services' }),
    ).toBeVisible();
    await inviteePage.getByLabel('New password').fill('short');
    await inviteePage.getByLabel('Confirm the password').fill('short');
    await inviteePage.getByRole('button', { name: 'Set password and continue' }).click();
    await expect(inviteePage.getByRole('alert').filter({ hasText: 'at least 10 characters' })).toBeVisible();
    await inviteePage.getByLabel('New password').fill('aisha-first-password');
    await inviteePage.getByLabel('Confirm the password').fill('aisha-first-password');
    await inviteePage.getByRole('button', { name: 'Set password and continue' }).click();
    await expect(inviteePage).toHaveURL(/\/login\?notice=invited/);
    // The link is single use.
    await inviteePage.goto(inviteLink);
    await expect(
      inviteePage.getByRole('heading', { level: 1, name: 'This invite no longer works' }),
    ).toBeVisible();
    await signIn(inviteePage, email, 'aisha-first-password');
    await expect(inviteePage).toHaveURL(/\/app$/);

    // Password reset through the emailed link.
    const resetContext = await browser.newContext();
    const resetPage = await resetContext.newPage();
    await resetPage.goto('/login/forgot');
    await resetPage.getByLabel('Email').fill(email);
    await resetPage.getByRole('button', { name: 'Send reset link' }).click();
    await expect(resetPage.getByRole('status')).toContainText('If that email has a Marsa account');
    const resetLink = await linkFromEmail(email, /Reset your Marsa password/, '/login/reset/');
    await resetPage.goto(resetLink);
    await resetPage.getByLabel('New password').fill('aisha-second-password');
    await resetPage.getByLabel('Confirm the password').fill('aisha-second-password');
    await resetPage.getByRole('button', { name: 'Save the new password' }).click();
    await expect(resetPage).toHaveURL(/\/login\?notice=reset/);
    // The reset ended the invitee's existing session everywhere (session_version bumped).
    await inviteePage.goto('/app');
    await expect(inviteePage).toHaveURL(/\/login/);
    await signIn(inviteePage, email, 'aisha-first-password');
    await expect(inviteePage.getByRole('alert').filter({ hasText: "don't match" })).toBeVisible();
    await signIn(inviteePage, email, 'aisha-second-password');
    await expect(inviteePage).toHaveURL(/\/app$/);

    // The owner deactivates her; her open session ends on the next request.
    await page.reload();
    const row = page.getByRole('row').filter({ hasText: email });
    await row.getByRole('button', { name: 'Deactivate' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Deactivated' })).toBeVisible();
    await inviteePage.goto('/app');
    await expect(inviteePage).toHaveURL(/\/login/);
    await signIn(inviteePage, email, 'aisha-second-password');
    await expect(inviteePage.getByRole('alert').filter({ hasText: "don't match" })).toBeVisible();

    await invitee.close();
    await resetContext.close();
  });

  test('the forgot-password form answers the same for unknown emails', async ({ page }) => {
    await page.goto('/login/forgot');
    await page.getByLabel('Email').fill(uniqueEmail('nobody'));
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('status')).toContainText('If that email has a Marsa account');
  });

  test('a tampered reset link is refused', async ({ page }) => {
    await page.goto('/login/reset/not-a-real-token-value');
    await expect(page.getByRole('heading', { level: 1, name: 'This link no longer works' })).toBeVisible();
  });
});

test.describe('operator impersonation (02 §2.1)', () => {
  test('View as shows a banner on every page, is audited, and ends cleanly', async ({ page }) => {
    const started = new Date(Date.now() - 1000);
    await signIn(page, DEMO.operator);
    await page.getByRole('link', { name: 'Kanzara Cargo Services' }).click();
    await page
      .getByRole('row')
      .filter({ hasText: 'Faisal Rahman' })
      .getByRole('button', { name: 'View as Faisal' })
      .click();
    await expect(page).toHaveURL(/\/app$/);
    const banner = page.getByRole('region', { name: 'Operator view' });
    await expect(banner).toContainText('Viewing as Faisal Rahman · Kanzara Cargo Services');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Good morning, Faisal');
    await banner.getByRole('button', { name: 'End' }).click();
    await expect(page).toHaveURL(/\/ops\/tenants\/[0-9a-f-]+$/);
    await expect(page.getByRole('region', { name: 'Operator view' })).toHaveCount(0);

    const audit = await withDb((db) =>
      rawDb(db)
        .select({ action: schema.auditLog.action, actorType: schema.auditLog.actorType })
        .from(schema.auditLog)
        // Other specs write operator audit rows in parallel: only this run's impersonation rows count.
        .where(
          and(
            eq(schema.auditLog.actorType, 'operator'),
            inArray(schema.auditLog.action, [
              'operator.impersonation_started',
              'operator.impersonation_ended',
            ]),
            gte(schema.auditLog.createdAt, started),
          ),
        )
        .orderBy(desc(schema.auditLog.createdAt))
        .limit(50),
    );
    const actions = audit.map((a) => a.action);
    expect(actions).toContain('operator.impersonation_started');
    expect(actions).toContain('operator.impersonation_ended');
  });
});
