import { test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { and, eq } from 'drizzle-orm';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { DEMO, signedIn, uniqueEmail } from './helpers';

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

test('record the M5 screens', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  const shot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${DIR}m5-${name}-${width}.png`, fullPage: true });
  };
  await signedIn(page, DEMO.khalid, '/app/settings/connections');
  await shot('connections');
  // Emails to sort live in a company of their own, so the canonical demo stays untouched.
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Gulf Star Freight' });
    const password = 'screens-password-123';
    const owner = await createTestUser(db, t.id, {
      role: 'owner',
      email: uniqueEmail('screens'),
      password,
      name: 'Layla Hamdan',
    });
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' })
      .returning({ id: schema.connections.id });
    const [org] = await rawDb(db)
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Bluewave Textiles',
        nameNormalized: 'bluewave textiles',
        kind: 'customer',
      })
      .returning({ id: schema.organizations.id });
    for (const [ref, route] of [
      ['GSF-10342', ['Nhava Sheva', 'Jebel Ali']],
      ['GSF-10356', ['Chennai', 'Jebel Ali']],
    ] as const) {
      await rawDb(db).insert(schema.shipments).values({
        tenantId: t.id,
        ref,
        mode: 'sea_fcl',
        direction: 'import',
        stage: 'in_transit',
        customerId: org!.id,
        originName: route[0],
        destinationName: route[1],
      });
    }
    const ids: string[] = [];
    for (const [subject, summary, classification, status] of [
      [
        'Status of our boxes',
        'Customer asks for an update on the Mumbai containers.',
        'customer_query',
        'needs_review',
      ],
      ['hello', 'Unclear short message without details.', 'other', 'needs_review'],
      ['Rates for Hamburg', null, null, 'new'],
    ] as const) {
      const [m] = await rawDb(db)
        .insert(schema.messages)
        .values({
          tenantId: t.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: `${subject}-${Date.now()}`,
          fromAddress: 'sana@bluewave.in',
          fromName: 'Sana Iyer',
          to: ['ops@gulfstar.test'],
          subject,
          bodyText: 'Hi team, any update on our boxes from Mumbai? Our customer is asking.',
          bodyHtmlSanitized:
            '<p>Hi team,</p><p>Any update on our boxes from <b>Mumbai</b>? Our customer is asking.</p>',
          summary,
          classification,
          status,
          processingError:
            status === 'new' ? 'Waiting for AI: the provider was unavailable, retry from /ops/jobs' : null,
          organizationId: org!.id,
          receivedAt: new Date(Date.now() - ids.length * 600_000),
        })
        .returning({ id: schema.messages.id });
      ids.push(m!.id);
    }
    await page.context().clearCookies();
    await signedIn(page, owner.email, '/app', password);
    await shot('mission-control-unsure');
    await page.goto('/app/inbox');
    await shot('inbox');
    await page.goto(`/app/inbox/${ids[0]}`);
    await shot('email');
  } finally {
    await db.close();
  }
});

test('record the M6 screens', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  const db = testDb();
  let approvalId: string;
  try {
    const [row] = await rawDb(db)
      .select({ id: schema.approvals.id })
      .from(schema.approvals)
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.approvals.tenantId))
      .where(and(eq(schema.tenants.slug, 'kanzara-cargo'), eq(schema.approvals.kind, 'resolve_mismatch')))
      .limit(1);
    approvalId = row!.id;
  } finally {
    await db.close();
  }
  await signedIn(page, DEMO.faisal, `/app/checks/${approvalId}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${DIR}m6-document-check-${width}.png`, fullPage: true });
});

test('record the M7 screens', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  await signedIn(page, DEMO.faisal, '/app/invoices');
  for (const [name, path] of [
    ['invoices', '/app/invoices'],
    ['invoices-ready', '/app/invoices?view=ready'],
  ] as const) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${DIR}m7-${name}-${width}.png`, fullPage: true });
  }
  // The duplicate flag in detail (its own screen on a phone).
  await page.goto('/app/invoices');
  await page
    .getByRole('link', { name: /Sino Bridge Logistics/ })
    .first()
    .click();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${DIR}m7-invoice-duplicate-${width}.png`, fullPage: true });
});

test('record the M8 screens', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  await signedIn(page, DEMO.khalid, '/app/reports');
  for (const [name, path] of [
    ['reports', '/app/reports'],
    ['reports-monthly', '/app/reports/2026-09'],
  ] as const) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${DIR}m8-${name}-${width}.png`, fullPage: true });
  }
  await page.context().clearCookies();
  await signedIn(page, DEMO.operator, '/ops/demo/whatsapp');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${DIR}m8-whatsapp-${width}.png`, fullPage: true });
  await page.goto('/ops');
  await page.screenshot({ path: `${DIR}m8-ops-overview-${width}.png` });
});

test('record the M9 screens', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  await signedIn(page, DEMO.khalid, '/app/settings/pricing');
  for (const [name, path] of [
    ['settings-pricing', '/app/settings/pricing'],
    ['settings-rate-sheets', '/app/settings/rate-sheets'],
    ['settings-local-charges', '/app/settings/local-charges'],
    ['quotes', '/app/quotes'],
    ['quotes-all', '/app/quotes/all'],
    ['quotes-new', '/app/quotes/new'],
  ] as const) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${DIR}m9-${name}-${width}.png`, fullPage: true });
  }
});

test('record the M9 quote detail', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  await signedIn(page, DEMO.khalid, '/app/quotes?view=all&q=Q-1194');
  // The row opens the decision; its quote number opens the quote.
  await page
    .locator('main:visible')
    .getByRole('link', { name: /Q-1194/ })
    .first()
    .click();
  await page.locator('main:visible').getByRole('link', { name: 'Q-1194' }).first().click();
  await page.waitForURL(/\/app\/quotes\/[0-9a-f-]{36}$/);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${DIR}m9-quote-detail-${width}.png`, fullPage: true });
});

test('record the M9 approval of Q-1194', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  await signedIn(page, DEMO.khalid, '/app/approvals');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${DIR}m9-approvals-${width}.png`, fullPage: true });
  await page.goto('/app/quotes');
  await page
    .locator('main:visible')
    .getByRole('link', { name: /Al Majid Trading/ })
    .first()
    .click();
  await page.waitForURL(/\/app\/approvals\/[0-9a-f-]{36}$/);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${DIR}m9-approval-q1194-${width}.png`, fullPage: true });
});

test('record the M10 screens', async ({ page }, info) => {
  test.skip(!process.env.RECORD_SCREENSHOTS, 'set RECORD_SCREENSHOTS=1 to record');
  const width = info.project.name;
  await signedIn(page, DEMO.khalid, '/app/quotes');
  for (const [name, path] of [
    ['quotes', '/app/quotes'],
    ['checkins', '/app/quotes/checkins'],
    ['customers', '/app/customers'],
  ] as const) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${DIR}m10-${name}-${width}.png`, fullPage: true });
  }
  await page.goto('/app/customers?q=horizon');
  await page
    .locator('main:visible')
    .getByRole('link', { name: /Horizon Foods/ })
    .first()
    .click();
  await page.waitForURL(/\/app\/customers\/[0-9a-f-]{36}$/);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${DIR}m10-customer-${width}.png`, fullPage: true });
});
