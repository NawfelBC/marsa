import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, forTenant, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import { DEMO, signedIn, uniqueEmail } from './helpers';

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

/**
 * The paths whose page the router has fetched ahead (whole, not just the route tree). A fetch counts once
 * it ends: the router reads a prefetch, then cancels the stream, so the browser may report it aborted.
 */
function prefetchedPaths(page: Page): Set<string> {
  const paths = new Set<string>();
  const settled = (request: Request) => {
    if (!request.headers()['rsc'] || request.headers()['next-router-segment-prefetch']) return;
    paths.add(new URL(request.url()).pathname);
  };
  page.on('requestfinished', settled);
  page.on('requestfailed', settled);
  return paths;
}

/** Holds the router's fetches of `path` until `release()`, so the screen's loading state can be read. */
async function holdScreen(page: Page, path: string) {
  const held: Route[] = [];
  let released = false;
  const matcher = (url: URL) => url.pathname === path && url.searchParams.has('_rsc');
  const handler = (route: Route) => {
    if (released) return route.continue();
    held.push(route);
  };
  await page.route(matcher, handler);
  return async () => {
    released = true;
    // Answer the held fetches before removing the handler (removing it would let them through itself).
    await Promise.all(held.map((route) => route.continue()));
    await page.unroute(matcher, handler);
  };
}

/** A company of its own with two emails waiting for approval (a decision never touches the demo). */
async function companyWithTwoApprovals() {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { isDemo: true });
    const password = 'instant-tabs-password-123';
    const owner = await createTestUser(db, t.id, {
      role: 'owner',
      email: uniqueEmail('owner'),
      password,
      name: 'Olivia Owner',
    });
    await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values([{ tenantId: t.id, roleKey: 'operations_coordinator', enabled: true, mode: 'normal' }])
      .onConflictDoNothing();
    const titles = ['Ask Bluewave for the packing list', 'Ask Horizon for the commercial invoice'];
    for (const title of titles) {
      await approvalsRepo.createApproval(
        forTenant(db, systemContext(t.id, newTraceId(), 'operations_coordinator')),
        {
          crewRoleKey: 'operations_coordinator',
          kind: 'send_email',
          title,
          summary: 'Bluewave Textiles · KCS-90001',
          payload: {
            message: {
              channel: 'email',
              to: [{ email: 'sana@bluewave-logistics.in', name: 'Sana Iyer' }],
              subject: `About ${title}`,
              body: 'Hi Sana, could you send it today?',
            },
          },
          amountMinor: null,
          currency: 'AED',
          idempotencyKey: newTraceId(),
        },
        { rules: DEFAULT_RULES, now: new Date() },
      );
    }
    return { email: owner.email, password, titles };
  } finally {
    await db.close();
  }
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
      // Read out once, from the tab bar's live region (the outline itself is a silent picture).
      await expect(page.getByRole('status').filter({ hasText: `Loading ${tab.label}` })).toHaveCount(1);
      await expect(outline).toHaveAttribute('aria-hidden', 'true');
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
    const fetched = prefetchedPaths(page);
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

  test('after a decision, the tabs fetched before it never show the old queue', async ({ page }) => {
    const c = await companyWithTwoApprovals();
    await signedIn(page, c.email, '/app', c.password);
    const approvals = tabBar(page).getByRole('link', { name: 'Approvals' });
    await expect(approvals).toContainText('2 waiting');
    // Approvals is fetched ahead from Home and opened from the tab bar.
    const fetched = prefetchedPaths(page);
    await page.goto('/app');
    await expect.poll(() => fetched.has('/app/approvals'), { timeout: 15_000 }).toBe(true);
    await approvals.tap();
    await expect(page).toHaveURL(/\/app\/approvals$/);
    // Home's copy comes from the visit a moment ago (the router reuses a page seen within 30 s); it is
    // taken once this screen is idle.
    await page.evaluate(
      () => new Promise<void>((resolve) => requestIdleCallback(() => resolve(), { timeout: 2000 })),
    );

    await page
      .getByRole('link', { name: new RegExp(c.titles[0]!) })
      .first()
      .tap();
    await expect(page).toHaveURL(/\/app\/approvals\/[0-9a-f-]{36}$/);
    await page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Approve & send' }).tap();
    await page
      .getByRole('dialog', { name: 'Approve & send?' })
      .getByRole('button', { name: 'Approve & send' })
      .tap();
    await expect(page.getByRole('dialog', { name: 'Approve & send?' })).toBeHidden();

    // Back to the queue and to Home through the app's own links: both show one waiting, not two.
    await page.getByRole('link', { name: 'Back to approvals' }).tap();
    await expect(page).toHaveURL(/\/app\/approvals$/);
    await expect(page.getByRole('link', { name: new RegExp(c.titles[0]!) })).toHaveCount(0);
    await expect(approvals).toContainText('1 waiting');
    await tabBar(page).getByRole('link', { name: 'Home' }).tap();
    await expect(page).toHaveURL(/\/app$/);
    await expect(approvals).toContainText('1 waiting');
  });

  test('back while a tapped screen is on its way puts the outline away', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/shipments');
    await page.goto('/app');
    const release = await holdScreen(page, '/app/approvals');
    const approvals = tabBar(page).getByRole('link', { name: 'Approvals' });
    await approvals.tap();
    await expect(page.locator('.mob-skeleton')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/app\/shipments$/);
    await expect(page.locator('.mob-skeleton')).toHaveCount(0);
    await expect(tabBar(page).getByRole('link', { name: 'Shipments' })).toHaveClass(/\bon\b/);
    await release();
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
