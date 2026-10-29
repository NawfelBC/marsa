import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { testDb } from '@marsa/db/testing';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { animationsSettled, DEMO, signedIn } from './helpers';

// The wow screens on the seeded demo (FEATURES-WOW §1–8, 09 §1.5 "Wow screens"): Home, Live, Replay,
// Results, Map and the tracking views, at 1440 and 390, in both themes, and with reduced motion
// (final values shown, nothing sweeps). Every number below comes from the seed through the real code.

const main = (page: Page) => page.locator('main:visible');
const desktop = (name: string) => name === 'desktop';

async function noSeriousAxe(page: Page) {
  await animationsSettled(page);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
  ).toEqual([]);
}

async function fitsThePhone(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

const q1194Approval = async () => {
  const db = testDb();
  try {
    const [row] = await rawDb(db)
      .select({ id: schema.approvals.id })
      .from(schema.approvals)
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.approvals.tenantId))
      .where(
        and(
          eq(schema.tenants.slug, 'kanzara-cargo'),
          eq(schema.approvals.title, 'Quote ready: Air DXB → FRA'),
          eq(schema.approvals.status, 'pending'),
        ),
      )
      .limit(1);
    return row!.id;
  } finally {
    await db.close();
  }
};

test.describe('Home: the control room', () => {
  test('decisions, shipments on track, money protected, coming up', async ({ page }, info) => {
    await signedIn(page, DEMO.faisal, '/app');
    const m = main(page);
    if (desktop(info.project.name)) {
      await expect(m.getByText('decisions waiting for you')).toBeVisible();
      await expect(m.getByText('4 need attention · 38 arriving this week')).toBeVisible();
      await expect(m.getByText('of 142').first()).toBeVisible();
      // Only linked catches count: INV-20931 (2,150) and INV-3307 (970).
      await expect(m.getByText('Money protected')).toBeVisible();
      await expect(m.getByRole('region', { name: 'Money protected' }).first()).toBeVisible();
      await expect(m).toContainText('3,120');
      // Two free days left is "coming up", named by its container (B180).
      const coming = m.locator('.hm-qrow', { hasText: 'free time ends' });
      await expect(coming).toContainText('MAEU8731518');
      await expect(coming).toContainText('in 2 days');
      await m.getByRole('link', { name: 'Watch live' }).first().click();
      await page.waitForURL('**/app/live');
    } else {
      await expect(m.getByRole('link', { name: 'Review 7 decisions' })).toBeVisible();
      await expect(m).toContainText('138');
      await fitsThePhone(page);
    }
  });

  test('dark theme with reduced motion: the final numbers at once', async ({ page }, info) => {
    test.skip(!desktop(info.project.name), 'desktop layout');
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await signedIn(page, DEMO.faisal, '/app');
    const m = main(page);
    await expect(m.getByText('4 need attention · 38 arriving this week')).toBeVisible();
    await expect(m).toContainText('3,120');
    await noSeriousAxe(page);
  });
});

test.describe('Live', () => {
  test('each lane shows the steps its task really recorded', async ({ page }, info) => {
    await signedIn(page, DEMO.faisal, '/app/live');
    const m = main(page);
    if (desktop(info.project.name))
      await expect(m.getByRole('heading', { level: 1, name: 'Your crew, live' })).toBeVisible();
    const pricing = m.getByRole('article', { name: /^Pricing Officer: Waiting for you/ });
    await expect(pricing).toContainText('Q-1194 · Al Majid Trading · Air DXB → FRA');
    if (desktop(info.project.name)) {
      await expect(pricing).toContainText('Chargeable weight 480 kg (3 × 120×80×100 cm ÷ 6,000)');
      await expect(pricing).toContainText('Air rate sheet Oct v3 · DXB → FRA · 2 options');
      await expect(m.getByRole('article', { name: /^Documentation Officer/ })).toContainText(
        'Gross weight: Digits swapped on B/L',
      );
      await expect(m).toContainText('571');
      await noSeriousAxe(page);
    } else {
      await fitsThePhone(page);
    }
  });

  test('reduced motion and dark: counters at their final value, lanes still', async ({ page }, info) => {
    test.skip(!desktop(info.project.name), 'desktop layout');
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await signedIn(page, DEMO.faisal, '/app/live');
    await expect(main(page)).toContainText('571');
    await expect(main(page).locator('.lv-spin')).toHaveCount(0);
  });
});

