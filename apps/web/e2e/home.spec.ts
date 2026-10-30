import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { forTenant, liveRepo, systemContext } from '@marsa/db';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { animationsSettled, DEMO, signedIn, uniqueEmail } from './helpers';

// Home (FEATURES-WOW §7, design/screens/Main and PhoneHome) on the seeded demo at 1440 and 390, in both
// themes and with reduced motion, then the quiet states and live changes on a company of its own (the
// demo's figures stay put).

const main = (page: Page) => page.locator('main:visible');
const desktop = (name: string) => name === 'desktop';
const door = (page: Page, name: 'Decide' | 'Watch' | 'Protected') =>
  main(page)
    .getByRole('list', { name: 'Today' })
    .getByRole('link', { name: new RegExp(`^${name}`) });

async function theme(page: Page, value: 'light' | 'dark', baseURL: string | undefined) {
  await page.context().addCookies([{ name: 'marsa-theme', value, url: baseURL! }]);
}

async function noSeriousAxe(page: Page) {
  await animationsSettled(page);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
  ).toEqual([]);
}

/** Coming up on the demo, in order (core `comingUp`; the phone shows the first three). */
const COMING = [
  ['KCS-10318 arrives Jebel Ali', 'Thu 29', '/app/shipments/KCS-10318'],
  ['MAEU8731518 free time ends', 'in 2 days', '/app/shipments/KCS-10232'],
  ['KCS-10342 sails to Mundra', 'Fri 30', '/app/shipments/KCS-10342'],
  ['Q-1194 Al Majid cargo ready', 'Thu 29', /^\/app\/quotes\//],
] as const;

/** The crew's last tasks on the demo, newest first (fixtures traces.ts), in the code's own words. */
const FINISHED = [
  ['09:42', 'Pricing Officer drafted Q-1194 · Al Majid Trading · Air DXB → FRA'],
  ['09:34', 'Documentation Officer checked KCS-10342 · 3 documents'],
  ['09:24', 'Operations Coordinator read draft B/L MEDU8810342 for approval from MSC · 1 attachment'],
  ['09:21', 'Accounts Payable Officer checked supplier invoice · INV-20931 · Gulf Line Haulage'],
] as const;

for (const scheme of ['light', 'dark'] as const) {
  test(`Home, ${scheme}: greeting, three doors, coming up and just finished`, async ({
    page,
    baseURL,
  }, info) => {
    const phone = !desktop(info.project.name);
    await theme(page, scheme, baseURL);
    await signedIn(page, DEMO.faisal, '/app');
    const m = main(page);
    await expect(m).toContainText('Tuesday, 27 October');
    await expect(m.getByRole('heading', { level: 1 })).toHaveText('Good morning, Faisal');
    await expect(m).toContainText('Three things matter today. Everything else is handled.');

    // The doors in a manager's order, each one whole link.
    const doors = m.getByRole('list', { name: 'Today' }).getByRole('link');
    await expect(doors).toHaveCount(3);
    await expect(doors.nth(0)).toHaveAccessibleName(/^Decide/);
    await expect(doors.nth(1)).toHaveAccessibleName(/^Watch/);
    await expect(doors.nth(2)).toHaveAccessibleName(/^Protected/);
    const decide = door(page, 'Decide');
    await expect(decide).toHaveAttribute('href', '/app/approvals');
    await expect(decide).toContainText('7waiting');
    await expect(decide).toContainText('decisions for you · oldest 1 h');
    const watch = door(page, 'Watch');
    await expect(watch).toHaveAttribute('href', '/app/shipments?attention=1');
    await expect(watch).toContainText('4of 142');
    await expect(watch).toContainText(`${phone ? 'need' : 'shipments need'} attention · 138 on track`);
    // The most urgent shipment's line: its ends, and where its position comes from.
    await expect(watch).toContainText('Ningbo');
    await expect(watch).toContainText('Jebel Ali');
    await expect(watch).toHaveAccessibleName(/Most urgent: KCS-10318 · Ningbo → Jebel Ali/);
    const money = door(page, 'Protected');
    await expect(money).toHaveAttribute('href', '/app/results');
    await expect(money).toContainText('AED3,120');
    await expect(money).toContainText(`${phone ? 'today' : 'protected today'} · AED 18,640 this month`);

    const coming = m.getByRole('region', { name: 'Coming up' });
    const rows = coming.getByRole('link');
    const shown = phone ? COMING.slice(0, 3) : COMING;
    await expect(rows).toHaveCount(shown.length + 1);
    await expect(coming.getByRole('link', { name: /^Shipments/ })).toHaveAttribute('href', '/app/shipments');
    for (const [i, [words, when, href]] of shown.entries()) {
      const row = coming.getByRole('listitem').nth(i).getByRole('link');
      await expect(row).toContainText(words);
      await expect(row).toContainText(when);
      await expect(row).toHaveAttribute('href', href);
    }

    const finished = m.getByRole('region', { name: 'Just finished' });
    await expect(finished).toContainText(/\d+ tasks today/);
    await expect(finished.getByRole('link', { name: phone ? 'Live' : 'Watch live →' })).toHaveAttribute(
      'href',
      '/app/live',
    );
    const tasks = finished.getByRole('listitem');
    await expect(tasks).toHaveCount(phone ? 3 : 4);
    for (const [i, [at, line]] of FINISHED.slice(0, phone ? 3 : 4).entries())
      await expect(tasks.nth(i)).toHaveText(`${at}${line}`);

    // What Home no longer has (§7): no decision bar, glance panel, stats, crew cards or hours.
    for (const gone of ['Today at a glance', 'Waiting for you', 'Your crew right now', 'Start reviewing'])
      await expect(m).not.toContainText(gone);
    await expect(m).not.toContainText(/hours? saved|time saved|median first reply/i);

    if (phone) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    } else {
      // The whole page fits one 1440 × 900 screen.
      await page.setViewportSize({ width: 1440, height: 900 });
      const extra = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
      expect(extra).toBeLessThanOrEqual(0);
    }
    await noSeriousAxe(page);
  });
}

