import AxeBuilder from '@axe-core/playwright';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { signedIn, uniqueEmail } from './helpers';

// A customer added by hand, before it has ever emailed: a new company's existing accounts and their
// payment terms. Both widths.

const password = 'customers-password-1';
const main = (page: Page) => page.locator('main:visible');

async function company() {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Harbour Freight', package: 'core' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const staff = await createTestUser(db, t.id, {
      role: 'staff',
      department: 'operations',
      email: uniqueEmail('staff'),
      password,
    });
    return { owner: owner.email, staff: staff.email };
  } finally {
    await db.close();
  }
}

test('the owner adds a customer with its payment terms; a second one with the same name is refused', async ({
  page,
}, info) => {
  const c = await company();
  await signedIn(page, c.owner, '/app/customers', password);
  if (info.project.name === 'mobile') await page.getByRole('link', { name: 'Add customer' }).click();
  else await main(page).getByRole('link', { name: 'Add customer' }).click();
  await page.waitForURL('**/app/customers/new');
  const m = main(page);
  await m.getByLabel('Name').fill('Al Noor Trading LLC');
  await m.getByLabel('Emails').fill('Accounts@alnoor-trading.ae, ops@alnoor-trading.ae');
  await m.getByLabel('Payment terms (days)').fill('45');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await m.getByRole('button', { name: 'Add the customer' }).click();
  await page.waitForURL(/\/app\/customers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Al Noor Trading');
  await expect(main(page).getByRole('definition').filter({ hasText: '45 days' })).toBeVisible();
  await expect(main(page).getByRole('region', { name: 'Contacts' })).toContainText(
    'accounts@alnoor-trading.ae, ops@alnoor-trading.ae',
  );

  await page.goto('/app/customers/new');
  await main(page).getByLabel('Name').fill('AL NOOR TRADING L.L.C.');
  await main(page).getByRole('button', { name: 'Add the customer' }).click();
  await expect(main(page).getByRole('alert')).toContainText('is already a customer');
});

test('operations staff see no way to add a customer', async ({ page }) => {
  const c = await company();
  await signedIn(page, c.staff, '/app/customers', password);
  await expect(page.getByRole('link', { name: 'Add customer' })).toHaveCount(0);
  const response = await page.goto('/app/customers/new');
  expect(response?.status()).toBe(404);
});
