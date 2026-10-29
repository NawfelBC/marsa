import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { forTenant, liveRepo, systemContext } from '@marsa/db';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { animationsSettled, DEMO, signedIn, uniqueEmail } from './helpers';

// Home (FEATURES-WOW §7, design/screens/Main and PhoneHome) on the seeded demo at 1440 and 390, in both
// themes and with reduced motion, then a live catch on a company of its own (the demo's figures stay put).

const main = (page: Page) => page.locator('main:visible');
const desktop = (name: string) => name === 'desktop';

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

/** The four cards, in the Needs attention tab's order, with the words either side of their route line. */
const CARDS = [
  [
    'KCS-10318',
    'Sea FCL',
    'Ningbo',
    'Sailed 12 Oct',
    'Arrives Thu 29',
    'Commercial invoice missing',
    'Shipment Controller',
  ],
  [
    'KCS-10342',
    'Sea FCL',
    'Mundra',
    'Loading',
    'Sails Fri 30',
    'Weight mismatch on B/L',
    'Documentation Officer',
  ],
  [
    'KCS-10377',
    'Air',
    'Frankfurt',
    'Ready Thu 29',
    'Not booked yet',
    'Quote Q-1194 waiting for your approval',
    'Pricing Officer',
  ],
  [
    'KCS-10291',
    'Road',
    'Riyadh',
    'Left Sun 25',
    'At Batha border',
    'Customs papers requested',
    'Shipment Controller',
  ],
] as const;

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`Home, ${scheme}`, () => {
    test('today at a glance: on track, need you, money protected and the four cards', async ({
      page,
      baseURL,
    }, info) => {
      await theme(page, scheme, baseURL);
      await signedIn(page, DEMO.faisal, '/app');
      const m = main(page);
      const glance = m.getByRole('region', { name: 'Today at a glance' });
      await expect(glance).toBeVisible();
      // The cards sit in the panel on a desktop and in their own swipe row on a phone.
      const cards = (
        desktop(info.project.name) ? glance : m.getByRole('region', { name: 'Need you today' })
      ).getByRole('listitem');
      await expect(cards).toHaveCount(4);
      for (const [i, [ref, mode, to, from, until, issue, who]] of CARDS.entries()) {
        const card = cards.nth(i);
        await expect(card.getByRole('link')).toHaveAttribute('href', `/app/shipments/${ref}`);
        for (const words of [ref, mode, to, from, until, issue, who, 'Open →'])
          await expect(card).toContainText(words);
      }
      // The badge says where its position comes from; nothing reads as live tracking.
      await expect(cards.first().locator('.hm-rt')).toHaveAttribute('title', /estimated position$/);
      await expect(cards.nth(2).locator('.hm-rt')).toHaveClass(/dashed/);
      // The money caption: the latest linked catch.
      const caption = glance.getByRole('link', { name: /Accounts Payable Officer flagged INV-20931/ });
      await expect(caption).toContainText('+AED 2,150');
      await expect(caption).toContainText('Gulf Line Haulage');
      await expect(caption).toHaveAttribute('href', /^\/app\/invoices\//);
      if (desktop(info.project.name)) {
        await expect(glance).toContainText('Shipments on track');
        await expect(glance).toContainText('138of 142');
        await expect(glance).toContainText('38 arriving this week');
        const need = glance.getByRole('link', { name: /Need you today/ });
        await expect(need).toHaveAttribute('href', '/app/shipments?attention=1');
        await expect(need).toContainText('4shipments');
        await expect(need).toContainText('1 urgent · 2 to check · 1 waiting on you');
        const money = glance.getByRole('link', { name: /Money protected today/ });
        await expect(money).toContainText('AED3,120');
        await expect(money).toContainText('AED 18,640 this month');
        const chips = glance.getByRole('group', { name: 'Money protected today by kind' });
        await expect(chips).toContainText('Overcharges caughtAED 3,120');
        await expect(chips).toContainText('Not billed to customersAED 0');
        await expect(chips).toContainText('Free-time fees avoidedAED 0');
        await expect(glance.getByRole('link', { name: 'All 4 →' })).toHaveAttribute(
          'href',
          '/app/shipments?attention=1',
        );
        // The stats row under the panel; no hours or time saved anywhere (B175).
        await expect(m).toContainText('21quote requests answered today');
        await expect(m).toContainText('12 minmedian first reply to quotes');
        await expect(m).toContainText('86%drafts approved without edits');
        await expect(m).toContainText('227documents checked');
      } else {
        await expect(m.getByRole('link', { name: 'Review 7 decisions' })).toHaveAttribute(
          'href',
          '/app/approvals',
        );
        await expect(glance).toContainText('138of 142 on track');
        await expect(glance.getByRole('link', { name: /need you/ })).toContainText('4need you');
        await expect(glance.getByRole('link', { name: /protected today/ })).toContainText('AED3,120');
        // The cards swipe sideways inside their row; the page itself never scrolls sideways.
        const row = m.getByRole('region', { name: 'Need you today' });
        await expect(row.getByRole('listitem')).toHaveCount(4);
        await expect(row.getByRole('link', { name: 'All 4' })).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      }
      await expect(m).not.toContainText(/hours? saved|time saved/i);
      await noSeriousAxe(page);
    });
  });
}

