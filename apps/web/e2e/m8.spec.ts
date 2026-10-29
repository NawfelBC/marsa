import AxeBuilder from '@axe-core/playwright';
import { newTraceId } from '@marsa/core/trace';
import { forTenant, reportsRepo, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, linkFromEmail, signedIn, uniqueEmail } from './helpers';

// M8: the weekly and monthly results (02 §2.12) at 1440 and 390 from the seeded demo (09 §1.5: week 43,
// 3,412 tasks, 14 min median reply, AED 6,910, before and after against 8 to 19 September). Sending to the owner runs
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
    await expect(m).toContainText('Weekly results · written by your Chief of Staff');
    await expect(m).toContainText(
      'Compared with the numbers we measured during your diagnostic, 8 to 19 September.',
    );
    const figures = m.getByRole('region', { name: 'This week' });
    await expect(figures).toContainText('3,412tasks handled by the crew');
    await expect(figures).toContainText('14 minmedian first reply to quote requests');
    // No staff-time estimate anywhere (FEATURES-WOW §4).
    await expect(m).not.toContainText(/staff time|hours? saved|hours? freed/i);
    await expect(figures).toContainText('AED 6,910in errors caught before payment');
    await expect(m.getByRole('region', { name: 'Tasks per day' }).getByRole('img')).toHaveAccessibleName(
      'Tasks per day: Mon 612, Tue 571, Wed 598, Thu 640, Fri 452, Sat 389, Sun 150',
    );
    await figures.getByRole('button', { name: 'How the hours are estimated' }).focus();
    await expect(page.getByRole('tooltip').filter({ visible: true })).toContainText('Quote drafted: 12 min');
    const crew = m.getByRole('region', { name: 'By crew member' });
    await expect(crew).toContainText('Operations Coordinator1,840');
    await expect(crew).toContainText('Others (4)206');
    const table = m.getByRole('table', { name: 'Before and after Marsa' });
    await expect(table.getByRole('row', { name: /Median first reply/ })).toContainText(
      '3 h 20 min14 min14× faster',
    );
    await expect(table.getByRole('row', { name: /answered the same day/ })).toContainText('61%97%+36 points');
    await expect(table.getByRole('row', { name: /Document errors/ })).toContainText('Not measured19New');
    await expect(m).toContainText('"Before" was measured during your diagnostic, 8 to 19 September');
    const narrative = m.getByRole('region', { name: 'From your Chief of Staff' });
    await expect(narrative).toContainText('Quote replies went out in a median of 14 min this week');
    // Weekly and monthly together, newest period first, with when the Chief of Staff wrote each.
    const earlier = m.getByRole('region', { name: 'Earlier reports' }).getByRole('link');
    await expect(earlier.first()).toHaveText('Week 42 · 12 to 18 OctoberWeekly · written Monday 06:00');
    const september = earlier.filter({ hasText: /^September/ });
    await expect(september).toHaveText('SeptemberMonthly · written 1 October');
    await expect(september).toHaveAttribute('href', '/app/reports/2026-09');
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

  test('phone: the figures, tasks per day, before and after, earlier reports, send at the end', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    await signedIn(page, DEMO.khalid, '/app/reports');
    const m = main(page);
    await expect(page.getByRole('banner')).toContainText('Weekly report');
    await expect(page.getByRole('banner')).toContainText('Week 43 · 19 to 25 October');
    await expect(m.getByRole('heading', { level: 1, name: 'Week 43 · 19 to 25 October' })).toBeAttached();
    const figures = m.getByRole('region', { name: 'This week' });
    await expect(figures).toContainText('3,412 tasks');
    await expect(m).not.toContainText(/staff time|hours? saved|hours? freed/i);
    await expect(figures).toContainText('AED 6,910 in errors caught before payment');
    await expect(m.getByRole('region', { name: 'Tasks per day' }).getByRole('img')).toHaveAccessibleName(
      /^Tasks per day: Mon 612/,
    );
    const list = m.getByRole('region', { name: 'Before and after Marsa' });
    await expect(list.getByRole('listitem').first()).toHaveText('Median first reply3 h 20 min → 14 min');
    await expect(list).toContainText('Invoices checked line by lineSpot checks → 100%');
    const earlier = m.getByRole('region', { name: 'Earlier reports' });
    await expect(earlier.getByRole('link').first()).toHaveText('Week 4212 to 18 Oct');
    await expect(earlier.getByRole('link', { name: 'September Monthly' })).toHaveAttribute(
      'href',
      '/app/reports/2026-09',
    );
    await expect(m.getByRole('button', { name: 'Send to owner' })).toBeVisible();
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
      metrics: { label: 'Week 43 · 19 to 25 October', tasks: 120, errorsCaughtMinor: 0 },
      narrative: null,
      aiCallId: null,
    });
    return { manager: manager.email, staff: staff.email, ownerEmail: t.owner.email };
  });

  await signedIn(page, staff, '/app/reports', password);
  await expect(main(page).getByRole('heading', { level: 1, name: /Week 43/ })).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Send to owner' })).toHaveCount(0);

  await page.context().clearCookies();
  await signedIn(page, manager, '/app/reports', password);
  await main(page).getByRole('button', { name: 'Send to owner' }).click();
  await expect(main(page).getByRole('status')).toContainText('Sent to');
  // The owner has no WhatsApp number here, so internalNotify sends it by email instead.
  expect(await linkFromEmail(ownerEmail, /Results · Week 43/, '/app/reports/')).toBe('/app/reports/2026-W43');
});

