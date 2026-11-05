import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb } from '@marsa/db/testing';
import { DEMO_SCENARIOS } from '@marsa/fixtures';
import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { confirmDialog, DEMO, signedIn } from './helpers';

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
    const dates = m.getByRole('region', { name: 'Reset' });
    await expect(dates.getByRole('button', { name: 'Reset demo' })).toBeVisible();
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
    const controls = m.getByRole('region', { name: 'Controls' });
    await controls.getByRole('button', { name: 'Shift dates' }).click();
    await expect(controls.getByRole('status')).toContainText(/Moved \d days/);
  });

  test('scenarios list every one with its status; a copy without the demo mailbox says so', async ({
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
    await expect(scenarios.locator('tr[data-scenario]')).toHaveCount(DEMO_SCENARIOS.length);
    const first = scenarios.locator('tr[data-scenario="quote_request"]');
    await expect(first).toContainText('New quote request from Al Majid');
    await expect(first).toContainText('Idle');
    // The Full package's two wait for the switch; the staff question opens a screen.
    await expect(scenarios.locator('tr[data-scenario="tender"]')).toContainText('Needs Full package');
    await expect(
      scenarios.locator('tr[data-scenario="tender"]').getByRole('button', { name: 'Run' }),
    ).toBeDisabled();
    await expect(
      scenarios.locator('tr[data-scenario="staff_question"]').getByRole('link', { name: 'Open' }),
    ).toHaveAttribute('href', /\/app\/ask\?q=Does%20Oasis%20Medical/);
    await first.getByRole('button', { name: 'Run' }).click();
    await expect(first.getByRole('alert')).toHaveText('The demo mailbox is not connected for this tenant.');
    await axe(page);
  });

  test('the AI mode switch puts a demo copy offline and the operator sidebar says so', async ({ page }) => {
    const db = testDb();
    let tenantId = '';
    try {
      tenantId = (await createTestTenant(db, { name: 'Demo Copy Offline', isDemo: true })).id;
    } finally {
      await db.close();
    }
    await signedIn(page, DEMO.operator, `/ops/demo?tenant=${tenantId}`);
    const controls = main(page).getByRole('region', { name: 'Controls' });
    const mode = controls.getByRole('group', { name: 'AI mode' });
    await expect(mode.getByRole('button', { name: 'Live' })).toHaveAttribute('aria-pressed', 'true');
    await mode.getByRole('button', { name: 'Offline' }).click();
    await expect(controls.getByRole('status')).toContainText('Offline: recorded answers');
    await expect(page.locator('aside.side').getByText('Offline demo mode')).toBeVisible();
    // Live needs the Gemini key: without it (CI) the copy stays offline and says why.
    await mode.getByRole('button', { name: 'Live' }).click();
    await expect(controls.getByRole('alert').or(controls.getByRole('status'))).toContainText(
      /Live needs GEMINI_API_KEY|Live: real AI calls/,
    );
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

  test('pause and resume the crew, clear the outbox, advance time on a demo copy', async ({ page }) => {
    const db = testDb();
    let tenantId = '';
    try {
      tenantId = (await createTestTenant(db, { name: 'Demo Copy Controls', isDemo: true })).id;
    } finally {
      await db.close();
    }
    await signedIn(page, DEMO.operator, `/ops/demo?tenant=${tenantId}`);
    const controls = main(page).getByRole('region', { name: 'Controls' });
    await expect(controls).toContainText("The demo's clock reads");
    await controls.getByRole('button', { name: 'Pause crew' }).click();
    await expect(controls.getByRole('status')).toContainText('Crew paused');
    await expect(controls.getByRole('button', { name: 'Resume crew' })).toBeVisible();
    await expect(controls).toContainText('Paused: new work waits');
    await controls.getByRole('button', { name: 'Resume crew' }).click();
    await expect(controls.getByRole('button', { name: 'Pause crew' })).toBeVisible();
    const outbox = main(page).getByRole('region', { name: 'Demo outbox' });
    await outbox.getByRole('button', { name: 'Clear outbox' }).click();
    await expect(outbox.getByText('Outbox cleared.')).toBeVisible();
    await controls.getByRole('button', { name: '+1 day' }).click();
    await confirmDialog(page, 'Advance 1 day');
    await expect(controls.getByText(/follow-ups, chases and reminders are being checked/)).toBeVisible();
    await axe(page);
  });

  test('a kiosk link opens the simulator without signing in; a forged one does not', async ({
    page,
    browser,
  }) => {
    await signedIn(page, DEMO.operator, '/ops/demo/whatsapp');
    await page.getByRole('button', { name: 'Kiosk link', exact: true }).click();
    const link = page.getByRole('link', { name: 'Kiosk link (12 h)' });
    await expect(link).toBeVisible();
    const href = new URL((await link.getAttribute('href'))!);
    const guest = await browser.newContext();
    try {
      const phone = await guest.newPage();
      await phone.goto(`${href.pathname}${href.search}`);
      await expect(phone.getByRole('navigation', { name: 'Conversations' })).toBeVisible();
      await expect(phone.getByRole('log', { name: 'Messages' })).toBeVisible();
      await phone.goto(`${href.pathname}?k=${encodeURIComponent('forged.token')}`);
      await expect(phone.getByText('This link has expired')).toBeVisible();
      // Revoked: the handed-over phone loses access.
      await page.getByRole('button', { name: 'Revoke kiosk links' }).click();
      await confirmDialog(page, 'Revoke');
      await expect(page.getByText('Kiosk links revoked.')).toBeVisible();
      await phone.goto(`${href.pathname}${href.search}`);
      await expect(phone.getByText('This link has expired')).toBeVisible();
    } finally {
      await guest.close();
    }
  });
});
