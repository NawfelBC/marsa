import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DEMO_LOGIN_KEY } from './env';

// B94: the legal pages, robots.txt / sitemap / favicon, and the private demo sign-in, at 1440 and 390.
// The E2E server has one host (no MARKETING_URL), which is never indexed; the per-host rules are unit
// tests (lib/host-routing.test.ts, lib/site-pages.test.ts).

const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
const demoButton = (page: Page) => page.getByRole('button', { name: 'Sign in as Faisal (demo)' });

test.describe('Privacy and terms (B94)', () => {
  for (const [label, path, title, text] of [
    ['Privacy', '/privacy', 'Privacy Policy', 'service providers'],
    ['Terms', '/terms', 'Terms of Use', 'separate written agreement'],
  ] as const) {
    test(`the footer opens ${path}, readable at this width`, async ({ page }) => {
      await page.goto('/');
      await page.getByRole('navigation', { name: 'Legal' }).getByRole('link', { name: label }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.getByText(/^Last updated /)).toBeVisible();
      await expect(page.locator('article')).toContainText(text);
      await expect(page.locator('article')).toContainText('contact@usemarsa.com');
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`${path}$`));
      await noSideScroll(page);
      await axe(page);
    });
  }
});

test.describe('Crawlers (B94)', () => {
  test('robots.txt, the sitemap and the favicon answer with their own types', async ({ request }) => {
    const robots = await request.get('/robots.txt');
    expect(robots.headers()['content-type']).toContain('text/plain');
    // One host for both sites: never indexed.
    expect(await robots.text()).toContain('Disallow: /');
    expect(robots.headers()['x-robots-tag']).toBe('noindex, nofollow');
    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.headers()['content-type']).toContain('application/xml');
    const favicon = await request.get('/favicon.ico');
    expect(favicon.status()).toBe(200);
    expect(favicon.headers()['content-type']).toBe('image/x-icon');
  });

  test('the landing page names the site and the organisation for search results', async ({ page }) => {
    await page.goto('/');
    const json = await page.locator('script[type="application/ld+json"]').textContent();
    type Graph = { '@graph': Array<{ '@type': string; name: string }> };
    const graph = (JSON.parse(json ?? '{}') as Graph)['@graph'];
    expect(graph.map((t) => [t['@type'], t.name])).toEqual([
      ['WebSite', 'Marsa'],
      ['Organization', 'Marsa'],
    ]);
  });

  test('app pages carry noindex', async ({ page }) => {
    const response = await page.goto('/login');
    expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  });
});

test.describe('Private demo sign-in (B94)', () => {
  test('no button without the key or with a wrong one', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(demoButton(page)).toHaveCount(0);
    await page.goto('/login?demo=not-the-right-key-at-all');
    await expect(demoButton(page)).toHaveCount(0);
    await page.goto(`/login?demo=${E2E_DEMO_LOGIN_KEY}x`);
    await expect(demoButton(page)).toHaveCount(0);
  });

  test('the action refuses a forged key, and the right key signs in as Faisal', async ({ page }, info) => {
    // One project: each try counts against the per-IP limit (10 an hour).
    test.skip(info.project.name !== 'desktop', 'the action is the same at every width');
    await page.goto(`/login?demo=${E2E_DEMO_LOGIN_KEY}`);
    await expect(demoButton(page)).toBeVisible();
    // The page had the key; the request does not: the server checks it again.
    await page.locator('input[type="hidden"][name="key"]').evaluate((input: HTMLInputElement) => {
      input.value = 'forged';
    });
    await demoButton(page).click();
    await expect(page).toHaveURL(/\/login\?error=demo_refused$/);
    await expect(page.getByText('This demo link is not valid.')).toBeVisible();
    await expect(demoButton(page)).toHaveCount(0);

    await page.goto(`/login?demo=${E2E_DEMO_LOGIN_KEY}`);
    await demoButton(page).click();
    await expect(page).toHaveURL(/\/app$/);
  });
});

test.describe('Visitor analytics (B164)', () => {
  test('without POSTHOG_KEY the site sends nothing to /ingest', async ({ page }) => {
    const ingest: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname.startsWith('/ingest')) ingest.push(r.url());
    });
    await page.goto('/');
    await page.goto('/privacy');
    await page.waitForLoadState('networkidle');
    expect(ingest).toEqual([]);
  });

  test('a trailing slash still redirects to the path without it', async ({ request }) => {
    const res = await request.get('/privacy/?a=1', { maxRedirects: 0 });
    expect(res.status()).toBe(308);
    // Next sends same-origin redirects as relative URLs.
    const location = new URL(res.headers()['location'] ?? '', 'http://localhost');
    expect(`${location.pathname}${location.search}`).toBe('/privacy?a=1');
    // The host asked for, not APP_URL's (on Azure the two differ).
    const other = await request.get('/privacy/', {
      maxRedirects: 0,
      headers: { 'x-forwarded-host': 'usemarsa.test', 'x-forwarded-proto': 'https' },
    });
    expect(other.headers()['location']).toBe('https://usemarsa.test/privacy');
  });
});
