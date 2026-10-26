import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// `pnpm demo:screenshots` (CLAUDE.md, M12 gate): every designed screen of design/README.md on the seeded
// demo, at 1440 and 390, saved next to its mockup (mockup left, Marsa right) in docs/screenshots/compare/.
// Runs only with DEMO_SCREENSHOTS=1, so the stored images change on purpose.

const OUT = fileURLToPath(new URL('../../../docs/screenshots/compare/', import.meta.url));
const DESIGN = fileURLToPath(new URL('../../../design/png/', import.meta.url));

interface Screen {
  name: string;
  /** The mockup's file name under design/png (app-desktop, app-mobile or site). */
  mockup: string;
  path: (page: Page) => Promise<string>;
  user?: string;
  widths?: Array<'desktop' | 'mobile'>;
  site?: boolean;
}

const firstLink = async (page: Page, from: string, selector: string, text?: string) => {
  await page.goto(from);
  const links = page.locator(selector);
  const named = text ? links.filter({ hasText: text }) : links;
  const target = (await named.count()) > 0 ? named.first() : links.first();
  return (await target.getAttribute('href')) ?? from;
};

const SCREENS: Screen[] = [
  { name: 'landing', mockup: 'landing', site: true, path: async () => '/' },
  { name: 'mission-control', mockup: 'MissionControl', path: async () => '/app' },
  {
    name: 'approvals',
    mockup: 'Approvals',
    path: (page) => firstLink(page, '/app/approvals', 'main:visible a[href^="/app/approvals/"]'),
  },
  { name: 'shipments', mockup: 'Shipments', path: async () => '/app/shipments' },
  { name: 'shipment-detail', mockup: 'ShipmentDetail', path: async () => '/app/shipments/KCS-10318' },
  {
    name: 'document-check',
    mockup: 'DocumentCheck',
    path: (page) => firstLink(page, '/app/shipments/KCS-10342', 'main:visible a[href^="/app/checks/"]'),
  },
  {
    name: 'invoices',
    mockup: 'Invoices',
    path: (page) => firstLink(page, '/app/invoices', 'main:visible a[href^="/app/invoices/"]', 'INV-20931'),
  },
  { name: 'quotes', mockup: 'Quotes', path: async () => '/app/quotes' },
  { name: 'crew', mockup: 'Crew', path: async () => '/app/crew' },
  { name: 'crew-member', mockup: 'CrewMember', path: async () => '/app/crew/pricing_officer' },
  { name: 'reports', mockup: 'Reports', path: async () => '/app/reports', user: DEMO.khalid },
  { name: 'settings', mockup: 'Settings', path: async () => '/app/settings/pricing', user: DEMO.khalid },
  { name: 'more', mockup: 'More', path: async () => '/app/more', widths: ['mobile'] },
];

async function sideBySide(page: Page, mockupFile: string, shot: Buffer, width: number, out: string) {
  const b64 = (buf: Buffer) => `data:image/png;base64,${buf.toString('base64')}`;
  const mockup = existsSync(mockupFile) ? readFileSync(mockupFile) : null;
  const gap = 24;
  await page.setViewportSize({ width: width * 2 + gap * 3, height: 800 });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#0F1012;font-family:system-ui;color:#AEB1B8">
    <div style="display:flex;gap:${gap}px;padding:${gap}px;align-items:flex-start">
      <figure style="margin:0;width:${width}px"><figcaption style="padding:0 0 8px">Mockup</figcaption>
        ${mockup ? `<img style="width:${width}px;display:block" src="${b64(mockup)}">` : '<p>not designed</p>'}</figure>
      <figure style="margin:0;width:${width}px"><figcaption style="padding:0 0 8px">Marsa</figcaption>
        <img style="width:${width}px;display:block" src="${b64(shot)}"></figure>
    </div></body></html>`);
  await page.waitForLoadState('load');
  await page.screenshot({ path: out, fullPage: true });
}

for (const screen of SCREENS) {
  test(`compare ${screen.name}`, async ({ page, browser }, info) => {
    test.skip(!process.env.DEMO_SCREENSHOTS, 'set DEMO_SCREENSHOTS=1 (pnpm demo:screenshots)');
    const width = info.project.name as 'desktop' | 'mobile';
    test.skip(screen.widths !== undefined && !screen.widths.includes(width), 'not designed at this width');
    mkdirSync(OUT, { recursive: true });
    if (!screen.site) await signedIn(page, screen.user ?? DEMO.faisal, '/app');
    const path = await screen.path(page);
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState('networkidle');
    const shot = await page.screenshot({ fullPage: true });
    const folder = screen.site ? 'site' : width === 'desktop' ? 'app-desktop' : 'app-mobile';
    const file = screen.site ? `${screen.mockup}-${width}.png` : `${screen.mockup}.png`;
    const canvas = await browser.newPage();
    await sideBySide(
      canvas,
      `${DESIGN}${folder}/${file}`,
      shot,
      width === 'desktop' ? 1440 : 390,
      `${OUT}${screen.name}-${width}.png`,
    );
    await canvas.close();
  });
}
