import { randomUUID } from 'node:crypto';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { DEMO_RATE_MEMORY, DEMO_TENANT } from '@marsa/fixtures';
import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { confirmDialog, DEMO, signedIn, uniqueEmail } from './helpers';

// Rate memory (M14): Rates › Rate memory at 1440 and 390 in both themes on the seeded demo (39 prices from
// its past emails), confirming and dismissing on a company of its own, the approval of a quote priced from
// memory (Approve waits for "I confirm this rate"), and the /ops section with imports and the shadow run.

const main = (page: Page) => page.locator('main:visible');
const SCREENSHOTS = new URL('../../../docs/screenshots/', import.meta.url).pathname;

/** The committed record of a new screen (RECORD_SCREENSHOTS=1), else the test's own output. */
async function record(page: Page, name: string, testInfo: { outputPath: (n: string) => string }) {
  const path = process.env.RECORD_SCREENSHOTS ? `${SCREENSHOTS}${name}` : testInfo.outputPath(name);
  await page.screenshot({ path, fullPage: true });
}

async function theme(page: Page, value: 'light' | 'dark', baseURL: string | undefined) {
  await page.context().addCookies([{ name: 'marsa-theme', value, url: baseURL! }]);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 390] as const) {
    test(`Rates › Rate memory at ${width} in ${scheme}`, async ({ page, baseURL }, testInfo) => {
      // Each width runs in its own project (desktop 1440, mobile 390).
      test.skip(
        testInfo.project.name !== (width === 1440 ? 'desktop' : 'mobile'),
        'the other project covers it',
      );
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await theme(page, scheme, baseURL);
      await signedIn(page, DEMO.khalid, '/app/settings/rate-sheets?tab=memory');
      const m = main(page);
      await expect(m.getByRole('link', { name: 'Rate memory' })).toHaveAttribute('aria-current', 'page');
      await expect(m).toContainText(`${DEMO_RATE_MEMORY.length} rates observed · 0 confirmed · last import`);
      // The Q-1197 lane's partner rate, with the email it came from.
      const list = width === 1440 ? m.locator('.only-desktop') : m.locator('.only-mobile');
      await expect(list).toBeVisible();
      await expect(list).toContainText('Pearl River Pacific Logistics');
      await expect(list).toContainText('USD 2,960/40HC');
      const source = list.getByRole('link', { name: 'Partner reply' }).first();
      await expect(source).toHaveAttribute('href', /^\/app\/inbox\/[0-9a-f-]{36}\?evidence=[0-9a-f-]{36}$/);
      // Low-confidence prices are shown and flagged, never used.
      await expect(list.getByText('Low confidence').first()).toBeVisible();
      // At 1440 every column, Confirm and Dismiss included, fits without scrolling the table sideways.
      if (width === 1440) {
        const box = list.locator('.tbl-wrap');
        expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        await expect(list.getByRole('button', { name: 'Confirm' }).first()).toBeInViewport();
      }
      // No sideways scroll on a phone.
      if (width === 390) {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      }
      await record(page, `m14-rate-memory-${width === 1440 ? 'desktop' : 'mobile'}-${scheme}.png`, testInfo);
    });
  }
}

test('search narrows rate memory, and the source opens the email with the evidence marked', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the table is the desktop layout');
  await signedIn(page, DEMO.khalid, '/app/settings/rate-sheets?tab=memory');
  const m = main(page);
  await m.getByRole('searchbox', { name: 'Search rate memory' }).fill('Khor Fakkan');
  await m.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/q=Khor\+Fakkan/);
  const table = m.locator('.only-desktop');
  await expect(table.getByRole('row')).toHaveCount(
    1 + DEMO_RATE_MEMORY.filter((o) => o.destination[0] === 'AEKLF').length,
  );
  const row = table.getByRole('row', { name: /Pearl River Pacific Logistics/ }).filter({ hasText: '2,960' });
  await row.getByRole('link', { name: 'Partner reply' }).click();
  await expect(page).toHaveURL(/\/app\/inbox\/.+\?evidence=/);
  const email = main(page);
  await expect(email.getByText('A past email, read for rate memory only')).toBeVisible();
  await expect(email.locator('mark', { hasText: 'USD 2,960 per 40HC' })).toBeVisible();
});

const password = 'rate-memory-password-1';

