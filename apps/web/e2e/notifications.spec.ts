import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { E2E_NOW } from './env';
import { signedIn, uniqueEmail } from './helpers';

// Notifications (design/screens/Notifications, PhoneNotifications): unread first in words, the views on a
// desktop, Today and Earlier, and Mark all as read, at 1440 and 390.

const main = (page: Page) => page.locator('main:visible');

async function personWithNotifications() {
  const db = testDb();
  try {
    const t = await createTestTenant(db);
    const password = 'notify-password-123';
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    // The app's clock is the canonical demo morning: "today" is that day, not the machine's.
    const now = new Date(E2E_NOW);
    const day = 86_400_000;
    await rawDb(db)
      .insert(schema.notifications)
      .values([
        {
          tenantId: t.id,
          userId: owner.id,
          kind: 'approval_assigned',
          title: 'Quote ready for your approval',
          body: 'Pricing Officer drafted Q-0001',
          link: '/app/approvals',
          createdAt: new Date(now.getTime() - 60_000),
        },
        {
          tenantId: t.id,
          userId: owner.id,
          kind: 'mention',
          title: 'Reema mentioned you',
          body: 'Can you check the DO?',
          link: null,
          createdAt: new Date(now.getTime() - 60_000),
        },
        {
          tenantId: t.id,
          userId: owner.id,
          kind: 'system',
          title: 'Weekly report is ready',
          body: 'Chief of Staff',
          link: '/app/reports',
          readAt: new Date(now.getTime() - 2 * day),
          createdAt: new Date(now.getTime() - 10 * day),
        },
      ]);
    return { email: owner.email, password };
  } finally {
    await db.close();
  }
}

test('notifications: unread, views, Today and Earlier, mark all as read', async ({ page }, info) => {
  const p = await personWithNotifications();
  await signedIn(page, p.email, '/app/notifications', p.password);
  const m = main(page);
  await expect(m.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(m.getByRole('heading', { name: 'Earlier' })).toBeVisible();
  await expect(m).toContainText('Quote ready for your approval');
  await expect(m).toContainText('Weekly report is ready');
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
  ).toEqual([]);

  if (info.project.name === 'desktop') {
    await expect(m).toContainText('2 unread');
    const views = m.getByRole('navigation', { name: 'Filter notifications' });
    await expect(views.getByRole('link', { name: 'Approvals 1' })).toBeVisible();
    await views.getByRole('link', { name: /Mentions/ }).click();
    await expect(page).toHaveURL(/view=mentions/);
    await expect(main(page)).toContainText('Reema mentioned you');
    await expect(main(page)).not.toContainText('Quote ready for your approval');
    await main(page).getByRole('button', { name: 'Mark all as read' }).click();
  } else {
    await expect(m.getByRole('heading', { name: 'Today · 2 unread' })).toBeVisible();
    await page.getByRole('button', { name: 'Mark all read' }).click();
  }
  await expect(main(page)).not.toContainText('Unread:');
  await expect(page.getByRole('button', { name: /Mark all/ })).toHaveCount(0);
});
