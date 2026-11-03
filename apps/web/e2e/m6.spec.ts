import AxeBuilder from '@axe-core/playwright';
import { crossCheck } from '@marsa/core/crosscheck';
import { sourceFromExtraction, sourceFromShipment } from '@marsa/core/crosscheck-sources';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, documentsRepo, forTenant, shipmentsRepo, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { KCS_10342_EXTRACTIONS } from '@marsa/fixtures';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// M6: the Document cross-check (02 §2.7) for KCS-10342 at 1440 and 390, from the engine's rows in the
// seed; and "Mark as correct" in a company of its own, so the canonical demo stays untouched.

const main = (page: Page) => page.locator('main:visible');

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

/** The demo's KCS-10342 correction request and its failed check row. */
const kcs = () =>
  withDb(async (db) => {
    const [approval] = await rawDb(db)
      .select({ id: schema.approvals.id })
      .from(schema.approvals)
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.approvals.tenantId))
      // The pending one: October's decided history holds other mismatch approvals.
      .where(
        and(
          eq(schema.tenants.slug, 'kanzara-cargo'),
          eq(schema.approvals.kind, 'resolve_mismatch'),
          eq(schema.approvals.status, 'pending'),
        ),
      )
      .limit(1);
    const [check] = await rawDb(db)
      .select({ id: schema.checks.id })
      .from(schema.checks)
      .where(and(eq(schema.checks.approvalId, approval!.id), eq(schema.checks.field, 'gross_weight')))
      .limit(1);
    return { approvalId: approval!.id, checkId: check!.id };
  });

