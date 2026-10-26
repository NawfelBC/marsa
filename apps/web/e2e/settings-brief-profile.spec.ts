import AxeBuilder from '@axe-core/playwright';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { signedIn, uniqueEmail } from './helpers';

// Settings › Owner's brief and Your profile (02 §2.11, §2.3), on a company of their own so the demo stays
// as it is. Both widths.

const password = 'brief-profile-password-1';
const main = (page: Page) => page.locator('main:visible');

async function owner() {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Brief Freight', package: 'growth' });
    const email = uniqueEmail('owner');
    await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Khalid Test' });
    return email;
  } finally {
    await db.close();
  }
}

test('the owner sets the brief: time, days and languages; the change is kept', async ({ page }) => {
  await signedIn(page, await owner(), '/app/settings/brief', password);
  const form = main(page).getByRole('region', { name: 'Brief schedule' });
  await form.getByLabel('Time').fill('06:45');
  await form.getByRole('checkbox', { name: 'Sat', exact: true }).check();
  await form.getByRole('checkbox', { name: 'Arabic', exact: true }).check();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(main(page).getByText('Saved. The next brief follows it.')).toBeVisible();
  await page.reload();
  await expect(main(page).getByLabel('Time')).toHaveValue('06:45');
  await expect(main(page).getByRole('checkbox', { name: 'Sat', exact: true })).toBeChecked();
  await expect(main(page).getByRole('region', { name: 'The last brief' })).toContainText(
    'No brief has gone out yet',
  );
  // Without a WhatsApp number a test cannot reach you.
  await main(page).getByRole('button', { name: 'Send me a test' }).click();
  await expect(main(page).getByRole('alert')).toContainText('Add your WhatsApp number');
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
  ).toEqual([]);
});

test('your profile: name, salutation and WhatsApp number', async ({ page }) => {
  await signedIn(page, await owner(), '/app/settings/profile', password);
  const form = main(page).getByRole('form', { name: 'Your profile' });
  await form.getByLabel('How the crew addresses you').fill('Mr. Khalid');
  await form.getByLabel('WhatsApp number').fill('+971 50 123 4567');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('status')).toHaveText('Saved.');
  await page.reload();
  await expect(main(page).getByLabel('WhatsApp number')).toHaveValue('+971501234567');
  await form.getByLabel('WhatsApp number').fill('12');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('An international number like +971501234567.')).toBeVisible();
});