test('the "need you" number opens the Needs attention tab, which lists the same four', async ({
  page,
}, info) => {
  test.skip(!desktop(info.project.name), 'the desktop link');
  await signedIn(page, DEMO.faisal, '/app');
  await main(page)
    .getByRole('link', { name: /Need you today/ })
    .click();
  await page.waitForURL('**/app/shipments?attention=1');
  const m = main(page);
  await expect(m.getByRole('link', { name: /Needs attention/ })).toContainText('4');
  for (const [ref] of CARDS) await expect(m).toContainText(ref);
});

test('reduced motion: the final values at once, nothing pulses', async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await theme(page, 'dark', baseURL);
  await signedIn(page, DEMO.faisal, '/app');
  const glance = main(page).getByRole('region', { name: 'Today at a glance' });
  await expect(glance).toContainText('3,120');
  const running = await page.evaluate(
    () => document.getAnimations().filter((a) => a.playState === 'running').length,
  );
  expect(running).toBe(0);
});

test.describe('live', () => {
  const password = 'home-live-password-1';
  const catchOf410 = {
    roleKey: 'accounts_payable_officer' as const,
    kind: 'unbilled' as const,
    amountMinor: 41_000,
    currency: 'AED',
    caption: 'Accounts Payable Officer found an unbilled storage charge on KCS-90001',
    href: '/app/shipments/KCS-90001',
  };

  /** A company of its own, its owner signed in on Home: a quiet day, nothing caught yet. */
  async function quietCompany(page: Page) {
    const db = testDb();
    const t = await createTestTenant(db, { name: 'Glance Freight', package: 'full' });
    const email = uniqueEmail('owner');
    await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Mona Test' });
    await signedIn(page, email, '/app', password);
    const scope = forTenant(db, systemContext(t.id, randomUUID(), 'accounts_payable_officer'));
    return { db, scope };
  }

  test('a catch counts the figure up and shows one caption; the owner sees money first', async ({
    page,
  }, info) => {
    const { db, scope } = await quietCompany(page);
    try {
      const glance = main(page).getByRole('region', { name: 'Today at a glance' });
      // A quiet day: AED 0, said quietly; the owner's first number is money protected.
      const numbers = glance.locator(desktop(info.project.name) ? '.hm-gnums > *' : '.hm-g3 > *');
      await expect(numbers.first()).toContainText(
        desktop(info.project.name) ? 'Money protected today' : 'protected today',
      );
      await expect(numbers.first()).toContainText('AED0');
      // After the page's first read: the stream delivers it (from the page's last event id) as a live change.
      await liveRepo.emitCatch(scope, catchOf410);
      await expect(numbers.first()).toContainText('AED410');
      const caption = glance.getByRole('link', { name: /found an unbilled storage charge/ });
      await expect(caption).toHaveCount(1);
      await expect(caption).toContainText('+AED 410');
      await expect(caption).toHaveAttribute('href', '/app/shipments/KCS-90001');
      if (desktop(info.project.name))
        await expect(glance.getByRole('group', { name: 'Money protected today by kind' })).toContainText(
          'Not billed to customersAED 410',
        );
    } finally {
      await db.close();
    }
  });

  test('with reduced motion the figure goes straight to its new value', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { db, scope } = await quietCompany(page);
    try {
      const shown = page.locator('main:visible .hm-gn.money .count-up-now');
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
      await liveRepo.emitCatch(scope, catchOf410);
      await expect(shown).toHaveText('410');
      const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
      expect(new Set(seen)).toEqual(new Set(['410']));
    } finally {
      await db.close();
    }
  });
});
