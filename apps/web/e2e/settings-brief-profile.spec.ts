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

test('the owner sets the brief: time, days and languages; the change is kept', async ({ page }, info) => {
  await signedIn(page, await owner(), '/app/settings/brief', password);
  const form = main(page).getByRole('region', { name: 'When and to whom' });
  // Save sits in the page header (design/screens/Settings) and waits for a change; on a phone the bar
  // only appears once there is something to save.
  const save = main(page).getByRole('button', { name: 'Save changes' });
  if (info.project.name === 'mobile') await expect(save).toBeHidden();
  else await expect(save).toBeDisabled();
  await form.getByLabel('Time').fill('06:45');
  await form.getByRole('checkbox', { name: 'Sat', exact: true }).check();
  await form.getByRole('checkbox', { name: 'Arabic', exact: true }).check();
  await save.click();
  await expect(main(page).getByText('Saved. The next brief follows it.')).toBeVisible();
  await expect(save).toBeDisabled();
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
  const save = main(page).getByRole('button', { name: 'Save changes' });
  await form.getByLabel('How the crew addresses you').fill('Mr. Khalid');
  await form.getByLabel('WhatsApp number').fill('+971 50 123 4567');
  await save.click();
  await expect(main(page).getByRole('status')).toHaveText('Saved.');
  await page.reload();
  await expect(main(page).getByLabel('WhatsApp number')).toHaveValue('+971501234567');
  await form.getByLabel('WhatsApp number').fill('12');
  await save.click();
  await expect(form.getByText('An international number like +971501234567.')).toBeVisible();
  // A refused save keeps what was typed; Discard brings back the saved value.
  await expect(form.getByLabel('WhatsApp number')).toHaveValue('12');
  await main(page).getByRole('button', { name: 'Discard' }).click();
  await expect(form.getByLabel('WhatsApp number')).toHaveValue('+971501234567');
  await expect(form.getByText('An international number like +971501234567.')).toHaveCount(0);
});
