import type { FieldResult } from '@marsa/core/crosscheck';
import { fingerprintOf } from '@marsa/core/crosscheck-merge';
import { and, eq, inArray, lt } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { checks, documentRequirements, shipments } from '../schema';

/** What a cross-check row stores about its comparison (B54), shared by the repository and the seed. */
export function checkDetails(r: FieldResult, now: Date): Record<string, unknown> {
  return {
    values: r.values,
    suspect: r.suspect,
    // The shipment list names the document at fault ("Weight mismatch on B/L").
    docType: r.values.find((v) => v.documentId !== null && v.documentId === r.suspect)?.docType ?? null,
    majority: r.majority,
    digitsSwapped: r.digitsSwapped,
    lowConfidence: r.lowConfidence,
    currentResult: r.result,
    fingerprint: fingerprintOf(r.values),
    checkedAt: now.toISOString(),
  };
}

/** Another open failed check or an overdue required document keeps a shipment flagged (02 §2.7). */
export async function otherBlocker(tx: TenantDb, shipmentId: string, now: Date): Promise<boolean> {
  const [check] = await unwrap(tx)
    .select({ id: checks.id })
    .from(checks)
    .where(
      tenantWhere(
        tx,
        checks.tenantId,
        eq(checks.subjectType, 'shipment'),
        eq(checks.subjectId, shipmentId),
        eq(checks.status, 'open'),
        eq(checks.result, 'fail'),
      ),
    )
    .limit(1);
  if (check) return true;
  const [overdue] = await unwrap(tx)
    .select({ id: documentRequirements.id })
    .from(documentRequirements)
    .where(
      tenantWhere(
        tx,
        documentRequirements.tenantId,
        eq(documentRequirements.shipmentId, shipmentId),
        eq(documentRequirements.status, 'missing'),
        lt(documentRequirements.dueAt, now),
      ),
    )
    .limit(1);
  return Boolean(overdue);
}

/** After a person resolved a shipment's mismatches: the flag clears when nothing else blocks it. */
export async function clearMismatchFlag(tx: TenantDb, shipmentId: string, now: Date): Promise<void> {
  if (await otherBlocker(tx, shipmentId, now)) return;
  await unwrap(tx)
    .update(shipments)
    .set({ statusFlag: 'ok', updatedAt: now })
    .where(
      and(
        tenantWhere(tx, shipments.tenantId, eq(shipments.id, shipmentId)),
        // Only a flag a mismatch could have raised.
        inArray(shipments.statusFlag, ['attention', 'blocked']),
      ),
    );
}
