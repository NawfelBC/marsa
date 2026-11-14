import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { approvalsRepo, forTenant, inboxRepo, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// The live demo inbox (B280): an email stored while Live › Incoming is open appears as a card without a
// reload, then the Inbox list takes in the next one by itself; the operator opens the demo inbox to
// guests, is refused a free-mail domain, saves extra senders and closes it. Both widths.

const password = 'live-inbox-password-1';
const SCREENSHOTS = new URL('../../../docs/screenshots/', import.meta.url).pathname;
const main = (page: Page) => page.locator('main:visible');

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function seriousAxe(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
}

async function company() {
  const db = testDb();
  const t = await createTestTenant(db, { name: 'Incoming Freight', package: 'growth' });
  const email = uniqueEmail('owner');
  await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Mona Test' });
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'quotes@' })
    .returning({ id: schema.connections.id });
  const scope = forTenant(db, systemContext(t.id, randomUUID()));
  const store = (subject: string, from = 'Layla Haddad') =>
    inboxRepo.storeInbound(scope, {
      connectionId: conn!.id,
      mailboxId: null,
      channel: 'email',
      externalId: randomUUID(),
      internetMessageId: `<${randomUUID()}@gmail.com>`,
      threadExternalId: null,
      fromAddress: 'layla.haddad@gmail.com',
      fromName: from,
      to: ['demo@usemarsa.com'],
      cc: [],
      subject,
      bodyText: 'Could you quote 2 pallets from Jebel Ali to Riyadh?',
      bodyHtmlSanitized: null,
      receivedAt: new Date(),
      headers: {},
      rawStorageKey: null,
    });
  return { db, tenantId: t.id, email, store };
}

test('Live › Incoming shows an email the moment it is stored, with its path, without a reload', async ({
  page,
}, info) => {
  const c = await company();
  try {
    await signedIn(page, c.email, '/app/live?view=incoming', password);
    const list = main(page).getByRole('region', { name: 'Incoming emails and messages' });
    await expect(list).toContainText('Nothing has arrived today yet');
    // The stream is open before the email arrives.
    await page.waitForTimeout(1500);
    await c.store('Quote please: 2 pallets Jebel Ali to Riyadh');
    const card = list.getByRole('article').filter({ hasText: 'Quote please: 2 pallets Jebel Ali to Riyadh' });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText('Layla Haddad');
    await expect(card).toContainText('Stored');
    await expect(card).toContainText('Waiting to be read');
    await expect(card).toContainText('just now');
    await c.store('Rate request DXB to New York JFK, 750 kg', 'Omar Rahimi');
    await expect(list.getByRole('article')).toHaveCount(2, { timeout: 15_000 });
    // After the arrival highlight (1.6 s).
    await page.waitForTimeout(2_000);
    await page.screenshot({ path: `${SCREENSHOTS}b280-incoming-${info.project.name}.png` });
    await expect(main(page).getByRole('link', { name: 'Incoming' })).toHaveAttribute('aria-current', /.+/);
    await noSideScroll(page);
    expect(await seriousAxe(page)).toEqual([]);
  } finally {
    await c.db.close();
  }
});

test('the Inbox list takes in a new email by itself', async ({ page }) => {
  const c = await company();
  try {
    await c.store('First request: 1x40HC Shanghai to Jebel Ali');
    await signedIn(page, c.email, '/app/inbox', password);
    await expect(main(page)).toContainText('First request: 1x40HC Shanghai to Jebel Ali');
    await page.waitForTimeout(1500);
    await c.store('Second request: LCL 3 cbm to Karachi', 'Imran Saleem');
    await expect(main(page)).toContainText('Second request: LCL 3 cbm to Karachi', { timeout: 15_000 });
    await noSideScroll(page);
  } finally {
    await c.db.close();
  }
});

