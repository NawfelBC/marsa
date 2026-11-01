import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { rawDb, schema } from '@marsa/db/admin';
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, linkFromEmail, signIn, uniqueEmail } from './helpers';

// Milestone gate "invite and reset work for each role" (02 §2.1), and server actions refusing another
// tenant's ids (10-testing #58).

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const article = (word: string) => (/^[aeiou]/.test(word) ? 'an' : 'a');

async function resetPassword(page: Page, email: string, password: string) {
  await page.goto('/login/forgot');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText('If that email has a Marsa account');
  await page.goto(await linkFromEmail(email, /Reset your Marsa password/, '/login/reset/'));
  await page.getByLabel('New password').fill(password);
  await page.getByLabel('Confirm the password').fill(password);
  await page.getByRole('button', { name: 'Save the new password' }).click();
  await expect(page).toHaveURL(/\/login\?notice=reset$/);
}

test.describe('password reset for every role', () => {
  for (const role of ['owner', 'manager', 'staff', 'operator'] as const) {
    test(`${article(role)} ${role} resets their password and signs in with it`, async ({ page }) => {
      const email = uniqueEmail(`reset-${role}`);
      await withDb(async (db) => {
        const tenantId = role === 'operator' ? null : (await createTestTenant(db)).id;
        await createTestUser(db, tenantId, { role, email, password: 'old-password-123' });
      });
      await resetPassword(page, email, `new-${role}-password-1`);
      await signIn(page, email, `new-${role}-password-1`);
      await expect(page).toHaveURL(role === 'operator' ? /\/ops$/ : /\/app$/);
    });
  }
});

test.describe('invites for every client role', () => {
  // Staff is covered end to end in auth.spec.ts (invite, reset, deactivation).
  for (const [role, label] of [
    ['manager', 'Manager'],
    ['owner', 'Owner'],
  ] as const) {
    test(`the owner invites ${article(role)} ${role}, who joins with the right access`, async ({
      page,
      browser,
    }) => {
      const email = uniqueEmail(`invite-${role}`);
      await signIn(page, DEMO.khalid, undefined, '/app/settings/team');
      await page.getByLabel('Name').fill(`New ${label}`);
      await page.getByLabel('Work email').fill(email);
      await page.getByLabel('Role').selectOption(role);
      await page.getByRole('button', { name: 'Send invite', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: `Invite sent to ${email}` })).toBeVisible();

      const invitee = await browser.newContext();
      const inviteePage = await invitee.newPage();
      await inviteePage.goto(await linkFromEmail(email, /invited you to Marsa/, '/invite/'));
      await inviteePage.getByLabel('New password').fill(`${role}-first-password`);
      await inviteePage.getByLabel('Confirm the password').fill(`${role}-first-password`);
      await inviteePage.getByRole('button', { name: 'Set password and continue' }).click();
      await expect(inviteePage).toHaveURL(/\/login\?notice=invited$/);
      await signIn(inviteePage, email, `${role}-first-password`);
      await expect(inviteePage).toHaveURL(/\/app$/);
      // Team and access is the owner's alone.
      const team = await inviteePage.goto('/app/settings/team');
      expect(team?.status()).toBe(role === 'owner' ? 200 : 404);
      await invitee.close();
    });
  }
});

test.describe('server actions refuse another tenant’s ids', () => {
  test('a forged user id from another tenant changes nothing', async ({ page }) => {
    const foreign = await withDb(async (db) => {
      const other = await createTestTenant(db);
      return createTestUser(db, other.id, { role: 'staff', email: uniqueEmail('foreign') });
    });
    await signIn(page, DEMO.khalid, undefined, '/app/settings/team');
    const row = page.getByRole('row').filter({ hasText: 'Sara Thomas' });
    const dialog = page.getByRole('dialog');
    // Under a loaded parallel run the first click can land before the page is interactive: click again
    // until the dialog is open (what the test checks is the server's answer, not the click).
    await expect(async () => {
      if (!(await dialog.isVisible())) await row.getByRole('button', { name: 'Edit' }).click();
      await expect(dialog.getByLabel('Role')).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await dialog.getByLabel('Role').selectOption('owner');
    // Swap the hidden id for the other tenant's user, as a hand-crafted request would.
    await dialog
      .locator('input[name="userId"]')
      .evaluate((input, id) => ((input as HTMLInputElement).value = id), foreign.id);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('This person is no longer on the team.')).toBeVisible();
    const [after] = await withDb((db) =>
      rawDb(db).select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, foreign.id)),
    );
    expect(after?.role).toBe('staff');
  });
});
