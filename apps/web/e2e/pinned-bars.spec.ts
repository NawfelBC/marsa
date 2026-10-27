import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// The top bars stay pinned while the page scrolls, at 1440 and 390, and the menus that open from them
// are not clipped by the bar's full-width background.

const scrollDown = async (page: Page) => {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
};
const pinnedAtTop = async (bar: Locator) => {
  await expect(bar).toBeInViewport();
  expect(Math.round((await bar.boundingBox())?.y ?? -1)).toBe(0);
};
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

test('the landing header stays pinned and its links land below it', async ({ page, isMobile }) => {
  await page.goto('/');
  const header = page.locator('header.l-header');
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

test('the app bar stays pinned and its menus open below it', async ({ page, isMobile }) => {
  await signedIn(page, DEMO.faisal, '/app/shipments');
  await scrollDown(page);
  await noSideScroll(page);
  if (isMobile) {
    await pinnedAtTop(page.locator('header.mm-top'));
    return;
  }
  const bar = page.locator('header.m-top');
  await pinnedAtTop(bar);
  await bar.getByRole('button', { name: /Notifications/ }).click();
  const panel = page.locator('.m-menu-panel').first();
  await expect(panel).toBeInViewport();
  // Below the bar the panel is what the user sees (a clip on the bar would hide it there).
  const barHeight = (await bar.boundingBox())?.height ?? 0;
  const box = await panel.boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(barHeight + 40);
  const hit = await panel.evaluate((el, y) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, y));
  }, barHeight + 20);
  expect(hit).toBe(true);
});
