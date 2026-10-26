import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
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
});