async function company() {
  const db = testDb();
  const t = await createTestTenant(db, { name: 'Memory Freight' });
  const email = uniqueEmail('owner');
  await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Owner Test' });
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'mail_import', status: 'connected', displayName: 'Imported past emails' })
    .returning({ id: schema.connections.id });
  const [msg] = await rawDb(db)
    .insert(schema.messages)
    .values({
      tenantId: t.id,
      channel: 'email',
      direction: 'inbound',
      connectionId: conn!.id,
      externalId: `upload:${randomUUID()}`,
      fromAddress: 'rates@partner.example',
      fromName: 'Partner Co',
      subject: 'RE: rates Shanghai - Jebel Ali',
      bodyText: 'Our rate is USD 2,840 per 40HC, valid until 2026-11-30.',
      receivedAt: new Date('2026-10-20T06:00:00Z'),
      status: 'processed',
      source: 'upload',
    })
    .returning({ id: schema.messages.id });
  const observation = (price: number) => ({
    tenantId: t.id,
    kind: 'bought' as const,
    mode: 'sea_fcl' as const,
    originCode: 'CNSHA',
    originText: 'Shanghai',
    destinationCode: 'AEJEA',
    destinationText: 'Jebel Ali',
    unit: 'per_40hc' as const,
    equipment: '40HC',
    priceMinor: price,
    currency: 'USD',
    validTo: '2026-11-30',
    observedAt: new Date('2026-10-20T06:00:00Z'),
    sourceMessageId: msg!.id,
    sourceKind: 'partner_reply' as const,
    confidence: 0.92,
    evidence: {
      fields: { price: { quote: 'USD 2,840 per 40HC', confidence: 0.95 } },
      partyName: 'Partner Co',
    },
    dedupeKey: randomUUID(),
  });
  await rawDb(db)
    .insert(schema.rateObservations)
    .values([observation(284_000), observation(299_000)]);
  return { db, tenantId: t.id, email };
}

test('confirm adds the price to "Rate memory (confirmed)"; dismiss sets it aside', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the table is the desktop layout');
  const c = await company();
  try {
    await signedIn(page, c.email, '/app/settings/rate-sheets?tab=memory', password);
    const table = main(page).locator('.only-desktop');
    await table.getByRole('row', { name: /2,840/ }).getByRole('button', { name: 'Confirm' }).click();
    await expect(main(page).getByRole('status').filter({ hasText: '1 rate confirmed' })).toBeVisible();
    await expect(table.getByRole('row', { name: /2,840/ })).toContainText('Confirmed');
    await table.getByRole('row', { name: /2,990/ }).getByRole('button', { name: 'Dismiss' }).click();
    await expect(table.getByRole('row', { name: /2,990/ })).toContainText('Dismissed');
    await page.goto('/app/settings/rate-sheets');
    await expect(main(page).getByText('Rate memory (confirmed)')).toBeVisible();
    const rates = await rawDb(c.db).select().from(schema.rates).where(eq(schema.rates.tenantId, c.tenantId));
    expect(rates.map((r) => [r.originCode, r.destinationCode, r.currency, r.validTo])).toEqual([
      ['CNSHA', 'AEJEA', 'USD', '2026-11-30'],
    ]);
  } finally {
    await c.db.close();
  }
});