test('the operator opens the demo inbox to guests, keeps extra senders and closes it', async ({
  page,
}, info) => {
  const db = testDb();
  try {
    await signedIn(page, DEMO.operator, '/ops/demo');
    const section = main(page).getByRole('region', { name: 'Live demo inbox' });
    await expect(section).toContainText('Allowed senders only');
    await section.getByRole('button', { name: 'Open the demo inbox' }).click();
    await expect(section).toContainText(/Open until \d\d:\d\d/);
    await expect(section).toContainText('demo@usemarsa.com is open to guests');
    await expect(section).toContainText('Guests this hour: 0 of 30');
    // The E2E server has no shared mailbox: it says so instead of claiming to read one.
    await expect(section).toContainText('this server reads no mailbox');

    const senders = section.getByRole('textbox', { name: /Always allowed/ });
    await senders.fill('gmail.com');
    await section.getByRole('button', { name: 'Save senders' }).click();
    await expect(section.getByRole('alert')).toContainText('gmail.com is a free-mail domain');
    await senders.fill('Ali@GulfLine.ae, @kanoo-demo.ae');
    await section.getByRole('button', { name: 'Save senders' }).click();
    await expect(section.getByRole('status').filter({ hasText: 'Saved' })).toHaveText(
      'Saved 2 extra senders.',
    );
    await page.reload();
    await expect(section.getByRole('textbox', { name: /Always allowed/ })).toHaveValue(
      'ali@gulfline.ae\n@kanoo-demo.ae',
    );
    await noSideScroll(page);
    expect(await seriousAxe(page)).toEqual([]);
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({ path: `${SCREENSHOTS}b280-demo-inbox-${info.project.name}.png` });

    await section.getByRole('button', { name: 'Close now' }).click();
    await expect(section).toContainText('Allowed senders only');
  } finally {
    await rawDb(db).delete(schema.demoInboxes).where(eq(schema.demoInboxes.alias, 'demo@usemarsa.com'));
    await db.close();
  }
});

test('an emailed rate sheet shows its lanes by name, each truck type and a defaulted end date (B282)', async ({
  page,
}) => {
  const c = await company();
  try {
    const [file] = await rawDb(c.db)
      .insert(schema.files)
      .values({
        tenantId: c.tenantId,
        storageKey: `e2e/${randomUUID()}.xlsx`,
        filename: 'Oman trucking.xlsx',
        mimeType: 'application/octet-stream',
        sizeBytes: 1,
        sha256: randomUUID(),
        source: 'email_attachment',
      })
      .returning({ id: schema.files.id });
    const rate = (service: string, priceMinor: number) => ({
      originCode: 'AEJEA',
      destinationCode: 'OMSLL',
      viaCode: null,
      carrierName: null,
      service,
      routing: null,
      transitDays: 3,
      unit: 'per_shipment',
      breaks: [{ minQty: 0, priceMinor }],
      minChargeMinor: null,
      currency: 'AED',
      surcharges: [],
      validFrom: '2026-11-12',
      validTo: '2027-01-11',
    });
    const { id } = await approvalsRepo.createApproval(
      forTenant(c.db, systemContext(c.tenantId, randomUUID(), 'pricing_officer')),
      {
        crewRoleKey: 'pricing_officer',
        kind: 'import_rate_sheet',
        title: 'Import this rate sheet? Oman trucking.xlsx',
        summary: 'From Hamad: 2 rates on 1 lane (Road), valid until 2027-01-11',
        payload: {
          messageId: randomUUID(),
          fileId: file!.id,
          filename: 'Oman trucking.xlsx',
          sheets: [
            {
              name: 'Oman trucking',
              mode: 'road',
              currency: 'AED',
              validFrom: '2026-11-12',
              validTo: '2027-01-11',
              lanes: 1,
              validToDefaulted: true,
              rates: [rate('40ft flatbed', 520_000), rate('40ft curtain-sider', 560_000)],
            },
          ],
        },
        evidence: { emailedSheet: { readBy: 'ai', skipped: {}, truncated: 0 } },
        subjectType: 'file',
        subjectId: file!.id,
        idempotencyKey: randomUUID(),
      },
      { rules: DEFAULT_RULES, now: new Date() },
    );
    await signedIn(page, c.email, `/app/approvals/${id}`, password);
    const m = main(page);
    await expect(m).toContainText('Jebel Ali → Salalah');
    await expect(m).toContainText('40ft flatbed');
    await expect(m).toContainText('40ft curtain-sider');
    await expect(m).toContainText('AED 5,600 / shipment');
    await expect(m).toContainText('The sheet gives no end date');
    await noSideScroll(page);
    expect(await seriousAxe(page)).toEqual([]);
  } finally {
    await c.db.close();
  }
});
