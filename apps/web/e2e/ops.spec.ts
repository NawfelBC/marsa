import { SMOKE_CASES } from '@marsa/ai';
import { newTraceId, traceShortCode } from '@marsa/core/trace';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { confirmDialog, DEMO, signedIn } from './helpers';

// M3 operator console (07 §4): overview, AI calls with replay, trace by short code, errors triage,
// audit with CSV, requests, jobs, and access rules. Overview and trace must work on a phone.

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

interface Seeded {
  tenantId: string;
  tenantName: string;
  traceId: string;
  geminiCallId: string;
  fakeCallId: string;
  fingerprint: string;
}

let seeded: Seeded;

test.beforeAll(async () => {
  seeded = await withDb(async (db) => {
    const tenant = await createTestTenant(db, { name: `Ops E2E ${newTraceId().slice(-6)}` });
    const traceId = newTraceId();
    const fingerprint = `e2e-${traceId}`;
    const smoke = SMOKE_CASES[0]!;
    const base = {
      tenantId: tenant.id,
      crewRoleKey: 'operations_coordinator' as const,
      promptKey: 'message.classify',
      promptVersion: 1,
      tier: 'fast' as const,
      input: {
        system: 'You are the Operations Coordinator.',
        parts: [{ text: smoke.input.bodyText }],
        memoryIds: [],
        promptInput: smoke.input,
        files: [],
      },
      schemaValid: true,
      traceId,
      attempt: 1,
    };
    const [gemini] = await rawDb(db)
      .insert(schema.aiCalls)
      .values({
        ...base,
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        outputRaw: '{"classification":"quote_request","confidence":1}',
        outputParsed: { classification: 'quote_request', confidence: 1 },
        tokensIn: 876,
        tokensOut: 162,
        costUsd: 0.000668,
        latencyMs: 1045,
      })
      .returning({ id: schema.aiCalls.id });
    const [fake] = await rawDb(db)
      .insert(schema.aiCalls)
      .values({
        ...base,
        provider: 'fake',
        model: 'fake:gemini-3.5-flash-lite',
        outputRaw: null,
        outputParsed: null,
        schemaValid: false,
        errorKind: 'rate_limited',
        errorMessage: 'Rate limited by Gemini',
        latencyMs: 30,
      })
      .returning({ id: schema.aiCalls.id });
    await rawDb(db).insert(schema.requestLog).values({
      tenantId: tenant.id,
      userId: tenant.owner.id,
      traceId,
      method: 'POST',
      path: '/app/shipments/new',
      status: 303,
      durationMs: 84,
    });
    await rawDb(db).insert(schema.auditLog).values({
      tenantId: tenant.id,
      actorType: 'user',
      actorUserId: tenant.owner.id,
      action: 'shipment.created',
      summary: 'Owner created shipment E2E-OPS',
      traceId,
    });
    await rawDb(db)
      .insert(schema.errorEvents)
      .values({
        fingerprint,
        tenantId: tenant.id,
        traceId,
        service: 'worker',
        kind: 'job',
        message: `TypeError: e2e ops failure ${fingerprint}`,
        stack: 'TypeError: e2e ops failure\n    at handler (/srv/marsa/apps/worker/src/jobs/x.ts:1:1)',
        context: { job: 'message.received' },
      });
    await rawDb(db)
      .insert(schema.opsAlerts)
      .values({
        key: `ai.budget:${tenant.id}`,
        alertKey: 'ai.budget',
        tenantId: tenant.id,
        severity: 'critical',
        message: `E2E alert ${fingerprint}`,
        value: '$105.00 of $100.00',
        threshold: '100%',
        link: `/ops/ai-calls?tenant=${tenant.id}`,
      });
    const name = (await rawDb(db).select({ name: schema.tenants.name }).from(schema.tenants)).find((t) =>
      t.name.startsWith('Ops E2E'),
    );
    return {
      tenantId: tenant.id,
      tenantName: name?.name ?? '',
      traceId,
      geminiCallId: gemini!.id,
      fakeCallId: fake!.id,
      fingerprint,
    };
  });
});

const operator = (page: Page, next = '/ops') => signedIn(page, DEMO.operator, next);

