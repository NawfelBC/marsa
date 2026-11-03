// UI audit capture: screenshots every app route at several widths and records DOM measurements
// (control sizes, heading styles, font sizes, overflow, tap targets, labels, contrast) per page.
// Usage: tsx ui-audit/scripts/capture.ts <out-dir> [--base http://localhost:3300] [--only regex] [--widths 1440,390]
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const OUT = args[0] ?? 'ui-audit/before';
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const BASE = flag('base') ?? 'http://localhost:3300';
const ONLY = flag('only') ? new RegExp(flag('only')!) : null;
const WIDTHS = (flag('widths') ?? '1440,1280,768,390').split(',').map(Number);
// The app's default theme is dark (cookie marsa-theme); --light sets the cookie to light.
const LIGHT = args.includes('--light');
const PASSWORD = 'e2e-demo-password-2026';
const OWNER = flag('as') ?? 'faisal@kanzaracargo.ae';
const OPERATOR = 'nawfel@marsa.local';
const EMPTY = 'empty-owner@test.marsa';

const ROUTES = flag('routes')?.split(',');
const APP_ROUTES = ROUTES ?? [
  '/app',
  '/app/approvals',
  '/app/inbox',
  '/app/shipments',
  '/app/shipments/new',
  '/app/map',
  '/app/quotes',
  '/app/quotes/all',
  '/app/quotes/checkins',
  '/app/quotes/new',
  '/app/tenders',
  '/app/invoices',
  '/app/invoices/all',
  '/app/customers',
  '/app/customers/new',
  '/app/live',
  '/app/crew',
  '/app/results',
  '/app/ask',
  '/app/reports',
  '/app/search?q=KCS',
  '/app/notifications',
  '/app/more',
  '/app/settings',
  '/app/settings/approvals',
  '/app/settings/audit',
  '/app/settings/brief',
  '/app/settings/connections',
  '/app/settings/crew',
  '/app/settings/data',
  '/app/settings/documents',
  '/app/settings/email',
  '/app/settings/invoices',
  '/app/settings/knowledge',
  '/app/settings/local-charges',
  '/app/settings/partners',
  '/app/settings/pricing',
  '/app/settings/profile',
  '/app/settings/rate-sheets',
  '/app/settings/setup',
  '/app/settings/team',
  '/app/settings/tracking',
  '/addin/outlook',
];
const OPS_ROUTES = ROUTES
  ? []
  : [
      '/ops',
      '/ops/ai-calls',
      '/ops/audit',
      '/ops/demo',
      '/ops/demo/outbox',
      '/ops/demo/whatsapp',
      '/ops/errors',
      '/ops/evals',
      '/ops/jobs',
      '/ops/quality',
      '/ops/requests',
      '/ops/search?q=kanzara',
      '/ops/tenants',
      '/ops/tenants/new',
    ];
const EMPTY_ROUTES = [
  '/app',
  '/app/approvals',
  '/app/inbox',
  '/app/shipments',
  '/app/map',
  '/app/quotes',
  '/app/quotes/all',
  '/app/tenders',
  '/app/invoices',
  '/app/invoices/all',
  '/app/customers',
  '/app/live',
  '/app/crew',
  '/app/results',
  '/app/ask',
  '/app/reports',
  '/app/notifications',
  '/app/search?q=zzz',
  '/app/settings/knowledge',
  '/app/settings/partners',
  '/app/settings/rate-sheets',
  '/app/settings/team',
  '/app/settings/setup',
];
// Dynamic routes, filled from links found on the pages above.
const DYNAMIC: Array<[RegExp, string?]> = ROUTES
  ? []
  : [
      [/^\/app\/approvals\/[^/]+$/, '/replay'],
      [/^\/app\/checks\/[^/]+$/, '/xray'],
      [/^\/app\/crew\/[^/]+$/],
      [/^\/app\/customers\/(?!new$)[^/]+$/],
      [/^\/app\/inbox\/[^/]+$/],
      [/^\/app\/invoices\/(?!all$)[^/]+$/],
      [/^\/app\/quotes\/(?!all$|checkins$|new$)[^/]+$/],
      [/^\/app\/reports\/[^/]+$/],
      [/^\/app\/settings\/knowledge\/[^/]+$/],
      [/^\/app\/shipments\/(?!new$)[^/]+$/, '/activity'],
      [/^\/app\/shipments\/[^/]+\/documents\/[^/]+$/],
      [/^\/app\/tenders\/[^/]+$/],
      [/^\/ops\/ai-calls\/[^/]+$/],
      [/^\/ops\/errors\/[^/]+$/],
      [/^\/ops\/evals\/[^/]+$/],
      [/^\/ops\/jobs\/[^/]+$/],
      [/^\/ops\/tenants\/(?!new$)[^/]+$/],
      [/^\/ops\/traces\/[^/]+$/],
    ];