test.describe('Document cross-check (KCS-10342)', () => {
  test('desktop: the comparison, the evidence and the fix, as designed', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const { approvalId } = await kcs();
    await signedIn(page, DEMO.faisal, `/app/checks/${approvalId}`);
    const m = main(page);
    await expect(
      m.getByRole('heading', { level: 1, name: '1 mismatch before the B/L is final' }),
    ).toBeVisible();
    await expect(m.getByText('Fix before 30 Oct sailing')).toBeVisible();
    const ids = m.locator('.sd-ids');
    await expect(ids).toContainText('KCS-10342');
    await expect(ids).toContainText('Gulf Steel Works');
    await expect(ids).toContainText('Container MSKU 4821930');
    await expect(m.getByRole('heading', { name: 'Compared fields' })).toBeVisible();
    await expect(m.getByText('11 of 12 match')).toBeVisible();
    const table = m.getByRole('table', { name: 'Fields compared across the documents' });
    const headers = table.getByRole('columnheader');
    await expect(headers).toHaveCount(5);
    for (const [i, name] of [
      'Field',
      'Draft Bill of Lading',
      'Packing list',
      'Commercial invoice',
      'Result',
    ].entries())
      await expect(headers.nth(i)).toContainText(name);
    const weight = table.getByRole('row').nth(1);
    await expect(weight).toContainText('Gross weight');
    await expect(weight).toContainText('18,400 kg');
    await expect(weight).toContainText('Digits swapped on B/L');
    await expect(table.getByRole('row', { name: /Container \/ seal/ })).toContainText(
      'MSKU 4821930 / 0094412',
    );
    await expect(table.getByRole('row', { name: /Packages/ })).toContainText('42 bundles');
    await expect(
      m.getByText('4 more matching fields: notify party, vessel, port of loading, Incoterm (CFR)'),
    ).toBeVisible();
    // The evidence: the B/L's own line, the mismatching value marked.
    await expect(m.getByRole('group', { name: 'Draft Bill of Lading' }).locator('mark')).toHaveText(
      '18,400.000 KGS',
    );
    await expect(m.getByRole('group', { name: 'Packing list' }).locator('mark')).toHaveText('18,040 KGS');
    const fix = m.getByRole('region', { name: 'Suggested fix' });
    await expect(fix).toContainText(
      'The packing list and invoice agree on 18,040 kg. The draft B/L looks like a typing error.',
    );
    await expect(fix).toContainText('amendment fee once it is final');
    // The header carries the decision: send the drafted request, edit it, or mark the B/L as correct.
    await expect(m.getByRole('button', { name: 'Send correction request' })).toBeVisible();
    await m.getByRole('button', { name: 'More actions' }).click();
    await expect(m.getByRole('link', { name: 'Edit request' })).toHaveAttribute(
      'href',
      `/app/approvals/${approvalId}`,
    );
    await expect(m.getByRole('button', { name: 'Mark as correct' })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });

  test('a check row id opens the same view; the shipment and its decision lead to it', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const { approvalId, checkId } = await kcs();
    await signedIn(page, DEMO.faisal, `/app/checks/${checkId}`);
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(
      '1 mismatch before the B/L is final',
    );
    await page.goto('/app/shipments/KCS-10342');
    const line = main(page).getByRole('link', { name: /Document cross-check: 11 of 12 fields match/ });
    await expect(line).toContainText('1 mismatch');
    await expect(line).toHaveAttribute('href', `/app/checks/${checkId}`);
    // Home no longer lists decisions (FEATURES-WOW §7); the decision itself links to the comparison.
    await page.goto(`/app/approvals/${approvalId}`);
    await expect(main(page).getByRole('link', { name: 'Compare all fields' }).first()).toHaveAttribute(
      'href',
      `/app/checks/${approvalId}`,
    );
  });

  test('phone: the mismatch first, the fix, the list, the sources and the sticky decision', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    const { approvalId } = await kcs();
    await signedIn(page, DEMO.faisal, `/app/checks/${approvalId}`);
    const m = main(page);
    await expect(
      m.getByRole('heading', { level: 1, name: '1 mismatch before the B/L is final' }),
    ).toBeVisible();
    // The mismatch first: each document's value, the odd one out marked (design/screens/PhoneDocumentCheck).
    const mismatch = m.getByRole('region', { name: 'Gross weight' });
    await expect(mismatch).toContainText('Draft Bill of Lading');
    await expect(mismatch).toContainText('18,400 kg');
    await expect(mismatch).toContainText('18,040 kg');
    await expect(mismatch).toContainText('Digits swapped on B/L');
    // The matching fields fold into one row that opens the list.
    await expect(m.getByText('11 of 12 fields match')).toBeVisible();
    await m.getByText('11 of 12 fields match').click();
    await expect(m.getByText('Gulf Steel Works LLC, on all 3')).toBeVisible();
    await expect(m.getByText('Welded steel pipes (invoice adds "galvanised")')).toBeVisible();
    await expect(m.locator('summary', { hasText: 'Where the numbers come from' })).toBeVisible();
    const bar = page.getByRole('group', { name: 'Actions' });
    await expect(bar.getByRole('button', { name: 'Mark as correct' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Send correction request' })).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });
});

/** A company of its own with KCS-like documents: the draft B/L says 18,400 kg, the packing list 18,040. */
const company = () =>
  withDb(async (db) => {
    const t = await createTestTenant(db, { name: 'Dunes Logistics' });
    const password = 'check-password-123';
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const scope = forTenant(db, systemContext(t.id, newTraceId(), 'documentation_officer'));
    const s = await shipmentsRepo.createShipment(scope, {
      mode: 'sea_fcl',
      direction: 'export',
      statusFlag: 'attention',
      containers: [{ number: 'MSKU4821930', type: '40GP' }],
      originCode: 'AEJEA',
      destinationCode: 'INMUN',
      incoterm: 'CFR',
    });
    const [file] = await rawDb(db)
      .insert(schema.files)
      .values({
        tenantId: t.id,
        storageKey: `e2e/${t.id}/docs.pdf`,
        filename: 'docs.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: newTraceId(),
        source: 'upload',
      })
      .returning({ id: schema.files.id });
    const docs = await documentsRepo.createDocuments(scope, {
      fileId: file!.id,
      messageId: null,
      shipmentId: s.id,
      segments: [
        {
          docType: 'bill_of_lading',
          docTypeConfidence: 0.97,
          isDraft: true,
          pageStart: 1,
          pageEnd: 1,
          status: 'extracted',
          extracted: KCS_10342_EXTRACTIONS.draftBl,
        },
        {
          docType: 'packing_list',
          docTypeConfidence: 0.97,
          isDraft: false,
          pageStart: 2,
          pageEnd: 2,
          status: 'extracted',
          extracted: KCS_10342_EXTRACTIONS.packingList,
        },
      ],
    });
    const results = crossCheck(
      [
        ...docs.map((d) =>
          sourceFromExtraction({
            id: d.id,
            docType: d.docType,
            isDraft: d.isDraft,
            extracted: d.extracted,
          }),
        ),
        sourceFromShipment(s),
      ],
      DEFAULT_RULES.documents,
    );
    const saved = await documentsRepo.saveCrossCheck(scope, { shipmentId: s.id, results, now: new Date() });
    const { id: approvalId } = await approvalsRepo.createApproval(
      scope,
      {
        crewRoleKey: 'documentation_officer',
        kind: 'resolve_mismatch',
        title: 'Gross weight mismatch on draft B/L',
        payload: {
          documentId: docs[0]!.id,
          checkIds: saved.openFails.map((f) => f.id),
          resolution: 'request_correction',
          message: null,
        },
        shipmentId: s.id,
        idempotencyKey: `e2e-mismatch-${s.id}`,
      },
      { rules: DEFAULT_RULES, now: new Date() },
    );
    return { email: owner.email, password, approvalId, shipmentId: s.id, checkId: saved.openFails[0]!.id };
  });

test.describe('Mark as correct', () => {
  test('resolves the mismatch with the reason, withdraws the request and clears the flag', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const setup = await company();
    await signedIn(page, setup.email, `/app/checks/${setup.checkId}`, setup.password);
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1 })).toHaveText('1 mismatch before the B/L is final');
    await m.getByRole('button', { name: 'Mark as correct' }).click();
    const dialog = page.getByRole('dialog', { name: 'The draft B/L is correct' });
    await dialog.getByRole('button', { name: 'Mark as correct' }).click();
    // A reason is required.
    await expect(dialog.getByLabel('Why is it right?')).toBeFocused();
    await dialog.getByLabel('Why is it right?').fill('The B/L weight includes the dunnage');
    await dialog.getByRole('button', { name: 'Mark as correct' }).click();
    await expect(page).toHaveURL(/accepted=1/);
    await expect(m.getByText('Marked as correct. The correction request was withdrawn.')).toBeVisible();
    await expect(m.getByRole('heading', { level: 1 })).toHaveText('Nothing to fix');
    await expect(m.getByRole('row', { name: /Gross weight/ })).toContainText('Accepted as correct');
    await withDb(async (db) => {
      const [approval] = await rawDb(db)
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.id, setup.approvalId));
      expect(approval?.status).toBe('cancelled');
      const [shipment] = await rawDb(db)
        .select()
        .from(schema.shipments)
        .where(eq(schema.shipments.id, setup.shipmentId));
      expect(shipment?.statusFlag).toBe('ok');
      const [check] = await rawDb(db).select().from(schema.checks).where(eq(schema.checks.id, setup.checkId));
      expect(check).toMatchObject({ status: 'resolved', resolution: 'accepted_difference' });
      expect(check?.details.acceptedReason).toBe('The B/L weight includes the dunnage');
    });
  });
});

