import { randomUUID } from 'node:crypto';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { eq, inArray } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { confirmDialog, signedIn, uniqueEmail } from './helpers';

// Batch editing (02 §2.5.3): an invoice taken out of the day's batch waits for the next one; with
// "Approve several chases at once" on, routine chases are approved together, each on its own record.

const password = 'approvals-batch-password-1';
const main = (page: Page) => page.locator('main:visible');

async function company(settings: Record<string, unknown> = {}) {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Batch Freight', package: 'full', settings });
    const email = uniqueEmail('owner');
    await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Khalid Test' });
    return { db, tenantId: t.id, email };
  } catch (e) {
    await db.close();
    throw e;
  }
}

test('an invoice taken out of the batch goes back to "ready to post"', async ({ page }) => {
  const c = await company();
  const invoices = await rawDb(c.db)
    .insert(schema.supplierInvoices)
    .values(
      ['A-101', 'A-102', 'A-103'].map((n, i) => ({
        tenantId: c.tenantId,
        invoiceNumber: n,
        invoiceNumberNormalized: n,
        currency: 'AED',
        subtotalMinor: 100_000 * (i + 1),
        vatMinor: 5_000 * (i + 1),
        totalMinor: 105_000 * (i + 1),
        status: 'pending_approval' as const,
      })),
    )
    .returning({ id: schema.supplierInvoices.id });
  const ids = invoices.map((i) => i.id);
  const [approval] = await rawDb(c.db)
    .insert(schema.approvals)
    .values({
      tenantId: c.tenantId,
      crewRoleKey: 'accounts_payable_officer',
      kind: 'post_supplier_invoice',
      title: 'All checks passed · ready to post 3 invoices',
      payload: { invoiceIds: ids },
      originalPayload: { invoiceIds: ids },
      evidence: { batch: true },
      amountMinor: 630_000,
      currency: 'AED',
      assignedDepartment: 'finance',
      idempotencyKey: randomUUID(),
      traceId: randomUUID(),
    })
    .returning({ id: schema.approvals.id });
  await c.db.close();

  await signedIn(page, c.email, `/app/approvals/${approval!.id}`, password);
  const batch = main(page).getByRole('group', { name: 'In this batch' });
  await batch.getByRole('checkbox', { name: /A-102/ }).uncheck();
  await page.locator('button:visible', { hasText: 'Approve & post 2 of 3' }).click();
  await page
    .getByRole('dialog', { name: 'Approve & post 2 of 3?' })
    .getByRole('button', { name: 'Approve & post 2 of 3' })
    .click();
  await expect(page).not.toHaveURL(new RegExp(approval!.id));

  const db = testDb();
  try {
    const [row] = await rawDb(db)
      .select()
      .from(schema.approvals)
      .where(eq(schema.approvals.id, approval!.id));
    expect(row!.payload.invoiceIds).toEqual([ids[0], ids[2]]);
    const statuses = await rawDb(db)
      .select({ id: schema.supplierInvoices.id, status: schema.supplierInvoices.status })
      .from(schema.supplierInvoices)
      .where(inArray(schema.supplierInvoices.id, ids));
    expect(statuses.find((s) => s.id === ids[1])?.status).toBe('ready_to_post');
  } finally {
    await db.close();
  }
});

