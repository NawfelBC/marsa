import { rawDb, schema } from '@marsa/db/admin';
import { testDb } from '@marsa/db/testing';
import { expect, test } from '@playwright/test';
import { eq } from 'drizzle-orm';

test('liveness endpoint reports ok and every response carries a trace id', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({ status: 'ok', service: 'web' });
  expect(response.headers()['x-trace-id']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test('a valid incoming trace id is kept, an invalid one replaced', async ({ request }) => {
  const kept = await request.get('/api/health', { headers: { 'x-trace-id': '01JBCDEFGHJKMNPQRS7K2Q9XH4' } });
  expect(kept.headers()['x-trace-id']).toBe('01JBCDEFGHJKMNPQRS7K2Q9XH4');
  const replaced = await request.get('/api/health', { headers: { 'x-trace-id': '<script>' } });
  expect(replaced.headers()['x-trace-id']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test('unknown routes show the kit-styled not-found page', async ({ page }) => {
  const response = await page.goto('/does-not-exist');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: "This page doesn't exist" })).toBeVisible();
});

test('a server error shows the MR- reference of the failed request', async ({ page }) => {
  const response = await page.goto('/dev/boom');
  const traceId = response?.headers()['x-trace-id'] ?? '';
  expect(traceId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  const expected = `MR-${traceId.slice(-8, -4)}-${traceId.slice(-4)}`;
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong' })).toBeVisible();
  await expect(page.getByText(`Reference: ${expected}`)).toBeVisible();
  // The operator finds it: an error event with a fingerprint and a 500 in the request log (07 §3).
  const db = testDb();
  try {
    await expect
      .poll(async () => {
        const [errors, requests] = await Promise.all([
          rawDb(db).select().from(schema.errorEvents).where(eq(schema.errorEvents.traceId, traceId)),
          rawDb(db).select().from(schema.requestLog).where(eq(schema.requestLog.traceId, traceId)),
        ]);
        return {
          errors: errors.map((e) => [e.service, /^[0-9a-f]{16}$/.test(e.fingerprint)]),
          requests: requests.map((r) => [r.method, r.path, r.status]),
        };
      })
      .toEqual({ errors: [['web', true]], requests: [['GET', '/dev/boom', 500]] });
  } finally {
    await db.close();
  }
});

test('the readiness endpoint checks the database, migrations, queue and storage', async ({ request }) => {
  const response = await request.get('/api/health/ready');
  const body = await response.json();
  expect(body).toMatchObject({
    status: 'ready',
    checks: { database: { ok: true }, migrations: { ok: true }, queue: { ok: true }, storage: { ok: true } },
  });
  expect(response.status()).toBe(200);
});