test('a quote priced from rate memory: banner, and Approve waits for "I confirm this rate"', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the desktop decision bar');
  const c = await company();
  try {
    // "Ask partners for fresh rates" hands over to the Procurement Officer.
    await rawDb(c.db)
      .insert(schema.tenantCrew)
      .values({ tenantId: c.tenantId, roleKey: 'procurement_officer', enabled: true, mode: 'normal' })
      .onConflictDoUpdate({
        target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
        set: { mode: 'normal' },
      });
    const [obs] = await rawDb(c.db)
      .select({ id: schema.rateObservations.id })
      .from(schema.rateObservations)
      .where(eq(schema.rateObservations.tenantId, c.tenantId))
      .limit(1);
    const [quote] = await rawDb(c.db)
      .insert(schema.quotes)
      .values({
        tenantId: c.tenantId,
        number: 'Q-9001',
        status: 'pending_approval',
        mode: 'sea_fcl',
        originCode: 'CNSHA',
        destinationCode: 'AEJEA',
        currency: 'AED',
      } as never)
      .returning({ id: schema.quotes.id });
    const payload = {
      quoteId: quote!.id,
      recommendedOptionId: null,
      belowMarginFloor: false,
      rateMemory: { observationId: obs!.id },
      message: {
        channel: 'email',
        to: [{ email: 'buyer@customer.example', name: 'Buyer' }],
        cc: [],
        subject: 'Re: Rate request | Q-9001',
        body: 'Dear Buyer,\n\nOur price: AED 11,890 all-in.\n\nRegards',
      },
    };
    const [approval] = await rawDb(c.db)
      .insert(schema.approvals)
      .values({
        tenantId: c.tenantId,
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Quote ready: Sea FCL SHA → JEA',
        payload,
        originalPayload: payload,
        evidence: {
          rateMemory: {
            observationId: obs!.id,
            banner:
              'Price from rate memory: Partner Co, 20 Oct, valid to 30 Nov. Confirm it is still valid before sending',
          },
        },
        subjectType: 'quote',
        subjectId: quote!.id,
        amountMinor: 1_189_000,
        currency: 'AED',
        assignedDepartment: 'sales',
        idempotencyKey: randomUUID(),
        traceId: randomUUID(),
      } as never)
      .returning({ id: schema.approvals.id });
    await signedIn(page, c.email, `/app/approvals/${approval!.id}`, password);
    const banner = main(page).getByRole('status').filter({ hasText: 'Price from rate memory' });
    await expect(banner).toContainText('Partner Co, 20 Oct, valid to 30 Nov');
    const approve = page.locator('#approval-approve');
    await expect(approve).toBeDisabled();
    await record(page, `m14-approval-rate-memory-${testInfo.project.name}.png`, testInfo);
    await banner.getByRole('checkbox', { name: 'I confirm this rate' }).check();
    await expect(approve).toBeEnabled();
    // Asked once, the button gives way to what happens next.
    await banner.getByRole('button', { name: 'Ask partners for fresh rates' }).click();
    await expect(
      banner.getByRole('status').filter({ hasText: 'The Procurement Officer is drafting' }),
    ).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Ask partners for fresh rates' })).toHaveCount(0);
    // "Wrong rate" is offered only here.
    await page.locator('button:visible', { hasText: 'Reject' }).first().click();
    await expect(page.getByRole('radio', { name: /Wrong rate/ })).toBeVisible();
  } finally {
    await c.db.close();
  }
});

test('/ops: past emails, re-run extraction and the shadow run', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the console is a desktop screen');
  const db = testDb();
  const [tenant] = await rawDb(db)
    .select({ id: schema.tenants.id })
    .from(schema.tenants)
    .where(eq(schema.tenants.slug, DEMO_TENANT.slug));
  await db.close();
  await signedIn(page, DEMO.operator, `/ops/tenants/${tenant!.id}`);
  const section = page.getByRole('region', { name: 'Past emails and rate memory' });
  await expect(section).toContainText(`${DEMO_RATE_MEMORY.length} rates observed`);
  const imports = section.getByRole('table', { name: 'Imports' });
  await expect(imports).toContainText('kanzara-cargo-90d.zip');
  // Every seeded email is read for prices: the import is done.
  await expect(imports.getByRole('row', { name: /kanzara-cargo-90d\.zip/ })).toContainText('Done');
  await expect(section.getByRole('button', { name: 'Re-run extraction' })).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await record(page, `m14-ops-past-emails-${testInfo.project.name}.png`, testInfo);
  await section.getByRole('button', { name: 'Shadow run' }).click();
  await confirmDialog(page, 'Shadow run');
  await expect(section.getByText('Shadow run started')).toBeVisible();
  // One at a time: until its report is ready, a second run (and a re-extraction) waits, and says why.
  await page.reload();
  const shadow = section.getByRole('button', { name: 'Shadow run' });
  const report = section.getByRole('link', { name: /^Shadow run \d{4}-\d{2}-\d{2}\.pdf$/ });
  if ((await report.count()) === 0) {
    await expect(shadow).toBeDisabled();
    await expect(section.getByRole('button', { name: 'Re-run extraction' })).toBeDisabled();
    await expect(section.getByText(/^A shadow run is in progress \(started /)).toBeVisible();
  }
});

