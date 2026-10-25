import type { CheckResolution, CheckResult, CheckStatus } from './enums';
import type { FieldResult } from './crosscheck';

// A shipment's cross-check keeps one row per field through its life (DECISIONS B54), so a mismatch is
// counted once however often the documents are checked, a corrected document resolves it, and a
// difference a person accepted stays accepted until the values change.

export interface StoredCheck {
  result: CheckResult;
  status: CheckStatus;
  resolution: CheckResolution | null;
  /** The compared values when the row was last written. */
  fingerprint: string;
  /** Document types that gave a value then (the shipment record excluded). */
  docTypes?: string[];
}

export type CheckWrite =
  | { action: 'insert'; result: CheckResult; status: CheckStatus }
  | {
      action: 'update';
      result: CheckResult;
      status: CheckStatus;
      resolution: CheckResolution | null;
      /** The row was a mismatch and is not one now (or the other way round). */
      reopened: boolean;
      corrected: boolean;
    }
  | { action: 'keep' };

/** The values a row compared, order-free: the same documents saying the same thing give the same print. */
export function fingerprintOf(values: FieldResult['values']): string {
  return values
    .map((v) => `${v.docType}=${JSON.stringify(v.value)}`)
    .sort()
    .join('|');
}

export function mergeCheck(existing: StoredCheck | null, next: FieldResult): CheckWrite {
  const fingerprint = fingerprintOf(next.values);
  if (!existing)
    return { action: 'insert', result: next.result, status: next.result === 'pass' ? 'resolved' : 'open' };
  const wasMismatch = existing.result !== 'pass';
  if (next.result === 'pass') {
    if (existing.status === 'open' && wasMismatch) {
      // Corrected only when every document in the mismatch still shows the value: a newer version read
      // too unclearly (or without the field) must not make the mismatch disappear (06 §8.3).
      const now = new Set(next.values.filter((v) => v.documentId !== null).map((v) => v.docType));
      if ((existing.docTypes ?? []).some((t) => !now.has(t))) return { action: 'keep' };
      // The caught mismatch stays on record; the newer document fixed it.
      return {
        action: 'update',
        result: existing.result,
        status: 'resolved',
        resolution: 'corrected_document',
        reopened: false,
        corrected: true,
      };
    }
    return {
      action: 'update',
      result: wasMismatch ? existing.result : 'pass',
      status: existing.status === 'dismissed' ? 'resolved' : existing.status,
      resolution: existing.resolution,
      reopened: false,
      corrected: false,
    };
  }
  if (existing.status === 'open') {
    // A correction already asked for stays asked for. A warning that became a hard mismatch is raised.
    return {
      action: 'update',
      result: next.result,
      status: 'open',
      resolution: existing.resolution,
      reopened: existing.result === 'warn' && next.result === 'fail',
      corrected: false,
    };
  }
  const accepted = existing.resolution === 'accepted_difference' || existing.resolution === 'false_positive';
  if (accepted && existing.fingerprint === fingerprint) {
    // Still accepted; a row that was set aside while the field was not compared shows again.
    return existing.status === 'resolved'
      ? { action: 'keep' }
      : {
          action: 'update',
          result: existing.result,
          status: 'resolved',
          resolution: existing.resolution,
          reopened: false,
          corrected: false,
        };
  }
  return {
    action: 'update',
    result: next.result,
    status: 'open',
    resolution: null,
    reopened: true,
    corrected: false,
  };
}
