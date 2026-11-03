import AxeBuilder from '@axe-core/playwright';
import type { FieldLocations } from '@marsa/core/xray';
import { rawDb, schema } from '@marsa/db/admin';
import { testDb } from '@marsa/db/testing';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// Document X-ray (FEATURES-WOW §3) on the demo's KCS-10342 check: the real committed PDFs rendered in the
// browser, a box on each field where the seed stored its location (measured from the text layer), the
// mismatch on both pages with its chip, at 1440 and 390, both themes, and with reduced motion.

const main = (page: Page) => page.locator('main:visible');

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const kcsApproval = () =>
  withDb(async (db) => {
    const [row] = await rawDb(db)
      .select({ id: schema.approvals.id, tenantId: schema.approvals.tenantId })
      .from(schema.approvals)
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.approvals.tenantId))
      .where(
        and(
          eq(schema.tenants.slug, 'kanzara-cargo'),
          eq(schema.approvals.kind, 'resolve_mismatch'),
          eq(schema.approvals.status, 'pending'),
        ),
      )
      .limit(1);
    return row!;
  });

/** Every field box drawn once both pages have rendered. */
async function rendered(page: Page) {
  await expect(page.locator('.xr-paper .xr-canvas.on:visible')).toHaveCount(2, { timeout: 15_000 });
}

test.describe.configure({ mode: 'serial' });

