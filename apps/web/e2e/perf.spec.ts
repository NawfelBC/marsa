import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// Performance budgets (10-testing §6.1) on the demo dataset and the production build. Nightly, not per
// change (PERF=1): a page's p95 is over 7 loads after a warm-up; "server render" is the time to the end
// of the HTML response; the phone's Largest Contentful Paint is measured on throttled Fast 3G.

const RUNS = 7;
const ms = (n: number) => `${Math.round(n)} ms`;

function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}

/** The HTML response time of a full page load, from the browser's navigation timing. */
async function htmlTime(page: Page, path: string): Promise<number> {
  await page.goto(path, { waitUntil: 'load' });
  return page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    return nav.responseEnd - nav.requestStart;
  });
}

test.describe('Performance budgets (10-testing §6.1)', () => {
  // Playwright reads the fixtures from the first argument's pattern, so it must be a pattern.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, info) => {
    test.skip(!process.env.PERF, 'nightly only: PERF=1');
    test.skip(info.project.name !== 'desktop' && !info.title.includes('phone'), 'server timings on desktop');
  });

  test('server render of the main screens', async ({ page }) => {
    test.setTimeout(240_000);
    await signedIn(page, DEMO.faisal, '/app');
    const approval = await page
      .goto('/app/approvals')
      .then(() => page.locator('main:visible a[href^="/app/approvals/"]').first().getAttribute('href'));
    const budgets: Array<[string, string, number]> = [
      ['Home', '/app', 1500],
      ['Approvals list', '/app/approvals', 1000],
      ['Approval detail', approval ?? '/app/approvals', 1000],
      ['Shipments list', '/app/shipments', 1000],
      ['Shipment detail', '/app/shipments/KCS-10342', 1000],
      ['Invoices', '/app/invoices', 1500],
      ['Quotes', '/app/quotes', 1500],
      ['Reports', '/app/reports', 1500],
    ];
    const report: string[] = [];
    for (const [name, path, budget] of budgets) {
      await htmlTime(page, path);
      const times: number[] = [];
      for (let i = 0; i < RUNS; i++) times.push(await htmlTime(page, path));
      const value = p95(times);
      report.push(`${name}: p95 ${ms(value)} (budget ${ms(budget)})`);
      expect.soft(value, `${name} p95`).toBeLessThan(budget);
    }
    await test.info().attach('server-render.txt', { body: report.join('\n'), contentType: 'text/plain' });
    process.stdout.write(`${report.join('\n')}\n`);
  });

  test('approve round trip (without the asynchronous send)', async ({ page }) => {
    await signedIn(page, DEMO.khalid, '/app/approvals');
    const href = await page.locator('main:visible a[href^="/app/approvals/"]').first().getAttribute('href');
    await page.goto(href!);
    const approve = page.getByRole('button', { name: /^Approve/ }).first();
    // The desktop button also shows its shortcut key (aria-hidden), which is not part of its name.
    const label = (await approve.innerText()).split('\n')[0]!.trim();
    await approve.click();
    // Timed from the confirmation, which is when the decision is posted.
    const started = Date.now();
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/app/approvals/')),
      page
        .getByRole('dialog', { name: `${label}?` })
        .getByRole('button', { name: label, exact: true })
        .click(),
    ]);
    const elapsed = Date.now() - started;
    expect(response.status()).toBeLessThan(400);
    process.stdout.write(`Approve round trip: ${ms(elapsed)} (budget 500 ms)\n`);
    expect.soft(elapsed).toBeLessThan(500);
  });

  test('phone Largest Contentful Paint on Fast 3G', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'the phone viewport');
    await signedIn(page, DEMO.faisal, '/app');
    const cdp = await context.newCDPSession(page);
    // Throttling applies only with the network domain on, and a cold cache is the honest first visit.
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    // Lighthouse's "Fast 3G": 562.5 ms round trip, 1.6 Mbit/s down, 750 kbit/s up.
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 562.5,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await page.goto('/app', { waitUntil: 'load' });
    const lcp = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          new PerformanceObserver((list) => {
            const entries = list.getEntries();
            resolve(entries[entries.length - 1]!.startTime);
          }).observe({ type: 'largest-contentful-paint', buffered: true });
        }),
    );
    process.stdout.write(`Phone LCP (Fast 3G): ${ms(lcp)} (budget 2500 ms)\n`);
    expect.soft(lcp).toBeLessThan(2500);
  });
});
