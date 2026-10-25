import AxeBuilder from '@axe-core/playwright';
import { newTraceId } from '@marsa/core/trace';
import { forTenant, reportsRepo, systemContext } from '@marsa/db';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, linkFromEmail, signedIn, uniqueEmail } from './helpers';

// M8: the weekly and monthly results (02 §2.12) at 1440 and 390 from the seeded demo (09 §1.5: week 43,
// 3,412 tasks, ~186 h, AED 6,910, before and after against 8 to 19 September). Sending to the owner runs
// in a company of its own, so the canonical demo stays untouched.

const main = (page: Page) => page.locator('main:visible');

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

test.describe('Reports (demo)', () => {
  test('desktop: week 43 as designed, the narrative in English and Arabic', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.khalid, '/app/reports');
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1, name: 'Week 43 · 19 to 25 October' })).toBeVisible();
    const headline = m.getByRole('region', { name: 'Headline' });
    await expect(headline).toContainText('3,412tasks handled by the crew');
    await expect(headline).toContainText('~186 hof staff time freed, estimated');
    await expect(headline).toContainText('AED 6,910in errors caught before payment');
    await expect(headline.getByRole('img', { name: /Tasks per day/ })).toHaveAccessibleName(
      'Tasks per day: Mon 612, Tue 571, Wed 598, Thu 640, Fri 452, Sat 389, Sun 150',
    );
    const crew = m.getByRole('region', { name: 'By crew member' });
    await expect(crew).toContainText('Operations Coordinator1,840');
    await expect(crew).toContainText('Others (4)206');
    const table = m.getByRole('table', { name: 'Before and after Marsa' });
    await expect(table.getByRole('row', { name: /Median first reply/ })).toContainText(
      '3 h 20 min14 min14× faster',
    );
    await expect(table.getByRole('row', { name: /answered the same day/ })).toContainText('61%97%+36 points');
    await expect(table.getByRole('row', { name: /Document errors/ })).toContainText('not measured19new');
    await expect(m).toContainText('measured during your diagnostic, 8 to 19 September');
    const narrative = m.getByRole('region', { name: 'From your Chief of Staff' });
    await expect(narrative).toContainText('Quote replies went out in a median of 14 min this week');
    await expect(m.getByRole('navigation', { name: 'Earlier reports' })).toContainText('Week 42');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

    await narrative.getByRole('link', { name: 'العربية' }).click();
    await expect(page).toHaveURL(/lang=ar/);
    const arabic = main(page).getByRole('region', { name: 'From your Chief of Staff' });
    await expect(arabic.locator('[dir="rtl"]')).toContainText('مرسى');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

  test('monthly: September and the earlier weeks open by their period', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.khalid, '/app/reports?kind=month');
    await expect(main(page).getByRole('heading', { level: 1, name: /September 2026/ })).toBeVisible();
    await page.goto('/app/reports/2026-W42');
    await expect(
      main(page).getByRole('heading', { level: 1, name: 'Week 42 · 12 to 18 October' }),
    ).toBeVisible();
    // A period without a report says so instead of failing.
    const missing = await page.goto('/app/reports/2026-W30');
    expect(missing?.status()).toBe(404);
  });

  test('Download PDF gives the report as a PDF', async ({ page }) => {
    await signedIn(page, DEMO.khalid, '/app/reports');
    const res = await page.request.get('/app/reports/2026-W43/pdf');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('application/pdf');
    expect((await res.body()).subarray(0, 5).toString()).toBe('%PDF-');
    // Signed out, nothing.
    await page.context().clearCookies();
    const anonymous = await page.request.get('/app/reports/2026-W43/pdf', { maxRedirects: 0 });
    expect(anonymous.status()).not.toBe(200);
  });

  test('phone: the figures, before and after as a list, send at the end', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    await signedIn(page, DEMO.khalid, '/app/reports');
    const m = main(page);
    await expect(m.getByRole('heading', { name: 'Week 43' })).toBeVisible();
    await expect(m.getByText('19 to 25 October')).toBeVisible();
    await expect(m.getByRole('region', { name: 'Headline' })).toContainText('3,412');
    await expect(m.getByText('~186 h', { exact: true })).toBeVisible();
    const list = m.getByRole('group', { name: 'Before and after Marsa' });
    await expect(list).toContainText('Median first reply to a quote3 h 20 min → 14 min14× faster');
    await expect(list).toContainText('Invoices checked line by linespot checks → 100%all');
    await expect(m.getByRole('button', { name: 'Send to owner on WhatsApp' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
});

test('a manager sends the report to the owner; staff cannot', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one width is enough for the action');
  const password = 'report-password-123';
  const { manager, staff, ownerEmail } = await withDb(async (db) => {
    const t = await createTestTenant(db, { name: 'Oasis Forwarding' });
    const manager = await createTestUser(db, t.id, { role: 'manager', email: uniqueEmail('mgr'), password });
    const staff = await createTestUser(db, t.id, { role: 'staff', email: uniqueEmail('staff'), password });
    const scope = forTenant(db, systemContext(t.id, newTraceId(), 'chief_of_staff'));
    await reportsRepo.saveReport(scope, {
      periodKind: 'week',
      periodStart: '2026-10-19',
      periodEnd: '2026-10-25',
      metrics: { label: 'Week 43 · 19 to 25 October', tasks: 120, hoursFreed: 7, errorsCaughtMinor: 0 },
      narrative: null,
      aiCallId: null,
    });
    return { manager: manager.email, staff: staff.email, ownerEmail: t.owner.email };
  });

  await signedIn(page, staff, '/app/reports', password);
  await expect(main(page).getByRole('heading', { level: 1, name: /Week 43/ })).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Send to owner on WhatsApp' })).toHaveCount(0);

  await page.context().clearCookies();
  await signedIn(page, manager, '/app/reports', password);
  await main(page).getByRole('button', { name: 'Send to owner on WhatsApp' }).click();
  await expect(main(page).getByRole('status')).toContainText('Sent to');
  // The owner has no WhatsApp number here, so internalNotify sends it by email instead.
  expect(await linkFromEmail(ownerEmail, /Results · Week 43/, '/app/reports/')).toBe('/app/reports/2026-W43');
});
