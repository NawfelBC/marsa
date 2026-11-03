// UI audit capture of interaction states: validation errors, dialogs, menus, palette, focus, hover,
// slow navigation and error pages. Each step is independent; a failed step is logged, not fatal.
// Usage: tsx ui-audit/scripts/states.ts <out-dir> [--base http://localhost:3300] [--widths 1440,390]
import { chromium, type Browser, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const OUT = join(args[0] ?? 'ui-audit/before', 'states');
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const BASE = flag('base') ?? 'http://localhost:3300';
const WIDTHS = (flag('widths') ?? '1440,390').split(',').map(Number);
const PASSWORD = 'e2e-demo-password-2026';
const OWNER = 'khalid@kanzaracargo.ae';

type Step = { name: string; signedIn: boolean; run: (page: Page) => Promise<void>; full?: boolean };

const settle = async (page: Page) => {
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
};
const go = async (page: Page, path: string) => {
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  await settle(page);
};
const submitIn = async (page: Page) => {
  const btn = page.locator('main button.btn-primary, main [type=submit]').filter({ visible: true }).last();
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  await page.waitForTimeout(800);
};
const clickText = async (page: Page, re: RegExp) => {
  await page.getByRole('button', { name: re }).filter({ visible: true }).first().click();
  await page.waitForTimeout(600);
};

const ONLY = flag('only') ? new RegExp(flag('only')!) : null;
const STEPS: Step[] = [
  { name: 'login-blank', signedIn: false, run: (p) => go(p, '/login') },
  {
    name: 'login-submit-empty',
    signedIn: false,
    run: async (p) => {
      await go(p, '/login');
      await p.getByRole('button', { name: 'Sign in', exact: true }).click();
      await p.waitForTimeout(600);
    },
  },
  {
    name: 'login-wrong-password',
    signedIn: false,
    run: async (p) => {
      await go(p, '/login');
      await p.getByLabel('Email').fill(OWNER);
      await p.getByLabel('Password').fill('wrong-password-123');
      await p.getByRole('button', { name: 'Sign in', exact: true }).click();
      await p.waitForTimeout(1500);
    },
  },
  {
    name: 'login-focus-email',
    signedIn: false,
    run: async (p) => {
      await go(p, '/login');
      await p.keyboard.press('Tab');
      await p.keyboard.press('Tab');
      await p.waitForTimeout(200);
    },
  },
  {
    name: 'login-demo-link',
    signedIn: false,
    run: (p) => go(p, '/login?demo=e2e-private-demo-link-key-0000'),
  },
  { name: 'forgot-blank', signedIn: false, run: (p) => go(p, '/login/forgot') },
  {
    name: 'forgot-submitted',
    signedIn: false,
    run: async (p) => {
      await go(p, '/login/forgot');
      await p.getByLabel('Email').fill('nobody@example.com');
      await p.locator('[type=submit]').first().click();
      await p.waitForTimeout(1500);
    },
  },
  { name: 'reset-bad-token', signedIn: false, run: (p) => go(p, '/login/reset/not-a-real-token') },
  { name: 'invite-bad-token', signedIn: false, run: (p) => go(p, '/invite/not-a-real-token') },
  {
    name: 'palette-open',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app');
      await p.keyboard.press('Control+k');
      await p.waitForTimeout(400);
      await p.keyboard.type('KCS');
      await p.waitForTimeout(900);
    },
  },
  {
    name: 'user-menu-open',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app');
      await p.locator('.side-user-row, a[href="/app/more"]').filter({ visible: true }).first().click();
      await p.waitForTimeout(400);
    },
  },
  {
    name: 'workspace-menu-open',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app');
      await p.locator('button.ws, button[aria-label*="compan" i]').filter({ visible: true }).first().click();
      await p.waitForTimeout(400);
    },
  },
  {
    name: 'customer-new-errors',
    signedIn: true,
    full: true,
    run: async (p) => {
      await go(p, '/app/customers/new');
      await submitIn(p);
    },
  },
  {
    name: 'quote-new-errors',
    signedIn: true,
    full: true,
    run: async (p) => {
      await go(p, '/app/quotes/new');
      await submitIn(p);
    },
  },
  {
    name: 'shipment-new-errors',
    signedIn: true,
    full: true,
    run: async (p) => {
      await go(p, '/app/shipments/new');
      await submitIn(p);
    },
  },
  {
    name: 'quote-new-select-open',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/quotes/new');
      await p
        .locator('main [role=combobox], main button[aria-haspopup], main select, main .select')
        .filter({ visible: true })
        .first()
        .click();
      await p.waitForTimeout(500);
    },
  },
  {
    name: 'shipments-filter-open',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/shipments');
      await p.locator('main .fbtn, main button[aria-haspopup]').filter({ visible: true }).first().click();
      await p.waitForTimeout(500);
    },
  },
  {
    name: 'shipments-row-hover',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/shipments');
      await p.locator('main a[href^="/app/shipments/KCS"]').filter({ visible: true }).nth(1).hover();
      await p.waitForTimeout(300);
    },
  },
  {
    name: 'shipments-keyboard-focus',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/shipments');
      await p
        .locator('main')
        .filter({ visible: true })
        .first()
        .click({ position: { x: 5, y: 5 } });
      for (let i = 0; i < 4; i++) await p.keyboard.press('Tab');
      await p.waitForTimeout(200);
    },
  },
  {
    name: 'sidebar-keyboard-focus',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app');
      for (let i = 0; i < 5; i++) await p.keyboard.press('Tab');
      await p.waitForTimeout(200);
    },
  },
  {
    name: 'team-invite-dialog',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/settings/team');
      await p.locator('form[aria-label="Invite someone"] [type=submit]').first().click();
      await p.waitForTimeout(600);
    },
  },
  {
    name: 'partners-add',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/settings/partners');
      await p.getByText('Add a partner').filter({ visible: true }).first().click();
      await p.waitForTimeout(600);
    },
  },
  {
    name: 'approval-detail-reject',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/approvals');
      await go(p, '/app/approvals/9472999f-8d76-49a4-b080-62e3d8c7184e');
      await clickText(p, /reject|decline/i);
    },
  },
  {
    name: 'ask-typed',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/ask');
      await p
        .locator('textarea')
        .filter({ visible: true })
        .first()
        .fill('What is our margin on Jebel Ali to Riyadh?');
      await p.waitForTimeout(300);
    },
  },
  {
    name: 'slow-nav-shipments',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app');
      await p.route(/_rsc=|\/app\/shipments/, async (r) => {
        await new Promise((res) => setTimeout(res, 4000));
        await r.continue().catch(() => {});
      });
      await p.locator('a[href="/app/shipments"]').filter({ visible: true }).first().click();
      await p.waitForTimeout(900);
    },
  },
  {
    name: 'slow-nav-customers',
    signedIn: true,
    run: async (p) => {
      await go(p, '/app/shipments');
      await p.route(/_rsc=|\/app\/customers/, async (r) => {
        await new Promise((res) => setTimeout(res, 4000));
        await r.continue().catch(() => {});
      });
      await p.locator('a[href="/app/customers"]').filter({ visible: true }).first().click();
      await p.waitForTimeout(900);
    },
  },
  { name: 'not-found-shipment', signedIn: true, run: (p) => go(p, '/app/shipments/NOPE-00000') },
  { name: 'not-found-route', signedIn: true, run: (p) => go(p, '/app/does-not-exist') },
  { name: 'error-boundary', signedIn: true, run: (p) => go(p, '/dev/boom') },
];