const slug = (path: string) =>
  path
    .replace(/^\//, '')
    .replace(/[/?=&]+/g, '_')
    .replace(/[^a-zA-Z0-9_-]/g, '') || 'root';

async function login(browser: Browser, email: string): Promise<string> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  const file = join(OUT, `.state-${slug(email)}.json`);
  await ctx.storageState({ path: file });
  await ctx.close();
  return file;
}

async function settle(page: Page) {
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
}

// Measurements read in the browser. Kept self-contained: it is serialised into the page.
function measure() {
  const vw = innerWidth;
  const vis = (e: Element) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return (
      r.width > 0 &&
      r.height > 0 &&
      s.visibility !== 'hidden' &&
      s.display !== 'none' &&
      Number(s.opacity) > 0
    );
  };
  const desc = (e: Element) => {
    const cls = [...e.classList].slice(0, 3).join('.');
    const t = (e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 28);
    return `${e.tagName.toLowerCase()}${cls ? '.' + cls : ''}${t ? ` "${t}"` : ''}`;
  };
  const px = (v: string) => Math.round(parseFloat(v) * 10) / 10;
  const all = [...document.querySelectorAll('body *')].filter(vis);
  const clippedByAncestor = (e: Element) => {
    let p = e.parentElement;
    while (p && p !== document.body) {
      const ox = getComputedStyle(p).overflowX;
      if (ox !== 'visible') return true;
      p = p.parentElement;
    }
    return false;
  };
  const overflow = all
    .filter((e) => {
      const r = e.getBoundingClientRect();
      return r.right > vw + 1 && getComputedStyle(e).position !== 'fixed' && !clippedByAncestor(e);
    })
    .slice(0, 8)
    .map((e) => `${desc(e)} right=${Math.round(e.getBoundingClientRect().right)}`);
  const tally = (els: Element[], key: (e: Element) => string) => {
    const m: Record<string, { n: number; ex: string }> = {};
    for (const e of els) {
      const k = key(e);
      m[k] ??= { n: 0, ex: desc(e) };
      m[k].n++;
    }
    return m;
  };
  const buttons = all.filter((e) => e.matches('button, a.btn, [role="button"], input[type="submit"]'));
  const btn = tally(buttons, (e) => {
    const s = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return `h${Math.round(r.height)} fs${px(s.fontSize)} fw${s.fontWeight} r${px(s.borderTopLeftRadius)} px${px(s.paddingLeft)}`;
  });
  const fields = all.filter((e) =>
    e.matches(
      'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]), select, textarea',
    ),
  );
  const field = tally(fields, (e) => {
    const s = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return `${e.tagName.toLowerCase()} h${Math.round(r.height)} fs${px(s.fontSize)} r${px(s.borderTopLeftRadius)}`;
  });
  const headings = all
    .filter((e) => e.matches('h1, h2, h3, h4'))
    .map((e) => {
      const s = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      return `${e.tagName.toLowerCase()} fs${px(s.fontSize)} fw${s.fontWeight} x${Math.round(r.left)} y${Math.round(r.top + scrollY)} ${desc(e).slice(0, 60)}`;
    })
    .slice(0, 14);
  const textEls = all.filter((e) =>
    [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 1),
  );
  const fontSizes: Record<string, number> = {};
  for (const e of textEls) {
    const s = getComputedStyle(e);
    const k = `${px(s.fontSize)}/${s.fontWeight}`;
    fontSizes[k] = (fontSizes[k] ?? 0) + 1;
  }
  const interactive = all.filter((e) =>
    e.matches('a[href], button, input, select, textarea, [role=button], [tabindex="0"]'),
  );
  const small = interactive
    .filter((e) => {
      const r = e.getBoundingClientRect();
      return (r.width < 24 || r.height < 24) && !e.matches('input[type=checkbox], input[type=radio]');
    })
    .slice(0, 10)
    .map((e) => {
      const r = e.getBoundingClientRect();
      return `${desc(e)} ${Math.round(r.width)}x${Math.round(r.height)}`;
    });
  const unlabeled = fields
    .concat(buttons)
    .filter((e) => {
      const el = e as HTMLInputElement;
      if (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.getAttribute('title'))
        return false;
      if (el.labels && el.labels.length) return false;
      if (e.matches('button, a, [role=button]') && (e.textContent ?? '').trim()) return false;
      if (e.matches('input[type=submit]') && el.value) return false;
      return !e.closest('label');
    })
    .slice(0, 8)
    .map(desc);
  const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r, g, b]: number[]) => {
    const f = (v: number) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  const bgOf = (e: Element | null): number[] => {
    while (e) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c.length >= 3 && (c.length < 4 || c[3]! > 0.9)) return c;
      e = e.parentElement;
    }
    return [255, 255, 255];
  };
  const lowContrast: Record<string, string> = {};
  for (const e of textEls) {
    const s = getComputedStyle(e);
    const fg = parse(s.color);
    if (fg.length >= 4 && fg[3]! < 0.5) continue;
    const a = lum(fg);
    const b = lum(bgOf(e));
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const large =
      parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.6 && Number(s.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) lowContrast[`${s.color}|${ratio.toFixed(2)}`] ??= desc(e);
  }
  const h1 = document.querySelector('h1:not(.sr-only)');
  const main = document.querySelector('main');
  return {
    title: document.title,
    hscroll: document.documentElement.scrollWidth > vw + 1,
    docHeight: document.documentElement.scrollHeight,
    overflow,
    btn,
    field,
    headings,
    fontSizes,
    small,
    unlabeled,
    lowContrast: Object.entries(lowContrast).slice(0, 10),
    layout: {
      h1:
        h1 && vis(h1)
          ? (() => {
              const r = h1.getBoundingClientRect();
              return `x${Math.round(r.left)} y${Math.round(r.top + scrollY)} fs${px(getComputedStyle(h1).fontSize)}`;
            })()
          : null,
      main: main
        ? (() => {
            const r = main.getBoundingClientRect();
            const s = getComputedStyle(main);
            return `x${Math.round(r.left)} w${Math.round(r.width)} pad${s.paddingTop}/${s.paddingLeft}`;
          })()
        : null,
    },
  };
}

