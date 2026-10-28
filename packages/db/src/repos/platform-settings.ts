import { eq } from 'drizzle-orm';
import { unwrap, type OperatorDb, type SystemDb } from '../scope';
import { platformSettings } from '../schema';

// Platform switches the operator flips in /ops. A key with no row falls back to its env default.

export const PLATFORM_SETTING_KEYS = ['gemini_paid_tier_confirmed'] as const;
export type PlatformSettingKey = (typeof PLATFORM_SETTING_KEYS)[number];

export async function getSetting(
  handle: SystemDb | OperatorDb,
  key: PlatformSettingKey,
): Promise<{ enabled: boolean; updatedBy: string | null; updatedAt: Date } | null> {
  // cross-tenant: not tenant-owned; a platform-wide switch.
  const [row] = await unwrap(handle)
    .select({
      enabled: platformSettings.enabled,
      updatedBy: platformSettings.updatedBy,
      updatedAt: platformSettings.updatedAt,
    })
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  return row ?? null;
}

export async function setSetting(op: OperatorDb, key: PlatformSettingKey, enabled: boolean, at: Date) {
  // cross-tenant: not tenant-owned; a platform-wide switch.
  await unwrap(op)
    .insert(platformSettings)
    .values({ key, enabled, updatedBy: op.operatorId, updatedAt: at })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { enabled, updatedBy: op.operatorId, updatedAt: at },
    });
}
