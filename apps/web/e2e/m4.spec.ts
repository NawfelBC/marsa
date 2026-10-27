import AxeBuilder from '@axe-core/playwright';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, forTenant, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// M4 gate (11-milestones): approve → the message reaches the demo outbox; edit → a memory item; reject →
// the reason is stored; a double click sends once; the manager limit holds on the server. Plus the
// designed Q-1194 detail (09 §1.5) at 1440 and 390.

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;
const main = (page: Page) => page.locator('main:visible');

/** A company of its own (decisions never touch the canonical demo data), with a demo mailbox. */
async function company() {
  return withDb(async (db) => {
    const t = await createTestTenant(db, { isDemo: true });
    const password = 'decide-password-123';
    const owner = await createTestUser(db, t.id, {
      role: 'owner',
      email: uniqueEmail('owner'),
      password,
      name: 'Olivia Owner',
    });
    const staff = await createTestUser(db, t.id, {
      role: 'staff',
      email: uniqueEmail('staff'),
      password,
      name: 'Sami Staff',
      department: 'sales',
    });
    await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values([
        { tenantId: t.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' },
        { tenantId: t.id, roleKey: 'operations_coordinator', enabled: true, mode: 'normal' },
      ])
      .onConflictDoNothing();
    const [quote] = await rawDb(db)
      .insert(schema.quotes)
      .values({ tenantId: t.id, number: `Q-${newTraceId().slice(-5)}`, sourceChannel: 'email' })
      .returning({ id: schema.quotes.id });
    const create = async (
      title: string,
      amountMinor: number | null = 100_000,
      kind: 'send_quote' | 'send_email' = 'send_email',
    ) =>
      withDb(
        async (db2) =>
          (
            await approvalsRepo.createApproval(
              forTenant(db2, systemContext(t.id, newTraceId(), 'pricing_officer')),
              {
                crewRoleKey: kind === 'send_quote' ? 'pricing_officer' : 'operations_coordinator',
                kind,
                title,
                summary: 'Bluewave Textiles · KCS-90001',
                payload: {
                  ...(kind === 'send_quote' ? { quoteId: quote!.id } : {}),
                  message: {
                    channel: 'email',
                    to: [{ email: 'sana@bluewave-logistics.in', name: 'Sana Iyer' }],
                    subject: `About ${title}`,
                    body: 'Hi Sana, could you send the packing list today?',
                  },
                },
                amountMinor: kind === 'send_quote' ? amountMinor : null,
                currency: 'AED',
                idempotencyKey: newTraceId(),
              },
              { rules: DEFAULT_RULES, now: new Date() },
            )
          ).id,
      );
    /** An open failed check on the company's quote ("Approve anyway?", 02 §2.5.2). */
    const failCheck = (message: string) =>
      withDb((db2) =>
        rawDb(db2).insert(schema.checks).values({
          tenantId: t.id,
          kind: 'margin_floor',
          subjectType: 'quote',
          subjectId: quote!.id,
          result: 'fail',
          severity: 'warn',
          message,
        }),
      );
    return { tenantId: t.id, owner, staff, password, create, failCheck };
  });
}

const outbound = (approvalId: string) =>
  withDb((db) =>
    rawDb(db)
      .select()
      .from(schema.outboundMessages)
      .where(eq(schema.outboundMessages.approvalId, approvalId)),
  );

test.describe('Approval Q-1194 as designed (09 §1.5)', () => {
  test('the queue and the quote detail show the canonical values', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/approvals');
    const m = main(page);
    if (isMobile(page)) {
      await expect(m).toContainText('7 things need your decision');
      await expect(m.getByRole('link', { name: /Quote ready: Air DXB → FRA/ })).toBeVisible();
      await m.getByRole('link', { name: /Quote ready: Air DXB → FRA/ }).click();
      await expect(page.getByText('Approval 1 of 7')).toBeVisible();
      await expect(page.getByText('Recommended · customer usually picks cheapest')).toBeVisible();
      await expect(
        page.getByRole('group', { name: 'Decision' }).getByRole('button', { name: 'Approve & send' }),
      ).toBeVisible();
    } else {
      await expect(m.getByRole('heading', { level: 1 })).toHaveText('7 things need your decision');
      const filter = m.getByRole('group', { name: 'Department' });
      await expect(filter).toContainText('All 7');
      await expect(filter).toContainText('Sales 3');
      await expect(filter).toContainText('Operations 2');
      await expect(filter).toContainText('Finance 2');
      await expect(m.getByRole('region', { name: 'Queue' }).getByRole('link')).toHaveCount(7);
    }
    await expect(m.getByRole('heading', { name: 'Air freight, Dubai → Frankfurt' })).toBeVisible();
    await expect(m).toContainText('480 kg');
    const breakdown = m.getByRole('region', { name: 'Price breakdown' });
    if (isMobile(page)) {
      for (const value of ['4,416 / 3,648', '5,870 / 5,102', '6,692 / 5,816'])
        await expect(breakdown).toContainText(value);
      await expect(breakdown).toContainText('Air rate sheet Oct v3 · valid to 31 Oct');
    } else {
      for (const value of ['4,416', '3,648', '5,870', '5,102', '6,692', '5,816', 'margin 822 / 714']) {
        await expect(breakdown).toContainText(value);
      }
      await expect(breakdown).toContainText('Air rate sheet Oct v3 · valid to 31 Oct · margin rule 14%');
    }
    const request = m.getByRole('region', { name: 'Original request' });
    await expect(request.locator('mark')).toHaveText([
      'DXB to Frankfurt',
      '3 pallets',
      '120x80x100 cm',
      '420 kg',
      'spare parts',
      'Thursday',
    ]);
    await expect(m.getByRole('region', { name: 'Checks' }).locator('.m-check')).toHaveCount(4);
    const customer = m.getByRole('region', { name: 'This customer' });
    await expect(customer).toContainText('31');
    await expect(customer).toContainText('12 (39%)');
    await expect(customer).toContainText('Cheapest option');
    const draft = m.getByRole('region', { name: 'Draft' });
    await expect(draft).toContainText('English · sends from quotes@kanzaracargo.ae');
    await expect(draft).toContainText('Option B, via Doha, 2 days transit: AED 5,816 all-in');
  });

  test('has no serious accessibility issues', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/approvals');
    await expect(main(page)).toContainText(
      isMobile(page) ? 'Quote ready: Air DXB → FRA' : 'Air freight, Dubai → Frankfurt',
    );
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });

  test('keyboard: j moves to the next approval, r opens the reject reasons', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop shortcuts');
    await signedIn(page, DEMO.faisal, '/app/approvals');
    await expect(main(page).getByRole('heading', { name: 'Air freight, Dubai → Frankfurt' })).toBeVisible();
    await page.locator('body[data-approval-keys="ready"]').waitFor();
    await page.keyboard.press('j');
    await expect(main(page).getByRole('heading', { name: 'Weight mismatch on draft B/L' })).toBeVisible();
    await page.locator('body[data-approval-keys="ready"]').waitFor();
    await page.keyboard.press('r');
    await expect(page.getByRole('dialog', { name: 'Reject this draft' })).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

test.describe('Decisions (M4 gate)', () => {
  test('approve sends through the demo outbox once, even on a double click', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const id = await c.create('Ask Bluewave for the packing list');
    await signedIn(page, c.owner.email, `/app/approvals/${id}`, c.password);
    // A misclick is caught: the confirmation opens with focus on Cancel, and cancelling sends nothing.
    await main(page).getByRole('button', { name: 'Approve & send' }).click();
    const confirm = page.getByRole('dialog', { name: 'Approve & send?' });
    await expect(confirm).toContainText('The email goes to sana@bluewave-logistics.in');
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    expect(await outbound(id)).toEqual([]);
    // A double click on the confirmation sends once.
    await main(page).getByRole('button', { name: 'Approve & send' }).click();
    await page
      .getByRole('dialog', { name: 'Approve & send?' })
      .getByRole('button', { name: 'Approve & send' })
      .dblclick();
    // After deciding, the queue moves on; the approval itself then shows what happened.
    await expect(page).not.toHaveURL(new RegExp(id));
    await page.goto(`/app/approvals/${id}`);
    await expect(main(page).getByText(/^Sent \d\d:\d\d$/)).toBeVisible({ timeout: 20_000 });
    const rows = await outbound(id);
    expect(rows.filter((r) => r.status === 'sent').map((r) => r.adapter)).toEqual(['email/demo']);
    const [message] = await withDb((db) =>
      rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, rows[0]!.messageId!)),
    );
    expect(message).toMatchObject({
      direction: 'outbound',
      to: ['sana@bluewave-logistics.in'],
      subject: 'About Ask Bluewave for the packing list',
    });
  });

  test('edit then approve sends the edited text and remembers the edit', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const id = await c.create('Chase the packing list');
    await signedIn(page, c.owner.email, `/app/approvals/${id}`, c.password);
    const m = main(page);
    await m.getByRole('button', { name: 'Edit draft' }).click();
    await m.getByLabel('Message').fill('Hi Sana, please send the signed packing list before noon.');
    await m.getByRole('button', { name: 'Done editing' }).click();
    await m.getByRole('button', { name: 'Approve edited & send' }).click();
    await page
      .getByRole('dialog', { name: 'Approve edited & send?' })
      .getByRole('button', { name: 'Approve edited & send' })
      .click();
    await expect(page).not.toHaveURL(new RegExp(id));
    await expect
      .poll(async () => (await outbound(id)).filter((r) => r.status === 'sent').length, { timeout: 20_000 })
      .toBe(1);
    const memory = await withDb((db) =>
      rawDb(db).select().from(schema.memoryItems).where(eq(schema.memoryItems.sourceApprovalId, id)),
    );
    expect(memory).toHaveLength(1);
    expect((memory[0]!.after as { message: { body: string } }).message.body).toBe(
      'Hi Sana, please send the signed packing list before noon.',
    );
    const [sent] = await withDb((db) =>
      rawDb(db)
        .select({ body: schema.messages.bodyText })
        .from(schema.messages)
        .where(and(eq(schema.messages.tenantId, c.tenantId), eq(schema.messages.direction, 'outbound'))),
    );
    expect(sent!.body).toBe('Hi Sana, please send the signed packing list before noon.');
  });

  test('reject needs a reason, and "Other" needs a note', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const id = await c.create('Remind Bluewave');
    await signedIn(page, c.owner.email, `/app/approvals/${id}`, c.password);
    await main(page).getByRole('button', { name: 'Reject' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reject this draft' });
    await dialog.getByLabel('Other').check();
    await dialog.getByRole('button', { name: 'Reject' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Say why in a few words.');
    await dialog.getByLabel('Note').fill('Already called them');
    await dialog.getByRole('button', { name: 'Reject' }).click();
    await expect(page).not.toHaveURL(new RegExp(id));
    const [a] = await withDb((db) =>
      rawDb(db).select().from(schema.approvals).where(eq(schema.approvals.id, id)),
    );
    expect(a).toMatchObject({ status: 'rejected', decisionNote: 'other: Already called them' });
    expect(await outbound(id)).toEqual([]);
  });

  test('staff cannot approve above their limit: the item is locked and the server refuses', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const id = await c.create('Quote above the staff limit', 6_000_000, 'send_quote');
    await signedIn(page, c.staff.email, '/app/approvals', c.password);
    const queue = main(page).getByRole('region', { name: 'Queue' });
    await expect(queue).toContainText('Needs a manager');
    const approve = main(page).getByRole('button', { name: 'Approve & send' });
    await expect(approve).toHaveAttribute('aria-disabled', 'true');
    await approve.click({ force: true });
    const [a] = await withDb((db) =>
      rawDb(db).select().from(schema.approvals).where(eq(schema.approvals.id, id)),
    );
    expect(a!.status).toBe('pending');
  });
});

