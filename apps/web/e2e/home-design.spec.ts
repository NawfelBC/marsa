import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { DEMO, signedIn } from './helpers';

// Home against the design's reference renders (design/reference/Main and PhoneHome, drawn at the final
// animation frame by `pnpm design:render`), pixel by pixel at 1440 and 390 in both themes: the main panel on a
// desktop, from the greeting to the end of the reference on a phone. The app is shot with reduced motion,
// so its figures and lines sit at their final state too.
//
// What may still differ is data the design drew by hand: where the ship sits on the Watch line (the app
// places it from the real dates), the month's sparkline, "MAEU8731518" (the container whose free time
// really ends; the design reused KCS-10342's), the words of the crew's last tasks, and the palette and
// logo the app moved on to. LIMIT leaves room for those and nothing more.

const REFERENCE = fileURLToPath(new URL('../../../design/reference/', import.meta.url));
const LIMIT: Record<string, number> = { desktop: 1, mobile: 2 };

async function region(page: Page, phone: boolean) {
  const main = page.locator('main:visible');
  const box = phone ? await main.locator('.hm-hd').boundingBox() : await main.boundingBox();
  if (!box) throw new Error('Home not found');
  if (!phone) return box;
  const end = await main.getByRole('region', { name: 'Just finished' }).boundingBox();
  return { x: 0, y: box.y, width: 390, height: end!.y + end!.height - box.y };
}

function crop(png: PNG, r: { x: number; y: number; width: number; height: number }, scale: number) {
  const x = Math.round(r.x * scale);
  const y = Math.round(r.y * scale);
  const width = Math.min(Math.round(r.width * scale), png.width - x);
  const height = Math.min(Math.round(r.height * scale), png.height - y);
  const out = new PNG({ width, height });
  PNG.bitblt(png, out, x, y, width, height, 0, 0);
  return out;
}

for (const theme of ['light', 'dark'] as const) {
  test(`Home matches the design, ${theme}`, async ({ page, baseURL }, info) => {
    const phone = info.project.name === 'mobile';
    const scale = phone ? 2 : 1;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.context().addCookies([{ name: 'marsa-theme', value: theme, url: baseURL! }]);
    await signedIn(page, DEMO.faisal, '/app');
    await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)));
    const shot = PNG.sync.read(
      await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' }),
    );
    const reference = PNG.sync.read(
      readFileSync(join(REFERENCE, `${phone ? 'PhoneHome' : 'Main'}.${theme}.png`)),
    );
    const r = await region(page, phone);
    const a = crop(shot, r, scale);
    // Compared where it best lines up (within 24 px): the phone's shared top bar is 12 px taller than PhoneHome's.
    let best = { percent: 100, dy: 0, diff: new PNG({ width: 1, height: 1 }) };
    for (let dy = -24; dy <= 24; dy += 1) {
      if (r.y + dy < 0) continue;
      const b = crop(reference, { ...r, y: r.y + dy }, scale);
      const width = Math.min(a.width, b.width);
      const height = Math.min(a.height, b.height);
      const diff = new PNG({ width, height });
      const whole = { x: 0, y: 0, width, height };
      const differing = pixelmatch(crop(a, whole, 1).data, crop(b, whole, 1).data, diff.data, width, height, {
        threshold: 0.1,
      });
      const percent = (100 * differing) / (width * height);
      if (percent < best.percent) best = { percent, dy, diff };
    }
    const { percent, dy } = best;
    await info.attach(`diff-${theme}.png`, { body: PNG.sync.write(best.diff), contentType: 'image/png' });
    const result = `${percent.toFixed(2)}% differ at ${dy} px`;
    info.annotations.push({ type: 'home diff', description: result });
    expect(percent, result).toBeLessThan(LIMIT[info.project.name]!);
  });
}
