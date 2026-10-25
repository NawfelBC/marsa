import { test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { DEMO, signedIn } from './helpers';

// Visual record of the M2 screens for docs/screenshots. Runs only with RECORD_SCREENSHOTS=1, so the
// committed images change on purpose.
const DIR = fileURLToPath(new URL('../../../docs/screenshots/', import.meta.url));

test('record the M2 screens', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  await signedIn(page, DEMO.faisal);
  for (const [name, path] of [
    ['mission-control', '/app'],
    ['shipments', '/app/shipments'],
    ['shipment-detail', '/app/shipments/KCS-10318'],
    ['more', '/app/more'],
  ] as const) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${DIR}m2-${name}-${width}.png`, fullPage: true });
  }
});