async function login(browser: Browser): Promise<string> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Email').fill(OWNER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  const file = join(OUT, '.state.json');
  await ctx.storageState({ path: file });
  await ctx.close();
  return file;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const state = await login(browser);
  const log: string[] = [];
  for (const w of WIDTHS) {
    for (const step of STEPS) {
      if (ONLY && !ONLY.test(step.name)) continue;
      const ctx = await browser.newContext({
        viewport: { width: w, height: w < 800 ? 844 : 900 },
        storageState: step.signedIn ? state : undefined,
        deviceScaleFactor: 1,
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      });
      const page = await ctx.newPage();
      const file = `${step.name}--${w}.png`;
      try {
        await step.run(page);
        await page.screenshot({ path: join(OUT, file), fullPage: Boolean(step.full) });
        log.push(`ok   ${file} ${page.url().replace(BASE, '')}`);
      } catch (e) {
        await page.screenshot({ path: join(OUT, `FAILED-${file}`) }).catch(() => {});
        log.push(`FAIL ${file} ${String(e).split('\n')[0]!.slice(0, 160)}`);
      }
      await ctx.close();
      process.stdout.write('.');
    }
  }
  writeFileSync(join(OUT, ONLY ? 'states-log-rerun.txt' : 'states-log.txt'), log.join('\n') + '\n');
  await browser.close();
  process.stdout.write(`\n${log.filter((l) => l.startsWith('FAIL')).length} failed of ${log.length}\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
