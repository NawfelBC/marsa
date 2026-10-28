import { asOperator, platformSettingsRepo } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestUser, testDb } from '@marsa/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { paidTierCheck } from './runtime';

// The /ops "Gemini paid tier confirmed" switch reaches callAi() without a restart (06 §3).

const db = testDb();

afterAll(async () => {
  await rawDb(db).delete(schema.platformSettings);
  await db.close();
});

describe('paidTierCheck', () => {
  it('skips the read outside deployed environments', () => {
    expect(paidTierCheck({ APP_ENV: 'development', GEMINI_PAID_TIER_CONFIRMED: false }, db)).toBe(false);
  });

  it('follows the env until the operator sets the switch, then the switch', async () => {
    await rawDb(db).delete(schema.platformSettings);
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    const check = paidTierCheck({ APP_ENV: 'production', GEMINI_PAID_TIER_CONFIRMED: false }, db, 0);
    if (typeof check !== 'function') throw new Error('expected a live check in production');

    expect(await check()).toBe(true);
    await platformSettingsRepo.setSetting(op, 'gemini_paid_tier_confirmed', true, new Date());
    expect(await check()).toBe(false);
    await platformSettingsRepo.setSetting(op, 'gemini_paid_tier_confirmed', false, new Date());
    expect(await check()).toBe(true);
    expect(await platformSettingsRepo.getSetting(op, 'gemini_paid_tier_confirmed')).toMatchObject({
      enabled: false,
      updatedBy: operator.id,
    });
  });
});
