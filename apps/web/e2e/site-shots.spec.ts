import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// The app screenshots on the landing page, taken from the seeded demo so they never drift from the
// product. Runs only with SITE_SHOTS=1, on a fresh build:
//   SITE_SHOTS=1 pnpm exec playwright test site-shots --project=desktop
// then convert each PNG in test-results/site-shots/ into public/site/ at two widths:
//   cwebp -q 80 -resize 2400 0 <name>.png -o <name>.webp
//   cwebp -q 80 -resize 1200 0 <name>.png -o <name>-1200.webp

const OUT =
  process.env.SITE_SHOTS_OUT ?? fileURLToPath(new URL('../test-results/site-shots/', import.meta.url));

const firstLink = async (page: Page, from: string, selector: string) => {
  await page.goto(from);
  return (await page.locator(selector).first().getAttribute('href')) ?? from;
};

const SHOTS: Array<{ name: string; path: (page: Page) => Promise<string> }> = [
  { name: 'mission-control', path: async () => '/app' },
  {
    name: 'approval',
    path: (page) => firstLink(page, '/app/approvals', 'main:visible a[href^="/app/approvals/"]'),
  },
  {
    name: 'document-check',
    path: (page) => firstLink(page, '/app/shipments/KCS-10342', 'main:visible a[href^="/app/checks/"]'),
  },
];

test.use({ deviceScaleFactor: 2 });

for (const shot of SHOTS) {
  test(`site shot ${shot.name}`, async ({ page }, info) => {
    test.skip(!process.env.SITE_SHOTS, 'set SITE_SHOTS=1');
    test.skip(info.project.name !== 'desktop', 'desktop only');
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signedIn(page, DEMO.faisal, '/app');
    await page.goto(await shot.path(page));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `${OUT}${shot.name}.png` });
  });
}
