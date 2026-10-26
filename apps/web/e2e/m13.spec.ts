import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { DEMO, signedIn } from './helpers';

// M13: the operator's demo controls (09 §3). Changes run on a demo copy; the canonical demo is only read.

const main = (page: Page) => page.locator('main:visible');
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

test.describe('Demo controls (M13)', () => {
  // Playwright reads the fixtures from the first argument's pattern, so it must be a pattern.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'the operator console is a desktop tool');
  });

  test('the canonical demo offers the reset; "Make it today" moves a copy to today', async ({ page }) => {
    await signedIn(page, DEMO.operator, '/ops/demo');
    const m = main(page);
    const dates = m.getByRole('region', { name: 'Reset and dates' });
    await expect(dates.getByRole('button', { name: 'Reset to canonical state' })).toBeVisible();
    await expect(dates).toContainText('The demo\'s "now" is');
    await axe(page);

    // A copy seeded three days ago.
    const db = testDb();
    let tenantId = '';
    try {
      const t = await createTestTenant(db, { name: 'Demo Copy Shift', isDemo: true });
      tenantId = t.id;
      const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000);
      const date = threeDaysAgo.toISOString().slice(0, 10);
      await rawDb(db)
        .insert(schema.auditLog)
        .values({
          tenantId: t.id,
          actorType: 'operator',
          action: 'demo.seeded',
          summary: 'Demo data loaded',
          details: { anchor: { date, time: '09:46', timeZone: 'Asia/Dubai' } },
          traceId: `MR-${Math.random().toString(36).slice(2, 10)}`,
          createdAt: threeDaysAgo,
        });
    } finally {
      await db.close();
    }
    await page.goto(`/ops/demo?tenant=${tenantId}`);
    await expect(dates).toContainText('this one is a copy');
    await dates.getByRole('button', { name: 'Make it today' }).click();
    await expect(dates.getByRole('status')).toContainText(/Moved \d days/);
  });

  test('scenarios list the nine with their status; a copy without the demo mailbox says so', async ({
    page,
  }) => {
    const db = testDb();
    let tenantId = '';
    try {
      tenantId = (await createTestTenant(db, { name: 'Demo Copy Scenarios', isDemo: true })).id;
    } finally {
      await db.close();
    }
    await signedIn(page, DEMO.operator, `/ops/demo?tenant=${tenantId}`);
    const scenarios = main(page).getByRole('region', { name: 'Scenarios' });
    await expect(scenarios.locator('li[data-scenario]')).toHaveCount(9);
    const first = scenarios.locator('li[data-scenario="quote_request"]');
    await expect(first).toContainText('New quote request from Al Majid');
    await expect(first).toContainText('Idle');
    // The Full package's two wait for the switch; the staff question opens a screen.
    await expect(scenarios.locator('li[data-scenario="tender"]')).toContainText('Needs the Full package.');
    await expect(
      scenarios.locator('li[data-scenario="tender"]').getByRole('button', { name: 'Run' }),
    ).toBeDisabled();
    await expect(
      scenarios.locator('li[data-scenario="staff_question"]').getByRole('link', { name: 'Open' }),
    ).toHaveAttribute('href', /\/app\/ask\?q=Does%20Oasis%20Medical/);
    await first.getByRole('button', { name: 'Run' }).click();
    await expect(first.getByRole('alert')).toHaveText('The demo mailbox is not connected for this tenant.');
    await axe(page);
  });

  test('the AI mode switch puts a demo copy offline and the operator header says so', async ({ page }) => {
    const db = testDb();
    let tenantId = '';
    try {
      tenantId = (await createTestTenant(db, { name: 'Demo Copy Offline', isDemo: true })).id;
    } finally {
      await db.close();
    }
    await signedIn(page, DEMO.operator, `/ops/demo?tenant=${tenantId}`);
    const mode = main(page).getByRole('region', { name: 'AI mode' });
    await expect(mode).toContainText('Live');
    await mode.getByRole('button', { name: 'Switch to offline' }).click();
    await expect(mode.getByRole('status')).toContainText('Offline: recorded answers');
    await expect(page.locator('header').getByText('Offline demo mode')).toBeVisible();
    // Live needs the Gemini key, which the E2E servers do not have: the copy stays offline.
    await mode.getByRole('button', { name: 'Switch to live AI' }).click();
    await expect(mode.getByRole('alert')).toContainText('Live needs GEMINI_API_KEY');
    // Back to live through the database, so other operator pages in this run show no badge.
    const cleanup = testDb();
    try {
      await rawDb(cleanup)
        .update(schema.tenants)
        .set({ aiConfig: {} })
        .where(eq(schema.tenants.id, tenantId));
    } finally {
      await cleanup.close();
    }
  });
});
