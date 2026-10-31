import { expect, test, type Page } from '@playwright/test';

// The landing hero globe (design/FEATURES-WOW.md §11), at 1440 and 390 (the two projects), both themes:
// decorative (aria-hidden, no pointer events), drawn on one canvas after the page has loaded, still under
// prefers-reduced-motion, paused off screen or in a hidden tab, and never widening the page.

const globe = (page: Page) => page.locator('.site-globe');
const canvas = (page: Page) => globe(page).locator('canvas');
const frame = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLCanvasElement>('.site-globe canvas')!.toDataURL());
const heroHeading = (page: Page) =>
  page.getByRole('heading', {
    level: 1,
    name: 'Send quotes in minutes. Catch costly mistakes before they happen.',
  });
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: 'marsa-theme', value: theme, url: baseURL! }]);
    });

    test('the globe sits behind the hero, decorative, without widening the page', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(heroHeading(page)).toBeVisible();
      // One canvas, hidden from assistive technology, never in the way of a click.
      await expect(globe(page)).toHaveAttribute('aria-hidden', 'true');
      await expect(canvas(page)).toHaveCount(1);
      expect(await globe(page).evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
      // The box is sized by CSS before anything draws (no layout shift).
      const box = await globe(page).boundingBox();
      expect(box?.width).toBeGreaterThan(400);
      // It starts in the first screen, behind the headline, at both widths (not below the stacked copy).
      const heading = await heroHeading(page).boundingBox();
      expect(box!.y).toBeLessThan(heading!.y + heading!.height);
      await expect(globe(page)).toHaveAttribute('data-state', 'running');
      // Ships and planes move (the globe itself does not turn): two frames half a second apart differ.
      const first = await frame(page);
      await expect.poll(() => frame(page), { timeout: 3000 }).not.toBe(first);
      // The cards over it are frosted glass.
      const card = page.locator('.site-approvals');
      expect(await card.evaluate((el) => getComputedStyle(el).backdropFilter)).toContain('blur');
      await noSideScroll(page);
    });

    test('reduced motion draws one still frame and never loops', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/');
      await expect(globe(page)).toHaveAttribute('data-state', 'still');
      const first = await frame(page);
      await page.waitForTimeout(800);
      expect(await frame(page)).toBe(first);
      await expect(heroHeading(page)).toBeVisible();
      await noSideScroll(page);
    });
  });
}

test('the loop pauses off screen and in a hidden tab, and resumes', async ({ page }) => {
  await page.goto('/');
  await expect(globe(page)).toHaveAttribute('data-state', 'running');

  await page.locator('#visit').scrollIntoViewIfNeeded();
  await expect(globe(page)).toHaveAttribute('data-state', 'paused');
  const offScreen = await frame(page);
  await page.waitForTimeout(600);
  expect(await frame(page)).toBe(offScreen);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(globe(page)).toHaveAttribute('data-state', 'running');

  // A hidden tab stops the loop (Playwright pages are always visible: fake the change).
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(globe(page)).toHaveAttribute('data-state', 'paused');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(globe(page)).toHaveAttribute('data-state', 'running');
});

test('switching the theme keeps the globe drawing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(globe(page)).toHaveAttribute('data-state', 'still');
  const dark = await frame(page);
  await page.locator('header').getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // Redrawn with the light tokens.
  await expect.poll(() => frame(page)).not.toBe(dark);
});