test('several chases approved together, each its own decision', async ({ page }) => {
  const c = await company({ approvals: { bulkApproveKinds: ['post_supplier_invoice', 'send_chase'] } });
  await rawDb(c.db)
    .insert(schema.tenantCrew)
    .values({ tenantId: c.tenantId, roleKey: 'shipment_controller', enabled: true, mode: 'normal' })
    .onConflictDoUpdate({
      target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
      set: { mode: 'normal' },
    });
  const chases = await rawDb(c.db)
    .insert(schema.approvals)
    .values(
      [
        'Chase: packing list missing',
        'Chase: commercial invoice missing',
        'Chase: certificate of origin missing',
      ].map((title) => {
        const payload = {
          requirementId: randomUUID(),
          alsoRequirementIds: [],
          message: {
            channel: 'email',
            to: [{ email: 'chen@shipper.example', name: 'Ms. Chen' }],
            subject: title,
            body: 'Dear Ms. Chen, could you send it today?',
          },
        };
        return {
          tenantId: c.tenantId,
          crewRoleKey: 'shipment_controller' as const,
          kind: 'send_chase' as const,
          title,
          payload,
          originalPayload: payload,
          assignedDepartment: 'operations' as const,
          idempotencyKey: randomUUID(),
          traceId: randomUUID(),
        };
      }),
    )
    .returning({ id: schema.approvals.id, title: schema.approvals.title });
  await c.db.close();

  await signedIn(page, c.email, '/app/approvals', password);
  const panel = main(page).getByRole('region', { name: 'Chases to send' });
  await expect(panel).toContainText('3 chases ready to send');
  await panel.getByRole('checkbox', { name: /certificate of origin/ }).uncheck();
  await panel.getByRole('button', { name: 'Approve 2 chases' }).click();
  await confirmDialog(page, 'Send 2');
  // With one chase left the panel is gone (two or more make it worth it); the one left waits in the queue.
  await expect(panel).toHaveCount(0);
  await expect(main(page).getByText('Chase: certificate of origin missing').first()).toBeVisible();

  const db = testDb();
  try {
    const rows = await rawDb(db)
      .select({ title: schema.approvals.title, status: schema.approvals.status })
      .from(schema.approvals)
      .where(
        inArray(
          schema.approvals.id,
          chases.map((c) => c.id),
        ),
      );
    expect(rows.find((r) => r.title.includes('certificate'))?.status).toBe('pending');
    expect(rows.filter((r) => r.status !== 'pending')).toHaveLength(2);
    const audits = await rawDb(db)
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(
        inArray(
          schema.auditLog.subjectId,
          chases.map((c) => c.id),
        ),
      );
    expect(audits.filter((a) => a.action === 'approval.approved')).toHaveLength(2);
  } finally {
    await db.close();
  }
});

test('Home shows waiting chases as one row and sends them all at once (B108)', async ({ page }, info) => {
  // The phone Home lists decisions as links (design/screens/PhoneHome); there, chases go together from
  // Approvals ("Chases to send", tested above).
  test.skip(info.project.name !== 'desktop', 'the send-all button is on the desktop row');
  const c = await company({ approvals: { bulkApproveKinds: ['send_chase'] } });
  await rawDb(c.db)
    .insert(schema.tenantCrew)
    .values({ tenantId: c.tenantId, roleKey: 'shipment_controller', enabled: true, mode: 'normal' })
    .onConflictDoUpdate({
      target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
      set: { mode: 'normal' },
    });
  const chases = await rawDb(c.db)
    .insert(schema.approvals)
    .values(
      ['Chase: packing list missing', 'Chase: commercial invoice missing', 'Chase: customs papers'].map(
        (title) => {
          const payload = {
            requirementId: randomUUID(),
            alsoRequirementIds: [],
            message: {
              channel: 'email',
              to: [{ email: 'chen@shipper.example', name: 'Ms. Chen' }],
              subject: title,
              body: 'Dear Ms. Chen, could you send it today?',
            },
          };
          return {
            tenantId: c.tenantId,
            crewRoleKey: 'shipment_controller' as const,
            kind: 'send_chase' as const,
            title,
            payload,
            originalPayload: payload,
            assignedDepartment: 'operations' as const,
            idempotencyKey: randomUUID(),
            traceId: randomUUID(),
          };
        },
      ),
    )
    .returning({ id: schema.approvals.id });
  await c.db.close();

  await signedIn(page, c.email, '/app', password);
  const m = main(page);
  await expect(m.getByText('3 shipments missing documents')).toBeVisible();
  // What is missing, once each (the order follows the queue's).
  for (const what of [/packing list missing/i, /commercial invoice missing/i, /customs papers/i])
    await expect(m).toContainText(what);
  // One send button for the group, none per chase; "Start reviewing" is still the primary button.
  await expect(page.locator('button:visible', { hasText: 'Send chase' })).toHaveCount(0);
  await expect(m.getByRole('link', { name: 'Start reviewing' })).toBeVisible();
  await page.locator('button:visible', { hasText: 'Send all chases' }).click();
  await confirmDialog(page, 'Send 3');
  await expect(m.getByText('3 shipments missing documents')).toHaveCount(0);

  const db = testDb();
  try {
    const rows = await rawDb(db)
      .select({ status: schema.approvals.status })
      .from(schema.approvals)
      .where(
        inArray(
          schema.approvals.id,
          chases.map((r) => r.id),
        ),
      );
    expect(rows.filter((r) => r.status === 'pending')).toHaveLength(0);
  } finally {
    await db.close();
  }
});