test('Watch opens the Needs attention tab, which counts the same four', async ({ page }) => {
  await signedIn(page, DEMO.faisal, '/app');
  await door(page, 'Watch').click();
  await page.waitForURL('**/app/shipments?attention=1');
  const m = main(page);
  await expect(m.getByRole('link', { name: /Needs attention/ })).toContainText('4');
  for (const ref of ['KCS-10318', 'KCS-10342', 'KCS-10377', 'KCS-10291']) await expect(m).toContainText(ref);
});

test('reduced motion: the final values at once, nothing moves', async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await theme(page, 'dark', baseURL);
  await signedIn(page, DEMO.faisal, '/app');
  await expect(door(page, 'Protected')).toContainText('AED3,120');
  await expect(door(page, 'Decide')).toBeVisible();
  const running = await page.evaluate(
    () => document.getAnimations().filter((a) => a.playState === 'running').length,
  );
  expect(running).toBe(0);
  // Everything is fully shown: no block left transparent by an animation that never ran.
  const hidden = await page.evaluate(
    () =>
      [...document.querySelectorAll('main .hm-rise, main .hm-door, main .hm-spark .tip')].filter(
        (el) => el.checkVisibility() && Number(getComputedStyle(el).opacity) < 1,
      ).length,
  );
  expect(hidden).toBe(0);
});

