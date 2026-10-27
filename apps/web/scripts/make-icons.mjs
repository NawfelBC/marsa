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
// The Open Graph image (02 §2.18): the mark, the name and the headline on the page's dark background.
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(`<!doctype html><html><body style="margin:0">
  <div style="width:1200px;height:630px;box-sizing:border-box;padding:80px;display:flex;flex-direction:column;justify-content:space-between;
    background:radial-gradient(70% 90% at 85% 0%, rgba(242,107,58,.28), rgba(242,107,58,.05) 50%, transparent 75%), ${INK};font-family:system-ui,sans-serif;color:#F3F2EF">
    <div style="display:flex;align-items:center;gap:18px;font-size:40px;font-weight:700">
      <div style="width:64px;height:64px;border-radius:50%;background:${ACCENT};display:flex;align-items:center;justify-content:center">${mark(36)}</div>Marsa
    </div>
    <div style="font-size:60px;font-weight:700;letter-spacing:-0.03em;line-height:1.08;max-width:1000px">Send quotes in minutes. Catch costly mistakes before they happen.</div>
    <div style="font-size:26px;color:#D2D4D8">AI operations for Gulf freight forwarders · Data stored in the UAE</div>
  </div></body></html>`);
await page.screenshot({ path: new URL('../public/og.png', import.meta.url).pathname });
await browser.close();
console.log(`Icons written to ${out}`);
