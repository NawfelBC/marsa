import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { approvalsRepo, forTenant, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// Email forwarding for pilots (B102): Settings › Email, and an approved email of a forwarding client
// is "Ready to send from your mailbox" instead of sent. On a company of its own; both widths.

const password = 'forwarding-password-1';
const main = (page: Page) => page.locator('main:visible');

async function pilot(withMessage = false) {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Pilot Freight', package: 'core' });
    const email = uniqueEmail('owner');
    await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Khalid Test' });
    const alias = `p${randomUUID().slice(0, 8)}@usemarsa.com`;
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({
        tenantId: t.id,
        kind: 'forwarding',
        status: 'connected',
        displayName: 'Email forwarding',
        config: {
          address: alias,
          allowedSenderDomains: ['pilotfreight.ae'],
          allowedSenderAddresses: ['owner@gmail.com'],
        },
      })
      .returning({ id: schema.connections.id });
    if (withMessage)
      await rawDb(db)
        .insert(schema.messages)
        .values({
          tenantId: t.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: `fwd:${randomUUID()}`,
          fromAddress: 'hassan@almajid.test',
          fromName: 'Hassan Al Majid',
          subject: 'RFQ 480 kg DXB-FRA',
          forwardedByAddress: 'imran@pilotfreight.ae',
          forwardedByName: 'Imran Qureshi',
          receivedAt: new Date(),
        });
    return { db, tenantId: t.id, email, alias };
  } catch (e) {
    await db.close();
    throw e;
  }
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('Settings › Email shows the forwarding address, who may forward, the last email and the instruction', async ({
  page,
}) => {
  const p = await pilot(true);
  try {
    await signedIn(page, p.email, '/app/settings/email', password);
    const address = main(page).getByRole('region', { name: 'Your forwarding address' });
    await expect(address).toContainText(p.alias);
    await expect(address.getByTestId('forwarding-instruction')).toHaveText(
      `Forward quote requests, shipping documents and supplier invoices to ${p.alias}, with their attachments. Marsa files them on the right shipment within a few minutes.`,
    );
    const senders = main(page).getByRole('list', { name: 'Allowed senders' });
    await expect(senders).toContainText('Anyone @pilotfreight.ae');
    await expect(senders).toContainText('owner@gmail.com');
    // Read-only for the client: no field to change them here.
    await expect(
      main(page).getByRole('region', { name: 'Who may forward' }).getByRole('textbox'),
    ).toHaveCount(0);
    const last = main(page).getByRole('region', { name: 'Last email received' });
    await expect(last).toContainText('RFQ 480 kg DXB-FRA');
    await expect(last).toContainText('Forwarded by Imran Qureshi · sender not verified');
    await noSideScroll(page);
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  } finally {
    await p.db.close();
  }
});

test('a forwarding client sees its mail as connected on Connections and on the setup checklist', async ({
  page,
}) => {
  const p = await pilot();
  try {
    await signedIn(page, p.email, '/app/settings/connections', password);
    const cards = main(page).getByRole('region', { name: 'What is connected' });
    await expect(cards).toContainText('Email forwarding');
    await expect(cards.getByRole('link', { name: p.alias })).toHaveAttribute('href', '/app/settings/email');
    const mailboxes = main(page).getByRole('region', { name: 'Mailboxes' });
    await expect(mailboxes).toContainText(`when your team forwards it to ${p.alias}`);
    // E2E has no Microsoft app: no disabled "Connect Microsoft 365" in its place.
    await expect(mailboxes.getByRole('button', { name: /Microsoft 365/ })).toHaveCount(0);
    await noSideScroll(page);

    await page.goto('/app/settings/setup');
    const checklist = main(page).getByRole('list', { name: 'Onboarding steps' });
    await expect(checklist).toContainText('1 mail connection connected');
  } finally {
    await p.db.close();
  }
});

test('a client without forwarding is pointed to Connections', async ({ page }) => {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Connected Freight', package: 'core' });
    const email = uniqueEmail('owner');
    await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Owner' });
    await signedIn(page, email, '/app/settings/email', password);
    await expect(main(page)).toContainText('Your mailboxes are connected directly');
  } finally {
    await db.close();
  }
});