/** A small .mbox of past emails (one partner rate, one sent quote), as Gmail Takeout or readpst gives it. */
function mbox(): Buffer {
  const email = (from: string, labels: string, subject: string, body: string, day: number) =>
    [
      `From ${from} Mon Oct ${day} 08:00:00 2026`,
      `X-Gmail-Labels: ${labels}`,
      `Message-ID: <${randomUUID()}@e2e.example>`,
      `Date: Mon, ${day} Oct 2026 08:00:00 +0400`,
      `From: ${from}`,
      'To: ops@e2e-forwarder.example',
      `Subject: ${subject}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      body,
      '',
    ].join('\n');
  return Buffer.from(
    email('rates@sino.example', 'Inbox', 'RE: rates SHA-JEA', 'USD 2,840 per 40HC, valid to 31 Oct.', 12) +
      email('ops@e2e-forwarder.example', 'Sent', 'Quote SHA-JEA', 'Our offer: USD 3,250 per 40HC.', 13),
  );
}

test('/ops: an export uploaded for a new company, read to the end before the shadow run', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the console is a desktop screen');
  const db = testDb();
  const tenant = await createTestTenant(db, { name: `Import E2E ${randomUUID().slice(0, 6)}` });
  await db.close();
  await signedIn(page, DEMO.operator, `/ops/tenants/${tenant.id}`);
  const section = page.getByRole('region', { name: 'Past emails and rate memory' });
  const shadow = section.getByRole('button', { name: 'Shadow run' });
  // Nothing imported yet: the shadow run and the re-run wait, and the page says why.
  await expect(shadow).toBeDisabled();
  await expect(section.getByRole('button', { name: 'Re-run extraction' })).toBeDisabled();
  await expect(section.getByText('Import past emails first.')).toBeVisible();
  const importButton = section.getByRole('button', { name: 'Import past emails' });
  await expect(importButton).toBeDisabled();

  // The steps read top to bottom: the upload, then the imports, then the shadow run.
  await section.locator('input[type="file"]').setInputFiles({
    name: 'past-emails.mbox',
    mimeType: 'application/mbox',
    buffer: mbox(),
  });
  await expect(section.getByText('past-emails.mbox')).toBeVisible();
  await importButton.click();
  await expect(section.getByRole('status')).toContainText('Uploaded.');
  const row = section.getByRole('table', { name: 'Imports' }).getByRole('row', { name: /past-emails\.mbox/ });
  await expect(row).toContainText(/Reading emails|Reading prices · \d+ of 2|Done/);
  const top = async (l: ReturnType<typeof section.locator>) => (await l.boundingBox())!.y;
  expect(await top(importButton)).toBeLessThan(await top(row));
  expect(await top(row)).toBeLessThan(await top(shadow));

  // The shadow run opens only once every email is read. Reading to the end is the worker's (its
  // integration test): the E2E worker starts before global setup recreates the queue schema.
  if ((await row.innerText()).includes('Done')) await expect(shadow).toBeEnabled();
  else {
    await expect(shadow).toBeDisabled();
    await expect(
      section.getByText('Wait until the import is done: prices are still being read.'),
    ).toBeVisible();
  }
});

test('/ops: the company’s own email domains, saved before an export without Sent Items (B229)', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the console is a desktop screen');
  const db = testDb();
  const tenant = await createTestTenant(db, { name: `Domains E2E ${randomUUID().slice(0, 6)}` });
  await db.close();
  await signedIn(page, DEMO.operator, `/ops/tenants/${tenant.id}`);
  const section = page.getByRole('region', { name: 'Past emails and rate memory' });
  const field = section.getByLabel('Company email domains');
  const save = section.getByRole('button', { name: 'Save domains' });
  // Free mail is refused: every Gmail sender would count as the company's.
  await field.fill('royalcargo.example, gmail.com');
  await save.click();
  await expect(section.getByText(/free-mail domain/)).toBeVisible();
  await field.fill('RoyalCargo.example, @royal-uae.example');
  await save.click();
  await expect(section.getByText('Saved: royalcargo.example, royal-uae.example.')).toBeVisible();
  await page.reload();
  await expect(section.getByLabel('Company email domains')).toHaveValue(
    'royalcargo.example, royal-uae.example',
  );
});

test('Settings › Connections: the export is chosen in the drop area before it can be imported', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one width is enough for the form');
  await signedIn(page, DEMO.khalid, '/app/settings/connections#import');
  const form = page.locator('form.imp-upload');
  await expect(form).toContainText('Drop the export here or choose a file');
  await expect(form.getByRole('button', { name: 'Import past emails' })).toBeDisabled();
  await form.locator('input[type="file"]').setInputFiles({
    name: 'past-emails.mbox',
    mimeType: 'application/mbox',
    buffer: mbox(),
  });
  await expect(form).toContainText('past-emails.mbox');
  await expect(form.getByRole('button', { name: 'Import past emails' })).toBeEnabled();
});