test.describe('Correct a value (02 §3.2 edge case 12)', () => {
  test('the corrected value is saved, remembered, and the documents are checked again', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const setup = await company();
    await signedIn(page, setup.email, `/app/checks/${setup.checkId}`, setup.password);
    const m = main(page);
    const packing = m.getByRole('group', { name: 'Packing list' });
    await packing.getByRole('button', { name: 'Correct a value' }).click();
    const dialog = page.getByRole('dialog', { name: 'Correct a value on the packing list' });
    await dialog.getByLabel('Field').selectOption({ label: 'Gross weight (read: 18,040 kg)' });
    await dialog.getByLabel('Correct value').fill('18,400');
    await dialog.getByRole('button', { name: 'Save and check again' }).click();
    await expect(page).toHaveURL(/corrected=1/);
    await expect(m.getByText('Saved. The crew will remember it')).toBeVisible();
    // The worker checks again: the weights now agree and the mismatch reads as corrected.
    await expect
      .poll(
        async () => {
          await page.reload();
          return (await m.getByRole('row', { name: /Gross weight/ }).textContent()) ?? '';
        },
        { timeout: 20_000 },
      )
      .toContain('Corrected');
    await withDb(async (db) => {
      const memory = await rawDb(db)
        .select()
        .from(schema.memoryItems)
        .where(eq(schema.memoryItems.promptKey, 'document.extract.packing_list'));
      expect(memory.some((x) => JSON.stringify(x.after).includes('18400'))).toBe(true);
    });
  });
});
