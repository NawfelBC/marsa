// Renders the Marsa mark (the orange circle with two waves, packages/ui brand.tsx) into the PNG icons
// the Outlook add-in manifest and the PWA manifest need. Run: pnpm --filter @marsa/web icons
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const out = new URL('../public/icons/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const ACCENT = '#F26B3A';
const INK = '#16171A';
const mark = (px) => `
  <svg width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round">
    <path d="M3 12c3 0 3-3 6-3s3 3 6 3 3-3 6-3" />
    <path d="M3 17c3 0 3-3 6-3s3 3 6 3 3-3 6-3" opacity=".55" />
  </svg>`;
/** A round icon on a transparent background, or a full-bleed square (maskable: the mark in the safe zone). */
const html = (size, maskable) => `<!doctype html><html><body style="margin:0;background:transparent">
  <div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;
    background:${ACCENT};border-radius:${maskable ? 0 : '50%'}">${mark(Math.round(size * (maskable ? 0.42 : 0.56)))}</div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 64, 80, 128, 180, 192, 512]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(html(size, false));
  await page.screenshot({ path: `${out}icon-${size}.png`, omitBackground: true });
}
await page.setViewportSize({ width: 512, height: 512 });
await page.setContent(html(512, true));
await page.screenshot({ path: `${out}icon-maskable-512.png` });
await browser.close();
console.log(`Icons written to ${out}`);