const tenantRow = (page: Page, name: string) =>
  page.getByRole('table', { name: 'Tenants' }).getByRole('row').filter({ hasText: name });

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe('Operator console', () => {
  test('the overview shows each tenant’s health, problems and workers at both widths', async ({ page }) => {
    await operator(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    // One row per tenant, its health in words beside the dot (design/screens/Ops).
    const kanzara = tenantRow(page, 'Kanzara Cargo Services');
    await expect(kanzara).toBeVisible();
    await expect(kanzara).toContainText('Demo');
    await expect(kanzara.getByRole('cell').last()).toHaveText(/\S/);
    await expect(page.getByRole('region', { name: 'Demo controls' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Scenarios' }).getByRole('listitem')).toHaveCount(10);
    await expect(page.getByRole('region', { name: 'Job queues' })).toBeVisible();
    const problems = page.getByRole('region', { name: 'Recent problems' });
    await expect(problems).toContainText('e2e ops failure');
    await expect(problems).toContainText('rate_limited');
    await expect(page.getByRole('region', { name: 'Workers' })).toBeVisible();
    const alerts = page.getByRole('region', { name: 'Alerts' });
    await expect(alerts.getByRole('link', { name: `E2E alert ${seeded.fingerprint}` })).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('the Gemini paid tier switch turns on and off, audited (B168)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    await withDb((db) => rawDb(db).delete(schema.platformSettings));
    try {
      await operator(page);
      const card = page.getByRole('region', { name: 'Gemini paid tier' });
      await expect(card).toContainText('Not confirmed');
      await expect(card).toContainText('GEMINI_PAID_TIER_CONFIRMED=false');
      await card.getByRole('button', { name: 'Confirm paid tier' }).click();
      await confirmDialog(page, 'Confirm paid tier');
      await expect(card.getByRole('status')).toContainText('Confirmed.');
      await expect(card).toContainText('set in /ops');
      await card.getByRole('button', { name: 'Withdraw confirmation' }).click();
      await confirmDialog(page, 'Withdraw confirmation');
      await expect(card.getByRole('status')).toContainText('Withdrawn.');
      await expect(card).toContainText('Not confirmed');
      const audited = await withDb((db) =>
        rawDb(db)
          .select({ details: schema.auditLog.details })
          .from(schema.auditLog)
          .where(eq(schema.auditLog.action, 'operator.gemini_paid_tier_set')),
      );
      expect(audited.map((a) => a.details)).toEqual(
        expect.arrayContaining([{ confirmed: true }, { confirmed: false }]),
      );
    } finally {
      await withDb((db) => rawDb(db).delete(schema.platformSettings));
    }
  });

  test('the tenant switcher narrows the console to one tenant', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    await operator(page);
    await page.getByLabel('Tenant', { exact: true }).selectOption({ label: seeded.tenantName });
    await expect(tenantRow(page, 'Kanzara Cargo Services')).toHaveCount(0);
    await expect(tenantRow(page, seeded.tenantName)).toBeVisible();
    await page.getByLabel('Tenant', { exact: true }).selectOption({ label: 'All tenants' });
    await expect(tenantRow(page, 'Kanzara Cargo Services')).toBeVisible();
  });

  test('AI calls: a Gemini call and a fake call with full detail, and a replay with its comparison', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    await operator(page, `/ops/ai-calls?tenant=${seeded.tenantId}`);
    const table = page.getByRole('table', { name: 'AI calls' });
    await expect(table.getByRole('row')).toHaveCount(3);
    await expect(table).toContainText('gemini-3.5-flash-lite');
    await expect(table).toContainText('rate limited');
    await expect(page.getByText('Error rate')).toBeVisible();
    await page.getByRole('button', { name: 'Error kind' }).click();
    await page
      .getByRole('region', { name: 'Error kind filter' })
      .getByRole('link', { name: 'Any error' })
      .click();
    await expect(table.getByRole('row')).toHaveCount(2);

    await page.goto(`/ops/ai-calls/${seeded.geminiCallId}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('message.classify v1');
    await expect(page.getByRole('region', { name: 'Rendered prompt' })).toContainText(
      'You are the Operations Coordinator.',
    );
    await expect(page.getByRole('region', { name: 'Output', exact: true })).toContainText('quote_request');
    await expect(page.getByText('$0.000668')).toBeVisible();
    // Replay on the fake provider answers from the recording of this smoke input.
    await page.getByLabel('Provider').selectOption('fake');
    await page.getByRole('button', { name: 'Run replay side by side' }).click();
    const comparison = page.getByRole('region', { name: 'Replay comparison' });
    await expect(comparison).toBeVisible();
    await expect(comparison.getByRole('row', { name: /classification/ })).toContainText('"quote_request"');
    await expect(page.getByRole('region', { name: 'Earlier replays' })).toBeVisible();

    // Add to golden set: the drafted expectation is saved with the call's structured input.
    const golden = page.getByRole('region', { name: 'Add to golden set' });
    await expect(golden.getByLabel('Expected output')).toHaveValue(/"classification"/);
    await golden.getByLabel('Expected output').fill('{ not json');
    await golden.getByRole('button', { name: 'Save to golden set' }).click();
    await expect(page.getByRole('status')).toContainText('not valid JSON');
    await golden.getByLabel('Expected output').fill(
      JSON.stringify({
        fields: { classification: { value: 'quote_request', scorer: 'exact', critical: true } },
      }),
    );
    await golden.getByLabel('Tags').fill('e2e, en');
    await golden.getByRole('button', { name: 'Save to golden set' }).click();
    await expect(page.getByRole('status')).toContainText('Saved to the golden set');
    const saved = await withDb((db) =>
      rawDb(db)
        .select()
        .from(schema.evalCases)
        .where(eq(schema.evalCases.createdFromAiCallId, seeded.geminiCallId)),
    );
    expect(saved.map((c) => [c.promptKey, c.tags, c.expected])).toEqual([
      [
        'message.classify',
        ['e2e', 'en'],
        { classification: { value: 'quote_request', scorer: 'exact', critical: true } },
      ],
    ]);
    expect(saved[0]!.inputRef).toEqual(SMOKE_CASES[0]!.input);

    await page.goto(`/ops/ai-calls/${seeded.fakeCallId}`);
    await expect(page.getByText('Rate limited by Gemini')).toBeVisible();
  });

  test('search by short code opens the trace with its request, AI calls, audit and errors', async ({
    page,
  }) => {
    await operator(page);
    const search = page.getByRole('searchbox', { name: /Search traces/ });
    await search.fill(traceShortCode(seeded.traceId));
    await search.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/ops/traces/${seeded.traceId}$`));
    const timeline = page.getByRole('region', { name: 'Timeline' });
    await expect(timeline).toContainText('POST /app/shipments/new → 303');
    await expect(timeline).toContainText('message.classify v1');
    await expect(timeline).toContainText('Owner created shipment E2E-OPS');
    await expect(timeline).toContainText('e2e ops failure');
    await expect(page.getByRole('button', { name: 'Copy as Markdown' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Where time was spent' })).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('errors are grouped and can be triaged', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    await operator(page, '/ops/errors');
    // A group opens under the list (design/screens/OpsErrors); triage returns to the list.
    const link = page
      .getByRole('table', { name: 'Error groups' })
      .locator(`a[href*="fp=${seeded.fingerprint}"]`);
    await link.click();
    const group = page.getByRole('region', { name: 'Selected error group' });
    await expect(group.getByRole('region', { name: 'Occurrences' })).toBeVisible();
    await expect(group).toContainText('apps/worker/src/jobs/x.ts');
    await group.getByLabel('Note').fill('Fixed by the e2e');
    await group.getByRole('button', { name: 'Mark resolved' }).click();
    await expect(page).toHaveURL(/\/ops\/errors\?/);
    await expect(link).toHaveCount(0);
    await page.goto('/ops/errors?status=resolved');
    await expect(link).toBeVisible();
  });

  test('audit filters, highlights operator actions and exports CSV', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    await operator(page, `/ops/audit?tenant=${seeded.tenantId}`);
    await expect(page.getByRole('table', { name: 'Audit log' })).toContainText(
      'Owner created shipment E2E-OPS',
    );
    await page.getByText('More filters').click();
    await page.getByLabel('Action').fill('operator.');
    await page.getByRole('button', { name: 'Filter' }).click();
    await expect(page.getByRole('table', { name: 'Audit log' })).not.toContainText('E2E-OPS');
    await page.goto(`/ops/audit?tenant=${seeded.tenantId}&q=E2E-OPS`);
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Export CSV' }).click();
    const file = await download;
    const text = await (
      await file.createReadStream()
    )
      .toArray()
      .then((chunks) => Buffer.concat(chunks).toString());
    expect(text.split('\n')[0]).toBe(
      'time,tenant,actor_type,actor,crew_role,action,subject_type,subject_id,summary,trace_id,ip',
    );
    expect(text).toContain('Owner created shipment E2E-OPS');
  });

  test('requests, jobs and quality render', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    await operator(page, `/ops/requests?tenant=${seeded.tenantId}`);
    await expect(page.getByRole('table', { name: 'Request log' })).toContainText('POST /app/shipments/new');
    await page.goto('/ops/jobs');
    await expect(page.getByRole('navigation', { name: 'Job states' })).toBeVisible();
    await page.getByRole('link', { name: 'Scheduled' }).click();
    await expect(page.getByRole('table', { name: 'System schedules' })).toBeVisible();
    await page.goto('/ops/quality');
    await expect(page.getByRole('region', { name: 'Approval outcomes' })).toBeVisible();
  });

  test('clients and visitors cannot reach the console', async ({ page, request }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    // Visitors are sent to sign-in by the proxy; signed-in clients get a 404.
    const anonymous = await request.get('/ops/audit/export', { maxRedirects: 0 });
    expect(anonymous.status()).toBe(307);
    expect(anonymous.headers().location).toMatch(/\/login\?next=/);
    await signedIn(page, DEMO.faisal);
    const res = await page.goto('/ops/ai-calls');
    expect(res?.status()).toBe(404);
    expect((await page.request.get('/ops/audit/export')).status()).toBe(404);
  });
});
