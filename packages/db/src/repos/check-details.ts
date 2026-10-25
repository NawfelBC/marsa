import type { FieldResult } from '@marsa/core/crosscheck';
import { fingerprintOf } from '@marsa/core/crosscheck-merge';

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
