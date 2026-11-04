import { anchorDate, at, type Anchor } from '@marsa/core/anchor';
import { DEMO_ADVISORIES, MERIDIAN, MERIDIAN_NAME } from '@marsa/fixtures';
import type { Database } from '../client';
import * as s from '../schema';

// Disruption Watch's two demo advisories (M16, B264), already read: what they touch is worked out live
// from the seeded quotes and shipments on Meridian, and their notices are drafted when someone asks.

export async function insertAdvisories(
  database: Database,
  input: { tenantId: string; anchor: Anchor; organizations: Record<string, string> },
): Promise<void> {
  const { tenantId, anchor } = input;
  for (const a of DEMO_ADVISORIES) {
    const created = at(anchor, { days: a.advisoryDay, at: '08:10' });
    await database.insert(s.advisories).values({
      tenantId,
      source: 'seed',
      status: 'read',
      pastedText: a.text,
      carrierName: MERIDIAN_NAME,
      carrierOrgId: input.organizations[MERIDIAN] ?? null,
      title: a.title,
      advisoryDate: anchorDate(anchor, a.advisoryDay),
      effectiveDate: anchorDate(anchor, a.effectiveDay),
      items: a.items.map(({ effectiveDay, ...i }) => ({
        ...i,
        effectiveDate: effectiveDay === null ? null : anchorDate(anchor, effectiveDay),
      })),
      createdAt: created,
      updatedAt: created,
    });
  }
}
