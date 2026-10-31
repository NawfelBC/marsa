import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// The phone's tab bar answers a tap like a native app (B213): the tab lights at once and, while the screen
// is on its way, its title and outline replace the old one; the other tabs are fetched ahead, so a tap
// usually opens with the content. The desktop sidebar fetches nothing ahead.

const TABS = [
  { label: 'Approvals', path: '/app/approvals', from: '/app' },
  { label: 'Shipments', path: '/app/shipments', from: '/app' },
  { label: 'Invoices', path: '/app/invoices', from: '/app' },
  { label: 'More', path: '/app/more', from: '/app' },
  { label: 'Home', path: '/app', from: '/app/approvals' },
] as const;

/** A request of the client router (page data, prefetched or not) for `path`. */
function isRouterFetch(request: Request, path: string): boolean {
  const url = new URL(request.url());
  return url.pathname === path && request.headers()['rsc'] === '1';
}

/** Holds the router's fetches of `path` until `release()`, so the screen's loading state can be read. */
async function holdScreen(page: Page, path: string) {
  const held: Route[] = [];
  let released = false;
  const handler = (route: Route) => {
    if (released) return route.continue();
    held.push(route);
  };
  await page.route((url) => url.pathname === path && url.searchParams.has('_rsc'), handler);
  return async () => {
    released = true;
    await page.unroute((url) => url.pathname === path && url.searchParams.has('_rsc'), handler);
    await Promise.all(held.map((route) => route.continue()));
  };
}

function tabBar(page: Page) {
  return page.locator('.only-mobile nav.tabbar').filter({ visible: true });
}

test.describe('instant tabs on the phone', () => {
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'the phone tab bar');
  });

  for (const tab of TABS) {
    test(`${tab.label}: the tab lights and its screen's outline shows before the data arrives`, async ({
      page,
    }) => {
      await signedIn(page, DEMO.faisal, tab.from);
      const release = await holdScreen(page, tab.path);
      await page.goto(tab.from);

      const link = tabBar(page).getByRole('link', { name: tab.label });
      await link.tap();
      const outline = page.locator('.mob-skeleton');
      await expect(outline).toBeVisible();
      await expect(link).toHaveClass(/\bon\b/);
      // The page shown is still the old one until the new one renders.
      await expect(link).not.toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveURL(new RegExp(`${tab.from.replace(/\//g, '\\/')}$`));
      await expect(outline.getByRole('status')).toHaveText(`Loading ${tab.label}`);
      const title = (await outline.locator('.mob-h').textContent())?.trim();
      expect(title).toBeTruthy();

      await release();
      await expect(page).toHaveURL(new RegExp(`${tab.path.replace(/\//g, '\\/')}$`));
      await expect(outline).toHaveCount(0);
      await expect(link).toHaveAttribute('aria-current', 'page');
      // The outline promised the title the screen then shows (screen.tsx tabScreens).
      await expect(page.locator('.only-mobile header.mob-top .mob-h').filter({ visible: true })).toHaveText(
        title!,
      );
    });
  }

  test('the other tabs are fetched ahead, so a tap opens with the content', async ({ page }) => {
    await signedIn(page, DEMO.faisal);
    // Settled: the router reads a prefetch, then cancels the stream (the browser reports it aborted).
    const fetched = new Set<string>();
    const settled = (request: Request) => {
      if (request.headers()['next-router-segment-prefetch']) return;
      for (const t of TABS) if (isRouterFetch(request, t.path)) fetched.add(t.path);
    };
    page.on('requestfinished', settled);
    page.on('requestfailed', settled);
    await page.goto('/app');
    await expect
      .poll(() => [...fetched].sort(), { timeout: 15_000 })
      .toEqual(['/app/approvals', '/app/invoices', '/app/more', '/app/shipments']);

    // From here on, opening Approvals asks the server nothing and never draws the outline.
    const afterTap: string[] = [];
    page.on('request', (request) => {
      if (isRouterFetch(request, '/app/approvals')) afterTap.push(request.url());
    });
    await page.evaluate(() => {
      const w = window as unknown as { outlineSeen: boolean };
      w.outlineSeen = false;
      new MutationObserver(() => {
        if (document.querySelector('.mob-skeleton')) w.outlineSeen = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    await tabBar(page).getByRole('link', { name: 'Approvals' }).tap();
    await expect(page).toHaveURL(/\/app\/approvals$/);
    await expect(tabBar(page).getByRole('link', { name: 'Approvals' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await page.evaluate(() => (window as unknown as { outlineSeen: boolean }).outlineSeen)).toBe(
      false,
    );
    expect(afterTap).toEqual([]);
  });

  test('a second tap before the first screen arrives retitles the outline without it blinking', async ({
    page,
  }) => {
    await signedIn(page, DEMO.faisal);
    const releaseApprovals = await holdScreen(page, '/app/approvals');
    const releaseShipments = await holdScreen(page, '/app/shipments');
    await page.goto('/app');
    await tabBar(page).getByRole('link', { name: 'Approvals' }).tap();
    const outline = page.locator('.mob-skeleton');
    await expect(outline.locator('.mob-h')).toHaveText('Approvals');
    await page.evaluate(() => {
      const w = window as unknown as { outlineGone: boolean };
      w.outlineGone = false;
      new MutationObserver(() => {
        if (!document.querySelector('.mob-skeleton')) w.outlineGone = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    await tabBar(page).getByRole('link', { name: 'Shipments' }).tap();
    await expect(outline.locator('.mob-h')).toHaveText('Shipments');
    await expect(tabBar(page).getByRole('link', { name: 'Shipments' })).toHaveClass(/\bon\b/);
    expect(await page.evaluate(() => (window as unknown as { outlineGone: boolean }).outlineGone)).toBe(
      false,
    );
    await releaseShipments();
    await releaseApprovals();
    await expect(page).toHaveURL(/\/app\/shipments$/);
    await expect(outline).toHaveCount(0);
  });

  test('a tap on the screen already shown keeps it, with no outline', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/approvals?dept=sales');
    const release = await holdScreen(page, '/app/approvals');
    await page.goto('/app/approvals?dept=sales');
    await tabBar(page).getByRole('link', { name: 'Approvals' }).tap();
    // Longer than the outline's delay (OUTLINE_DELAY_MS, 90 ms).
    await page.waitForTimeout(400);
    await expect(page.locator('.mob-skeleton')).toHaveCount(0);
    await release();
    await expect(page).toHaveURL(/\/app\/approvals$/);
  });
});

test('the desktop fetches no tab ahead', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the desktop sidebar');
  await signedIn(page, DEMO.faisal);
  const fetched: string[] = [];
  page.on('request', (request) => {
    for (const t of TABS) if (t.path !== '/app' && isRouterFetch(request, t.path)) fetched.push(t.path);
  });
  await page.goto('/app');
  // The phone fetches once the page is idle (at most 1.5 s); wait past that.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestIdleCallback(() => setTimeout(resolve, 500), { timeout: 2000 })),
  );
  expect(fetched).toEqual([]);
});