test.describe('a company of its own', () => {
  const password = 'home-live-password-1';

  /** Its owner signed in on Home: nothing waiting, no shipments, nothing caught, the crew quiet. */
  async function quietCompany(page: Page) {
    const db = testDb();
    const t = await createTestTenant(db, { name: 'Glance Freight', package: 'full' });
    const email = uniqueEmail('owner');
    await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Mona Test' });
    await signedIn(page, email, '/app', password);
    const scope = forTenant(db, systemContext(t.id, randomUUID(), 'accounts_payable_officer'));
    return { db, scope };
  }

  test('the quiet states, and the owner sees Protected first', async ({ page }, info) => {
    const { db } = await quietCompany(page);
    try {
      const m = main(page);
      const doors = m.getByRole('list', { name: 'Today' }).getByRole('link');
      await expect(doors.nth(0)).toHaveAccessibleName(/^Protected/);
      await expect(doors.nth(1)).toHaveAccessibleName(/^Decide/);
      await expect(door(page, 'Protected')).toContainText('AED0');
      await expect(door(page, 'Protected')).toContainText('AED 0 this month');
      await expect(door(page, 'Decide')).toContainText('All caught up');
      await expect(door(page, 'Watch')).toContainText('0shipments');
      await expect(m.getByRole('region', { name: 'Coming up' })).toContainText(
        'No arrivals, sailings or free-time deadlines this week.',
      );
      const finished = m.getByRole('region', { name: 'Just finished' });
      await expect(finished).toContainText(
        desktop(info.project.name) ? 'Your crew is quiet right now' : 'Quiet right now',
      );
      await expect(finished).toContainText('Nothing finished yet today.');
    } finally {
      await db.close();
    }
  });

  test('a catch counts Protected up; a finished task slides in and wakes the crew line', async ({
    page,
  }, info) => {
    const { db, scope } = await quietCompany(page);
    try {
      const money = door(page, 'Protected');
      await expect(money).toContainText('AED0');
      // After the page's first read: the stream delivers these as live changes, paced. The same catch
      // twice (a retried job) counts once.
      const caught = {
        roleKey: 'accounts_payable_officer' as const,
        kind: 'unbilled' as const,
        amountMinor: 41_000,
        currency: 'AED',
        caption: 'Accounts Payable Officer found an unbilled storage charge on KCS-90001',
        href: '/app/shipments/KCS-90001',
        source: `approval:${randomUUID()}`,
      };
      await liveRepo.emitCatch(scope, caught);
      await liveRepo.emitCatch(scope, caught);
      const taskId = await liveRepo.startTask(scope, {
        roleKey: 'accounts_payable_officer',
        kind: 'invoice.check',
        title: 'Supplier invoice · INV-77 · Test Haulage',
        planned: 6,
      });
      await liveRepo.finishTask(scope, taskId, { status: 'done', summary: 'Ready to post', href: null });
      await expect(money).toContainText('AED410');
      await expect(money).toContainText('AED 410 this month');
      // Longer than the money channel's 3 s pace: a second count would have shown by now.
      await page.waitForTimeout(3_500);
      await expect(money).toContainText('AED410');
      const finished = main(page).getByRole('region', { name: 'Just finished' });
      await expect(finished.getByRole('listitem').first()).toContainText(
        'Accounts Payable Officer checked supplier invoice · INV-77 · Test Haulage',
      );
      await expect(finished).not.toContainText(desktop(info.project.name) ? 'quiet right now' : 'Quiet');
    } finally {
      await db.close();
    }
  });

  test('with reduced motion the figure goes straight to its new value', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { db, scope } = await quietCompany(page);
    try {
      const shown = door(page, 'Protected').locator('.count-up-now');
      await expect(shown).toHaveText('0');
      // Every value the visible figure takes, from here on.
      await shown.evaluate((el) => {
        const seen: string[] = [];
        (window as unknown as { seen: string[] }).seen = seen;
        new MutationObserver(() => seen.push(el.textContent ?? '')).observe(el, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      });
      await liveRepo.emitCatch(scope, {
        roleKey: 'accounts_payable_officer',
        kind: 'unbilled',
        amountMinor: 41_000,
        currency: 'AED',
        caption: 'Accounts Payable Officer found an unbilled storage charge on KCS-90001',
        href: '/app/shipments/KCS-90001',
      });
      await expect(shown).toHaveText('410');
      const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
      expect(new Set(seen)).toEqual(new Set(['410']));
    } finally {
      await db.close();
    }
  });
});