test('an approved email is ready to send from your mailbox: copy, open in the email app, mark as sent', async ({
  page,
}) => {
  const p = await pilot();
  try {
    const { id } = await approvalsRepo.createApproval(
      forTenant(p.db, systemContext(p.tenantId, randomUUID(), 'operations_coordinator')),
      {
        crewRoleKey: 'operations_coordinator',
        kind: 'send_email',
        title: 'Reply to Bluewave about KCS-90001',
        summary: 'Bluewave Textiles · KCS-90001',
        payload: {
          message: {
            channel: 'email',
            to: [{ email: 'sana@bluewave-logistics.in', name: 'Sana Iyer' }],
            subject: 'Documents for KCS-90001',
            body: 'Hi Sana, could you send the packing list today?',
          },
        },
        idempotencyKey: randomUUID(),
      },
      { rules: DEFAULT_RULES, now: new Date() },
    );
    await signedIn(page, p.email, `/app/approvals/${id}`, password);
    await expect(main(page)).toContainText('approving does not send this');
    await main(page).getByRole('button', { name: 'Approve', exact: true }).click();

    await expect(main(page).getByText('Ready to send from your mailbox').first()).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/app/approvals/${id}`));
    const open = main(page).getByRole('link', { name: 'Open in email app' });
    const href = await open.getAttribute('href');
    expect(href).toMatch(/^mailto:sana%40bluewave-logistics\.in\?/);
    expect(decodeURIComponent(href!)).toContain('subject=Documents for KCS-90001');
    expect(decodeURIComponent(href!)).toContain('body=Hi Sana, could you send the packing list today?');
    await expect(main(page).getByRole('button', { name: 'Copy text' })).toBeVisible();
    await noSideScroll(page);

    await main(page).getByRole('button', { name: 'Mark as sent' }).click();
    await expect(
      main(page)
        .getByText(/Sent from your mailbox/)
        .first(),
    ).toBeVisible();
    // Nothing left through Marsa.
    const sent = await rawDb(p.db)
      .select()
      .from(schema.outboundMessages)
      .where(eq(schema.outboundMessages.approvalId, id));
    expect(sent).toEqual([]);
    const [audit] = await rawDb(p.db).select().from(schema.auditLog).where(eq(schema.auditLog.subjectId, id));
    expect(audit).toBeTruthy();
  } finally {
    await p.db.close();
  }
});

test('an operator viewing as the user confirms before marking an email sent (B125)', async ({
  page,
}, testInfo) => {
  // The ready-to-send form at 390 is covered above; impersonating is an operator desk task.
  test.skip(testInfo.project.name !== 'desktop', 'one run is enough');
  const p = await pilot();
  try {
    const scope = forTenant(p.db, systemContext(p.tenantId, randomUUID(), 'operations_coordinator'));
    const { id } = await approvalsRepo.createApproval(
      scope,
      {
        crewRoleKey: 'operations_coordinator',
        kind: 'send_email',
        title: 'Reply to Bluewave about KCS-90002',
        summary: 'Bluewave Textiles · KCS-90002',
        payload: {
          message: {
            channel: 'email',
            to: [{ email: 'sana@bluewave-logistics.in', name: 'Sana Iyer' }],
            subject: 'Documents for KCS-90002',
            body: 'Hi Sana, the packing list please.',
          },
        },
        idempotencyKey: randomUUID(),
      },
      { rules: DEFAULT_RULES, now: new Date() },
    );
    await signedIn(page, DEMO.operator);
    await page.goto(`/ops/tenants/${p.tenantId}`);
    await page
      .getByRole('row')
      .filter({ hasText: 'Khalid Test' })
      .getByRole('button', { name: /^View as/ })
      .click();
    await expect(page.getByRole('region', { name: 'Operator view' })).toContainText('Khalid Test');
    await page.goto(`/app/approvals/${id}`);
    await main(page).getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: /^Approve as Khalid Test/ }).click();
    await expect(main(page).getByText('Ready to send from your mailbox').first()).toBeVisible();

    const confirm = main(page).getByRole('checkbox', { name: 'I am sending as Khalid Test' });
    await expect(confirm).toBeVisible();
    await confirm.check();
    await main(page).getByRole('button', { name: 'Mark as sent' }).click();
    await expect(
      main(page)
        .getByText(/Sent from your mailbox/)
        .first(),
    ).toBeVisible();
  } finally {
    await p.db.close();
  }
});
