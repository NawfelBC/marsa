import AxeBuilder from '@axe-core/playwright';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { rawDb, schema } from '@marsa/db/admin';
import { expect, test, type Page } from '@playwright/test';
import { E2E_NOW } from './env';
import { signedIn, uniqueEmail } from './helpers';

// M11: the Cost Controller's findings on a shipment page and its billing approval, at 1440 and 390.
// Changes run in a company of their own; the demo is only read.

const main = (page: Page) => page.locator('main:visible');
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

const password = 'finance-password-123';
const DAY = 86_400_000;

/** A delivered shipment whose waiting time was never billed, as the Cost Controller left it. */
async function moneyCompany() {
  const db = testDb();
  try {
    const raw = rawDb(db);
    const t = await createTestTenant(db, { name: 'Dhow Logistics' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const now = Date.parse(E2E_NOW);
    const [org] = await raw
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Al Noor Trading LLC',
        nameNormalized: 'al noor trading',
        kind: 'customer',
      })
      .returning({ id: schema.organizations.id });
    const ref = `DHW-${Math.floor(Math.random() * 90_000) + 10_000}`;
    const [ship] = await raw
      .insert(schema.shipments)
      .values({
        tenantId: t.id,
        ref,
        mode: 'road',
        direction: 'import',
        stage: 'delivered',
        customerId: org!.id,
        ata: new Date(now - 8 * DAY),
      })
      .returning({ id: schema.shipments.id });
    await raw.insert(schema.shipmentFinancials).values({
      tenantId: t.id,
      shipmentId: ship!.id,
      currency: 'AED',
      costTotalMinor: 317_000,
      billedTotalMinor: 295_000,
      marginMinor: -22_000,
      markupPercent: -6.9,
      grossMarginPercent: -7.5,
      unbilledItems: [],
      computedAt: new Date(now - DAY),
    });
    const finding = {
      chargeCode: 'WAITING',
      description: 'Waiting time at port',
      amountMinor: 60_000,
      currency: 'AED',
    };
    await raw.insert(schema.checks).values({
      tenantId: t.id,
      kind: 'unbilled_cost',
      subjectType: 'shipment',
      subjectId: ship!.id,
      field: 'WAITING',
      result: 'warn',
      severity: 'warn',
      message: 'Waiting time at port is a cost on this shipment and was never billed',
      details: finding,
    });
    const payload = {
      shipmentId: ship!.id,
      customerId: org!.id,
      customerInvoiceId: null,
      chargeCode: 'WAITING',
      description: 'Waiting time at port',
      amountMinor: 60_000,
      currency: 'AED',
      costIds: [],
    };
    const [approval] = await raw
      .insert(schema.approvals)
      .values({
        tenantId: t.id,
        crewRoleKey: 'cost_controller',
        kind: 'bill_unbilled_cost',
        title: 'Bill AED 600 of waiting time at port to Al Noor Trading',
        summary: `AED 600 of waiting time at port is a real cost on ${ref}.`,
        priority: 'normal',
        status: 'pending',
        payload,
        originalPayload: payload,
        evidence: {
          shipmentRef: ref,
          costTotalMinor: 317_000,
          billedTotalMinor: 295_000,
          markupPercent: -6.9,
        },
        shipmentId: ship!.id,
        amountMinor: 60_000,
        currency: 'AED',
        requiredRole: 'staff',
        assignedDepartment: 'finance',
        idempotencyKey: `bill_unbilled_cost:${ship!.id}:WAITING`,
        traceId: crypto.randomUUID(),
      })
      .returning({ id: schema.approvals.id });
    const reminderPayload = {
      customerId: org!.id,
      invoiceIds: [crypto.randomUUID()],
      cadenceStep: 2,
      message: {
        channel: 'email',
        to: [{ email: 'accounts@alnoor.example', name: 'Accounts', contactId: null }],
        cc: [],
        subject: 'Al Noor Trading: overdue invoices',
        body: 'Dear Accounts,\n\nKCS-INV-27101 (AED 12,400.00) is now 14 days overdue.\n\nReema Haddad',
        language: 'en',
        attachments: [],
        fromMailboxId: null,
        inReplyToMessageId: null,
      },
    };
    const [reminder] = await raw
      .insert(schema.approvals)
      .values({
        tenantId: t.id,
        crewRoleKey: 'credit_controller',
        kind: 'send_payment_reminder',
        title: 'Firm payment reminder to Al Noor Trading: AED 12,400.00 overdue',
        summary: '1 invoice overdue, the oldest by 14 days',
        priority: 'normal',
        status: 'pending',
        payload: reminderPayload,
        originalPayload: reminderPayload,
        evidence: {
          step: 'firm',
          invoices: [
            {
              number: 'KCS-INV-27101',
              dueDate: '2026-10-13',
              daysOverdue: 14,
              balanceMinor: 1_240_000,
              currency: 'AED',
            },
          ],
          overCreditLimit: true,
        },
        organizationId: org!.id,
        amountMinor: 1_240_000,
        currency: 'AED',
        requiredRole: 'staff',
        assignedDepartment: 'finance',
        idempotencyKey: `send_payment_reminder:${org!.id}:2:e2e`,
        traceId: crypto.randomUUID(),
      })
      .returning({ id: schema.approvals.id });
    return { owner: owner.email, ref, approval: approval!.id, reminder: reminder!.id };
  } finally {
    await db.close();
  }
}

test.describe('Cost Controller (M11)', () => {
  test('the shipment page shows the unbilled cost, its billing and "Check money now"', async ({ page }) => {
    const c = await moneyCompany();
    await signedIn(page, c.owner, `/app/shipments/${c.ref}`, password);
    const m = main(page);
    const findings = m.getByRole('list', { name: 'Money findings' });
    await expect(findings).toContainText('Waiting time at port: AED 600 never billed');
    await findings.getByRole('link', { name: 'Review billing' }).click();
    await expect(page).toHaveURL(new RegExp(c.approval));
    const detail = main(page);
    await expect(detail).toContainText('Bill AED 600 of waiting time at port to Al Noor Trading');
    await expect(detail.getByText('To bill')).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Approve & bill' }).first()).toBeVisible();

    await page.goto(`/app/shipments/${c.ref}`);
    const check = main(page).getByRole('button', { name: 'Check money now' });
    await check.click();
    await expect(main(page).getByRole('status')).toContainText('The Cost Controller is looking');
    await noSideScroll(page);
    await axe(page);
  });

  test('a payment reminder shows the invoices it covers', async ({ page }) => {
    const c = await moneyCompany();
    await signedIn(page, c.owner, `/app/approvals/${c.reminder}`, password);
    const m = main(page);
    await expect(m).toContainText('Firm payment reminder to Al Noor Trading: AED 12,400.00 overdue');
    const table = m.getByRole('table', { name: 'Overdue invoices in this reminder' });
    await expect(table.getByRole('row').nth(1)).toContainText('KCS-INV-27101');
    await expect(table.getByRole('row').nth(1)).toContainText('AED 12,400.00');
    await expect(m).toContainText('The account is over its credit limit.');
    await noSideScroll(page);
    await axe(page);
  });
});