test.describe('WhatsApp simulator (09 §3.8)', () => {
  test("the owner's conversation shows the seeded 07:30 brief as designed", async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.operator, '/ops/demo/whatsapp');
    await expect(page.getByRole('navigation', { name: 'Conversations' })).toContainText('Mr. Khalid');
    const phone = page.getByRole('region', { name: 'Conversation with Mr. Khalid' });
    await expect(phone.getByText('Marsa · Kanzara Cargo Services', { exact: true })).toBeVisible();
    await expect(phone.getByText('Business account · Chief of Staff', { exact: true })).toBeVisible();
    const log = phone.getByRole('log', { name: 'Messages' });
    const brief = log.locator('.wa-brief').last();
    await expect(brief).toContainText('Good morning, Mr. Khalid');
    await expect(brief).toContainText('Yesterday');
    await expect(brief).toContainText('Needs a decision today');
    await expect(brief).toContainText('1. KCS-10318 invoice still missing, ship arrives Thursday');
    await expect(brief).toContainText('2. Desert Logistics invoice has no tax number');
    await expect(brief.locator('.wa-time')).toHaveText('07:30');
    await expect(log.getByText('Tuesday 27 Oct')).toBeVisible();
    await expect(log.getByRole('link', { name: 'Weekly report' }).last()).toHaveAttribute(
      'href',
      '/app/reports',
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

  test('Send brief now reaches the phone; typing as the owner arrives at the number', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const tenantId = await withDb(async (db) => {
      const t = await createTestTenant(db, { name: 'Simulator Freight', isDemo: true });
      await rawDb(db)
        .update(schema.users)
        .set({ whatsappPhone: '+971509990001', salutation: 'Mr. Sim' })
        .where(eq(schema.users.id, t.owner.id));
      await rawDb(db)
        .insert(schema.connections)
        .values({
          tenantId: t.id,
          kind: 'whatsapp_simulator',
          status: 'connected',
          displayName: 'WhatsApp simulator',
          config: { adapter: 'simulator', phoneNumber: '+97140000001' },
        });
      return t.id;
    });
    await signedIn(page, DEMO.operator, `/ops/demo/whatsapp?tenant=${tenantId}`);
    const phone = page.getByRole('region', { name: 'Conversation with Mr. Sim' });
    await expect(phone).toContainText('No messages yet');
    await page.getByRole('button', { name: 'Send brief now' }).click();
    await expect(page.getByRole('status')).toContainText('writing the brief');
    // The worker composes it; the page refreshes itself.
    await expect(phone.locator('.wa-brief')).toContainText('Good morning, Mr. Sim', { timeout: 20_000 });
    await expect(phone.locator('.wa-brief')).toContainText('Nothing needs your decision today.');

    await phone.getByRole('textbox', { name: 'Message' }).fill('How many shipments arrive tomorrow?');
    await phone.getByRole('button', { name: 'Send' }).click();
    await expect(phone.locator('.wa-bubble.is-mine')).toContainText('How many shipments arrive tomorrow?');
    await expect(phone.getByRole('textbox', { name: 'Message' })).toHaveValue('');
  });
});