test.describe('Replay', () => {
  test('Q-1194 played back on its recorded clock', async ({ page }, info) => {
    const id = await q1194Approval();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signedIn(page, DEMO.faisal, `/app/approvals/${id}`);
    const m = main(page);
    if (desktop(info.project.name)) {
      await m.getByRole('link', { name: /^Replay · / }).click();
      await page.waitForURL(`**/app/approvals/${id}/replay`);
    } else await page.goto(`/app/approvals/${id}/replay`);
    await expect(m.getByRole('heading', { level: 1, name: 'How the crew built quote Q-1194' })).toBeVisible();
    await expect(m.getByText('09:41:20 → 09:42:01')).toBeVisible();
    // Reduced motion shows the finished frame.
    await expect(m.getByRole('status')).toContainText('Draft ready · 41 s');
    await expect(m.getByText('Found: 3 pallets · 120×80×100 cm · 420 kg · ready Thursday')).toBeVisible();
    if (desktop(info.project.name)) {
      // The keys walk the steps; the scrubber follows.
      await page.keyboard.press('ArrowLeft');
      await expect(m.getByRole('slider', { name: 'Position in the replay' })).toHaveValue('38');
      await noSeriousAxe(page);
    } else await fitsThePhone(page);
  });
});

test.describe('Results', () => {
  test('what the crew gave back, with no time-saved figure anywhere', async ({ page }, info) => {
    await signedIn(page, DEMO.khalid, '/app/results');
    const m = main(page);
    if (desktop(info.project.name))
      await expect(m.getByRole('heading', { level: 1, name: 'What your crew gave back' })).toBeVisible();
    await expect(m.getByRole('region', { name: 'Headline results' })).toBeVisible();
    await expect(m.getByRole('region', { name: 'Biggest catches' })).toContainText('INV-20931');
    await expect(m).not.toContainText(/hours? saved|staff hours|time saved/i);
    await expect(m.getByRole('link', { name: 'Download PDF' })).toBeVisible();
    if (desktop(info.project.name)) {
      await expect(m.getByRole('region', { name: 'Speed wins jobs' })).toBeVisible();
      await noSeriousAxe(page);
    } else await fitsThePhone(page);
  });
});

test.describe('Map', () => {
  test('every active shipment placed, a selection opens its card', async ({ page }, info) => {
    await signedIn(page, DEMO.faisal, '/app/map?view=all');
    const m = main(page);
    await expect(m.getByRole('img', { name: /^Map of \d+ shipments$/ })).toBeVisible();
    if (desktop(info.project.name)) {
      await expect(m.locator('.mp-sum')).toContainText('142 active');
      await expect(m.locator('.mp-sum')).toContainText('4 need attention');
      await m.getByRole('region', { name: 'Shipments on the map' }).getByRole('button').first().click();
      await expect(
        m.getByRole('region', { name: 'Selected shipment' }).getByRole('link', { name: 'Open shipment' }),
      ).toBeVisible();
      await expect(
        m.getByText('Positions from the latest milestone, else estimated from the schedule'),
      ).toBeVisible();
    } else {
      await expect(m.getByRole('region', { name: 'Selected shipment' })).toBeVisible();
      await fitsThePhone(page);
    }
  });
});

test.describe('Tracking and free time', () => {
  test('KCS-10232: two free days left from the arrival notice; milestones from the carrier email', async ({
    page,
  }, info) => {
    await signedIn(page, DEMO.faisal, '/app/shipments/KCS-10232');
    const m = main(page);
    const free = m.getByRole('region', { name: 'Free time' }).first();
    await expect(free).toContainText('Last free day Thu 29 Oct');
    await expect(free).toContainText('2 days free');
    await expect(free).toContainText('6 free days from the arrival notice · AED 350 a day after');
    await expect(m.getByRole('region', { name: 'Milestones' }).first()).toContainText('Discharged Jebel Ali');
    if (!desktop(info.project.name)) await fitsThePhone(page);
  });

  test('KCS-10340: free time unknown, never assumed', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/shipments/KCS-10340');
    await expect(main(page).getByRole('region', { name: 'Free time' }).first()).toContainText(
      'Free time unknown · ask the carrier',
    );
  });

  test('the free-time filter lists both, with their chips', async ({ page }, info) => {
    test.skip(!desktop(info.project.name), 'the table is the desktop layout');
    await signedIn(page, DEMO.faisal, '/app/shipments?freetime=1');
    const table = main(page).getByRole('table');
    await expect(table.getByRole('row', { name: /KCS-10232/ })).toContainText('2 days free');
    await expect(table.getByRole('row', { name: /KCS-10340/ })).toContainText('Free time unknown');
  });

  test('Settings › Tracking shows the rules the crew uses', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/settings/tracking');
    const m = main(page);
    await expect(m.getByLabel('Warn the customer when the ETA moves by more than')).toBeVisible();
    await expect(m.getByLabel('Default free days (demurrage)')).toBeVisible();
  });
});