test.describe('Review fixes (M4)', () => {
  test('a failed check asks "Approve anyway?" before sending; quick approve sends to the detail', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    await c.failCheck('Below the 10% minimum margin');
    const id = await c.create('Quote with a thin margin', 100_000, 'send_quote');
    await signedIn(page, c.owner.email, '/app', c.password);
    // The company's only approval, on Mission Control.
    const row = main(page);
    await expect(row).toContainText('Quote with a thin margin');
    await row.getByRole('button', { name: 'Approve & send' }).click();
    await page
      .getByRole('dialog', { name: 'Approve & send?' })
      .getByRole('button', { name: 'Approve & send' })
      .click();
    await expect(row.getByRole('alert')).toContainText('Below the 10% minimum margin. Approve anyway?');
    await row.getByRole('link', { name: 'Open to decide' }).click();
    await expect(page).toHaveURL(new RegExp(id));
    await main(page).getByRole('button', { name: 'Approve & send' }).click();
    const dialog = page.getByRole('dialog', { name: 'Approve anyway?' });
    await expect(dialog).toContainText('Below the 10% minimum margin');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(await outbound(id)).toEqual([]);
    await main(page).getByRole('button', { name: 'Approve & send' }).click();
    await dialog.getByRole('button', { name: 'Approve anyway' }).click();
    await expect(page).not.toHaveURL(new RegExp(id));
    await expect
      .poll(async () => (await outbound(id)).filter((r) => r.status === 'sent').length, { timeout: 20_000 })
      .toBe(1);
  });
});