type Result = {
  route: string;
  width: number;
  file: string;
  status: number | null;
  finalUrl: string;
  error?: string;
  m?: unknown;
};

async function shoot(
  ctx: BrowserContext,
  route: string,
  width: number,
  prefix: string,
  hrefs: Set<string>,
): Promise<Result> {
  const page = await ctx.newPage();
  // tsx wraps named functions in a __name() helper that does not exist inside the page.
  await page.addInitScript('window.__name = (f) => f');
  await page.setViewportSize({ width, height: width < 800 ? 844 : 900 });
  const file = `${prefix}${slug(route)}--${width}${LIGHT ? '-light' : ''}.png`;
  try {
    const res = await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await settle(page);
    const found = await page.$$eval('a[href]', (as) =>
      as.map((a) => (a as HTMLAnchorElement).getAttribute('href') ?? ''),
    );
    for (const h of found) if (h.startsWith('/')) hrefs.add(h.split(/[?#]/)[0]!);
    const m = await page.evaluate(measure);
    await page.screenshot({ path: join(OUT, file), fullPage: true });
    return { route, width, file, status: res?.status() ?? null, finalUrl: page.url().replace(BASE, ''), m };
  } catch (e) {
    return { route, width, file, status: null, finalUrl: page.url(), error: String(e).slice(0, 200) };
  } finally {
    await page.close();
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const colorScheme = LIGHT ? 'light' : 'dark';
  const states = {
    owner: await login(browser, OWNER),
    operator: await login(browser, OPERATOR),
    empty: await login(browser, EMPTY),
  };
  const results: Result[] = [];
  const hrefs = new Set<string>();
  const groups: Array<{ who: keyof typeof states; routes: string[]; prefix: string }> = [
    { who: 'owner', routes: APP_ROUTES, prefix: flag('prefix') ?? '' },
    { who: 'operator', routes: OPS_ROUTES, prefix: '' },
  ];
  // Discover dynamic routes from a desktop pass over the static pages, twice (detail pages link deeper).
  const discovered: string[] = [];
  const ctxFor = async (who: keyof typeof states, w: number) => {
    const ctx = await browser.newContext({
      storageState: states[who],
      viewport: { width: w, height: 900 },
      colorScheme,
      deviceScaleFactor: 1,
      reducedMotion: args.includes('--motion') ? 'no-preference' : 'reduce',
    });
    await ctx.addCookies([{ name: 'marsa-theme', value: LIGHT ? 'light' : 'dark', url: BASE }]);
    return ctx;
  };
  for (const g of groups) {
    const ctx = await ctxFor(g.who, WIDTHS[0]!);
    for (const r of g.routes) {
      if (ONLY && !ONLY.test(r)) continue;
      results.push(await shoot(ctx, r, WIDTHS[0]!, g.prefix, hrefs));
      process.stdout.write('.');
    }
    for (let round = 0; round < 2; round++) {
      const fresh: string[] = [];
      for (const [re, extra] of DYNAMIC) {
        const hit = [...hrefs].find((h) => re.test(h));
        if (hit && !discovered.includes(hit) && (g.who === 'operator') === hit.startsWith('/ops')) {
          fresh.push(hit);
          if (extra) fresh.push(hit + extra);
        }
      }
      for (const r of fresh) {
        discovered.push(r);
        if (ONLY && !ONLY.test(r)) continue;
        results.push(await shoot(ctx, r, WIDTHS[0]!, g.prefix, hrefs));
        process.stdout.write('+');
      }
    }
    await ctx.close();
  }
  const routesFor = (who: string) => [
    ...(who === 'owner' ? APP_ROUTES : OPS_ROUTES),
    ...discovered.filter((d) => (who === 'operator') === d.startsWith('/ops')),
  ];
  for (const w of WIDTHS.slice(1)) {
    for (const g of groups) {
      const ctx = await ctxFor(g.who, w);
      for (const r of routesFor(g.who)) {
        if (ONLY && !ONLY.test(r)) continue;
        results.push(await shoot(ctx, r, w, g.prefix, hrefs));
        process.stdout.write('.');
      }
      await ctx.close();
    }
  }
  if (!args.includes('--no-empty')) {
    for (const w of [WIDTHS[0]!, 390]) {
      const ctx = await ctxFor('empty', w);
      for (const r of EMPTY_ROUTES) {
        if (ONLY && !ONLY.test(r)) continue;
        results.push(await shoot(ctx, r, w, 'empty__', hrefs));
        process.stdout.write('e');
      }
      await ctx.close();
    }
  }
  writeFileSync(
    join(OUT, `measurements${LIGHT ? '-light' : ''}${flag('prefix') ? '-' + flag('prefix') : ''}.json`),
    JSON.stringify({ discovered, results }, null, 1),
  );
  await browser.close();
  process.stdout.write(`\n${results.length} pages, ${results.filter((r) => r.error).length} errors\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
