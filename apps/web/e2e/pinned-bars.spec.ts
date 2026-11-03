import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// The landing header, the app's sidebar and the phone top bar stay pinned while the page scrolls, at 1440
// and 390, and the menus that open from them are not clipped.

const scrollDown = async (page: Page) => {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
};
const pinnedAtTop = async (bar: Locator) => {
  await expect(bar).toBeInViewport();
  // abs: a box a fraction of a pixel above the top rounds to -0.
  expect(Math.abs(Math.round((await bar.boundingBox())?.y ?? -1))).toBe(0);
};
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

test('the landing header stays pinned and its links land below it', async ({ page, isMobile }) => {
  await page.goto('/');
  const header = page.locator('header.site-head');
  await scrollDown(page);
  await pinnedAtTop(header);
  await noSideScroll(page);
  if (isMobile) {
    await header.locator('summary').click();
    const menu = page.getByRole('navigation', { name: 'Menu' });
    await expect(menu).toBeInViewport();
    expect((await menu.boundingBox())?.height ?? 0).toBeGreaterThan(100);
  } else {
    const link = header.getByRole('navigation', { name: 'Main' }).getByRole('link').nth(1);
    const target = ((await link.getAttribute('href')) ?? '').slice(1);
    await link.click();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe(`#${target}`);
    const headerBottom = await header.evaluate((el) => el.getBoundingClientRect().bottom);
    await expect
      .poll(() => page.locator(`#${target}`).evaluate((el) => el.getBoundingClientRect().top))
      .toBeGreaterThanOrEqual(headerBottom - 1);
  }
});

test('the sidebar and the phone top bar stay pinned, and the account menu opens in full', async ({
  page,
  isMobile,
}) => {
  // A long page at both widths: the canonical shipment (the list is ten rows, which fits a 1440 screen).
  await signedIn(page, DEMO.faisal, '/app/shipments/KCS-10318');
  await scrollDown(page);
  await noSideScroll(page);
  if (isMobile) {
    await pinnedAtTop(page.locator('header.mob-top'));
    return;
  }
  const sidebar = page.locator('aside.side');
  await pinnedAtTop(sidebar);
  await sidebar.getByRole('button', { name: /Account menu, Faisal Rahman/ }).click();
  const panel = page.getByRole('region', { name: 'Account' });
  await expect(panel).toBeInViewport({ ratio: 1 });
  // Nothing clips or covers the panel: its middle is the panel itself.
  const hit = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(hit).toBe(true);
});

// A wide list-and-detail page fits the window and only its panes scroll: hidden text at the end of a long
// list once stretched the page, so the header and sidebar scrolled away.
for (const path of ['/app/inbox', '/app/approvals']) {
  test(`${path} fits the window on a wide screen`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'the phone page scrolls as a whole');
    await page.setViewportSize({ width: 1500, height: 820 });
    await signedIn(page, DEMO.faisal, path);
    await expect(page.locator('.main-panel.fit')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
    ).toBeLessThanOrEqual(0);
  });
}
