// Checks the polish pass's shared behaviour in a real browser: inline field errors and navigation progress.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3300';
const b = await chromium.launch();
const ok = (c: boolean, m: string) => console.log(`${c ? 'PASS' : 'FAIL'} ${m}`);
{
  const p = await (await b.newContext()).newPage();
  await p.goto(`${BASE}/login`);
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.waitForTimeout(300);
  const errs = await p.locator('.flbl .err').allInnerTexts();
  ok(
    errs.length === 2 && errs[0] === 'Fill in this field.',
    `login empty: inline errors ${JSON.stringify(errs)}`,
  );
  ok(
    (await p.getByLabel('Work email').getAttribute('aria-invalid')) === 'true',
    'login email marked invalid',
  );
  ok(
    await p.getByLabel('Work email').evaluate((e) => e === document.activeElement),
    'focus on first invalid field',
  );
  ok(p.url().endsWith('/login'), 'no submission happened');
  await p.getByLabel('Work email').fill('not-an-email');
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.waitForTimeout(300);
  ok(
    (await p.locator('.flbl .err').first().innerText()) === 'Enter a valid email address.',
    'bad email message',
  );
  await p.getByLabel('Work email').fill('khalid@kanzaracargo.ae');
  ok((await p.locator('.flbl .err').count()) === 1, 'fixing the email clears its message');
  await p.getByLabel('Password').fill('wrong-password-123');
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.waitForTimeout(1500);
  ok((await p.locator('.flbl .err').count()) === 0, 'all inline errors gone after fixing');
  ok(
    /./.test(
      await p
        .locator('.auth-form [role=alert], .auth-form .notice')
        .first()
        .innerText()
        .catch(() => ''),
    ),
    'server error still shows as notice',
  );
}
{
  const ctx = await b.newContext();
  const p = await ctx.newPage();
  await p.goto(`${BASE}/login`);
  await p.getByLabel('Work email').fill('khalid@kanzaracargo.ae');
  await p.getByLabel('Password').fill('e2e-demo-password-2026');
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  await p.goto(`${BASE}/app/customers/new`);
  await p.locator('main button.btn-primary, main [type=submit]').filter({ visible: true }).last().click();
  await p.waitForTimeout(400);
  const errs = await p.locator('main .err').filter({ visible: true }).allInnerTexts();
  ok(errs.length >= 1, `new customer: inline errors ${JSON.stringify(errs)}`);
  ok(p.url().endsWith('/app/customers/new'), 'new customer not submitted');
  await p.goto(`${BASE}/app/quotes/new`);
  await p.locator('main button.btn-primary, main [type=submit]').filter({ visible: true }).last().click();
  await p.waitForTimeout(400);
  const insideSeg = await p.locator('.seg .err').count();
  ok(insideSeg === 0, `new quote: no error inside a segmented control (${insideSeg})`);
  ok(
    (await p.locator('.seg + .err, fieldset .err').filter({ hasText: 'Choose one.' }).count()) >= 1,
    'radio group error sits under the group',
  );
  await p.goto(`${BASE}/app`);
  await p.route(/\/app\/shipments/, async (r) => {
    await new Promise((res) => setTimeout(res, 2500));
    await r.continue().catch(() => {});
  });
  await p.locator('a[href="/app/shipments"]').filter({ visible: true }).first().click();
  await p.waitForTimeout(600);
  ok((await p.locator('.nav-progress').count()) === 1, 'progress bar shown while the page is on its way');
  ok(await p.evaluate(() => document.documentElement.hasAttribute('data-navigating')), 'old page dimmed');
  await p.waitForURL('**/app/shipments', { timeout: 15000 });
  await p.waitForTimeout(800);
  ok((await p.locator('.nav-progress').count()) === 0, 'progress bar gone once the page is on screen');
  ok(!(await p.evaluate(() => document.documentElement.hasAttribute('data-navigating'))), 'dim removed');
}
await b.close();