test.describe('Document X-ray (KCS-10342)', () => {
  test('desktop: both pages, every field boxed, the mismatch joined to its chip', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const { id } = await kcsApproval();
    // The entry point: the X-ray button on the Document check.
    await signedIn(page, DEMO.faisal, `/app/checks/${id}`);
    await main(page).getByRole('link', { name: 'X-ray' }).click();
    await page.waitForURL(`**/app/checks/${id}/xray`);
    const m = main(page);
    await expect(
      m.getByRole('heading', { level: 1, name: '1 mismatch before the B/L is final' }),
    ).toBeVisible();
    await expect(m.getByText('Fix before 30 Oct sailing')).toBeVisible();
    await expect(m.locator('.sd-ids')).toContainText('Checked by Documentation Officer');
    await rendered(page);

    const list = m.getByRole('region', { name: 'Fields compared' });
    await expect(list).toContainText('11 of 12 match');
    const rows = list.locator('.xr-fr');
    await expect(rows).toHaveCount(12);
    await expect(rows.first()).toContainText('Gross weight');
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');

    // Amber on both documents for the gross weight, green elsewhere; the chip names the swap.
    await expect(m.locator('.xr-bx.bad')).toHaveCount(2);
    expect(await m.locator('.xr-paper .xr-bx.ok').count()).toBeGreaterThan(10);
    await expect(m.getByRole('note')).toContainText('18,400 ≠ 18,040');
    await expect(m.getByRole('note')).toContainText('digits swapped');
    await expect(m.locator('.xr-conn path')).toHaveCount(1);

    // The mismatch box sits on the B/L's own "GROSS WEIGHT: 18,400.000 KGS" line: inside the first page.
    const paper = await m.locator('.xr-paper').first().boundingBox();
    const bad = await m.locator('.xr-paper').first().locator('.xr-bx.bad').boundingBox();
    expect(bad!.x).toBeGreaterThanOrEqual(paper!.x);
    expect(bad!.x + bad!.width).toBeLessThanOrEqual(paper!.x + paper!.width);
    expect(bad!.y).toBeGreaterThan(paper!.y);

    // Only problems hides the matches; arrow keys move between fields.
    await m.getByRole('button', { name: 'Only problems' }).click();
    await expect(m.locator('.xr-paper .xr-bx.ok:not(.hide)')).toHaveCount(0);
    await m.getByRole('button', { name: 'Show all boxes' }).click();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(m.locator('.xr-bx.sel').first()).toBeVisible();

    // Zoom changes the paper, not the boxes' place on it.
    await m.getByRole('button', { name: 'Zoom in' }).click();
    await expect(m.locator('.xr-zoom')).toContainText('110%');
    expect((await m.locator('.xr-paper').first().boundingBox())!.width).toBeCloseTo(440, 0);

    // A trackpad pinch (ctrl + wheel) zooms in around the cursor; a drag pans without picking a box.
    const stage = m.getByRole('region', { name: 'Document pages' });
    const sb = (await stage.boundingBox())!;
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect
      .poll(async () => Number((await m.locator('.xr-zoom span').textContent())!.replace('%', '')))
      .toBeGreaterThan(200);
    const picked = await rows.nth(1).getAttribute('data-field');
    const before = await stage.evaluate((el) => [el.scrollLeft, el.scrollTop]);
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.mouse.down();
    await page.mouse.move(sb.x + sb.width / 2 - 120, sb.y + sb.height / 2 - 80, { steps: 6 });
    await page.mouse.up();
    const after = await stage.evaluate((el) => [el.scrollLeft, el.scrollTop]);
    expect(after[0]! - before[0]!).toBeCloseTo(120, -1);
    expect(after[1]! - before[1]!).toBeCloseTo(80, -1);
    await expect(m.locator(`[data-field="${picked}"]`)).toHaveAttribute('aria-pressed', 'true');
    await m.getByRole('button', { name: 'Zoom out' }).click();
    await expect(m.locator('.xr-zoom')).toContainText('200%');
    // Never smaller than 100%.
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, 400);
    await page.keyboard.up('Control');
    await expect(m.locator('.xr-zoom')).toContainText('100%');
    await expect(m.getByRole('button', { name: 'Zoom out' })).toBeDisabled();

    const concluded = m.getByRole('region', { name: 'What the crew concluded' });
    await expect(concluded).toContainText('agree on 18,040 kg');
    await expect(concluded).toContainText('the 0 and 4 look swapped, a typing error');
    await expect(m.getByRole('region', { name: 'Correction request' })).toContainText(
      'Drafted · waiting for you',
    );
    await expect(m.getByRole('region', { name: /Also checked: Commercial invoice/ })).toContainText(
      'matches the packing list',
    );
    await expect(m.getByRole('button', { name: 'Send correction request' })).toBeVisible();
    await expect(m.getByRole('button', { name: 'Mark as correct' })).toBeVisible();

    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });

  test('a field without a stored location is listed, says so, and gets no box', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const { id, tenantId } = await kcsApproval();
    const quote = 'GROSS WEIGHT: 18,040 KGS';
    const restore = await withDb(async (db) => {
      const [doc] = await rawDb(db)
        .select({ id: schema.documents.id, at: schema.documents.fieldLocations })
        .from(schema.documents)
        .innerJoin(schema.files, eq(schema.files.id, schema.documents.fileId))
        .where(
          and(
            eq(schema.documents.tenantId, tenantId),
            eq(schema.files.storageKey, `fixture/${tenantId}/kcs-10342/packing-list.pdf`),
          ),
        );
      const at = doc!.at as FieldLocations;
      expect(at[quote]).toBeDefined();
      const { [quote]: _dropped, ...rest } = at;
      await rawDb(db)
        .update(schema.documents)
        .set({ fieldLocations: rest })
        .where(eq(schema.documents.id, doc!.id));
      return { id: doc!.id, at };
    });
    try {
      await signedIn(page, DEMO.faisal, `/app/checks/${id}/xray`);
      const m = main(page);
      await rendered(page);
      const weight = m.locator('.xr-fr').first();
      await expect(weight).toContainText('Location not found on the Packing list');
      // Only the B/L's box is drawn, and no connector or chip pretends to join the two.
      await expect(m.locator('.xr-bx.bad')).toHaveCount(1);
      await expect(m.locator('.xr-conn')).toHaveCount(0);
    } finally {
      await withDb((db) =>
        rawDb(db)
          .update(schema.documents)
          .set({ fieldLocations: restore.at })
          .where(eq(schema.documents.id, restore.id)),
      );
    }
  });

  test('dark theme with reduced motion: the finished frame, nothing sweeps', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const { id } = await kcsApproval();
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await signedIn(page, DEMO.faisal, `/app/checks/${id}/xray`);
    const m = main(page);
    await rendered(page);
    await expect(m.locator('.xr-beam')).toHaveCount(0);
    await expect(m.getByRole('note')).toHaveCSS('opacity', '1');
    const box = m.locator('.xr-bx.bad').first();
    expect(await box.evaluate((el) => getComputedStyle(el, '::before').opacity)).toBe('1');
  });

  test('phone: the pages one under the other, the chip and the decision bar', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    const { id } = await kcsApproval();
    await signedIn(page, DEMO.faisal, `/app/checks/${id}/xray`);
    const m = main(page);
    await expect(
      m.getByRole('heading', { level: 1, name: '1 mismatch before the B/L is final' }),
    ).toBeVisible();
    await rendered(page);
    await expect(m.locator('.xr-fig')).toHaveCount(2);
    await expect(m.getByRole('note')).toContainText('18,400 ≠ 18,040');
    await expect(m.locator('.xr-bx.bad')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Send correction request' })).toBeVisible();
    // Nothing wider than the phone.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
