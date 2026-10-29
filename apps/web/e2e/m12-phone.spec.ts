import { expect, test } from '@playwright/test';

// M12 mobile polish: every screen at 360 px (the narrowest phone we support) without anything sticking out
// sideways. Screen-reader-only text is positioned off screen on purpose and is ignored.
import { DEMO, signedIn } from './helpers';

const PATHS = [
  '/',
  '/login',
  '/app',
  '/app/approvals',
  '/app/shipments',
  '/app/shipments/KCS-10318',
  '/app/shipments/KCS-10342',
  '/app/quotes',
  '/app/invoices',
  '/app/crew',
  '/app/crew/pricing_officer',
  '/app/crew/pricing_officer?tab=activity',
  '/app/crew/documentation_officer?tab=rules',
  '/app/reports',
  '/app/customers',
  '/app/inbox',
  '/app/notifications',
  '/app/more',
  '/app/settings',
  '/app/settings/setup',
  '/app/settings/pricing',
  '/app/settings/rate-sheets',
  '/app/settings/local-charges',
  '/app/settings/approvals',
  '/app/settings/invoices',
  '/app/settings/documents',
  '/app/settings/brief',
  '/app/settings/connections',
  '/app/settings/team',
  '/app/settings/crew',
  '/app/settings/knowledge',
  '/app/settings/data',
  '/app/settings/audit',
  '/app/search?q=KCS',
  '/app/settings/profile',
  '/app/ask',
];

test('every screen fits a 360 px phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile');
  test.setTimeout(300_000);
  await signedIn(page, DEMO.khalid, '/app');
  await page.setViewportSize({ width: 360, height: 780 });
  // Detail pages reached from lists.
  const extra: string[] = [];
  await page.goto('/app/approvals');
  const ap = await page.locator('main a[href^="/app/approvals/"]').first().getAttribute('href');
  if (ap) extra.push(ap);
  await page.goto('/app/quotes');
  const q = await page.locator('main a[href^="/app/quotes/"]').first().getAttribute('href');
  if (q) extra.push(q);
  await page.goto('/app/invoices');
  const inv = await page.locator('main a[href^="/app/invoices/"]').first().getAttribute('href');
  if (inv) extra.push(inv);
  await page.goto('/app/customers');
  const cu = await page.locator('main a[href^="/app/customers/"]').first().getAttribute('href');
  if (cu) extra.push(cu);
  for (const path of [...PATHS, ...extra]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
    const report = await page.evaluate(() => {
      const w = window.innerWidth;
      const scroll = document.documentElement.scrollWidth;
      const bad: string[] = [];
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right <= w + 1 && r.left >= -1) continue;
        if (el.closest('.sr-only')) continue;
        // Inside a horizontal scroller is fine.
        let p = el.parentElement;
        let scroller = false;
        while (p) {
          const cs = getComputedStyle(p);
          if (/(auto|scroll|hidden)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) {
            scroller = true;
            break;
          }
          if (
            /(auto|scroll|hidden)/.test(cs.overflowX) &&
            p !== document.body &&
            p !== document.documentElement &&
            p.getBoundingClientRect().right <= w + 1
          ) {
            scroller = true;
            break;
          }
          p = p.parentElement;
        }
        if (scroller) continue;
        const cls = typeof el.className === 'string' ? el.className.slice(0, 40) : '';
        bad.push(
          `${el.tagName.toLowerCase()}.${cls} r=${Math.round(r.right)} "${(el.textContent ?? '').trim().slice(0, 40)}"`,
        );
      }
      return { scroll, w, bad: bad.slice(0, 6), count: bad.length };
    });
    expect({ path, scroll: report.scroll <= report.w + 1, outside: report.bad }).toEqual({
      path,
      scroll: true,
      outside: [],
    });
  }
});
