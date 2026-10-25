import { describe, expect, it } from 'vitest';
import type { FieldResult } from './crosscheck';
import { fingerprintOf, mergeCheck, type StoredCheck } from './crosscheck-merge';

const row = (result: FieldResult['result'], bl = 18_400, pl = 18_040): FieldResult => ({
  field: 'gross_weight',
  result,
  severity: result === 'fail' ? 'crit' : result === 'warn' ? 'warn' : 'info',
  message: '',
  values: [
    { documentId: 'pl', docType: 'packing_list', label: 'Packing list', value: pl },
    { documentId: 'bl', docType: 'bill_of_lading', label: 'Draft Bill of Lading', value: bl },
  ],
  suspect: null,
  majority: null,
  digitsSwapped: false,
  lowConfidence: false,
});
const stored = (s: Partial<StoredCheck>, next = row('fail')): StoredCheck => ({
  result: 'fail',
  status: 'open',
  resolution: null,
  fingerprint: fingerprintOf(next.values),
  ...s,
});

describe('mergeCheck (B54)', () => {
  it('a first run inserts: matches are resolved, mismatches open', () => {
    expect(mergeCheck(null, row('pass'))).toEqual({ action: 'insert', result: 'pass', status: 'resolved' });
    expect(mergeCheck(null, row('fail'))).toEqual({ action: 'insert', result: 'fail', status: 'open' });
    expect(mergeCheck(null, row('warn'))).toEqual({ action: 'insert', result: 'warn', status: 'open' });
  });

  it('a corrected document resolves the open mismatch and keeps it on record (edge case 4)', () => {
    expect(mergeCheck(stored({}), row('pass', 18_040))).toMatchObject({
      action: 'update',
      result: 'fail',
      status: 'resolved',
      resolution: 'corrected_document',
      corrected: true,
    });
  });

  it('a mismatch still there stays open with the newest values', () => {
    expect(mergeCheck(stored({}), row('fail', 18_500))).toMatchObject({
      action: 'update',
      status: 'open',
      reopened: false,
    });
  });

  it('a mismatch whose correction was requested keeps that while it stays open', () => {
    expect(mergeCheck(stored({ resolution: 'requested_amendment' }), row('fail'))).toMatchObject({
      status: 'open',
      resolution: 'requested_amendment',
    });
  });

  it('an accepted difference stays accepted until the values change', () => {
    const accepted = stored({ status: 'resolved', resolution: 'accepted_difference' });
    expect(mergeCheck(accepted, row('fail'))).toEqual({ action: 'keep' });
    expect(mergeCheck(accepted, row('fail', 18_500))).toMatchObject({
      action: 'update',
      status: 'open',
      reopened: true,
    });
  });

  it('a field that matched and now differs opens a mismatch', () => {
    const matched = stored({ result: 'pass', status: 'resolved' }, row('pass', 18_040));
    expect(mergeCheck(matched, row('fail'))).toMatchObject({
      action: 'update',
      result: 'fail',
      status: 'open',
      reopened: true,
    });
  });

  it('a corrected mismatch that comes back is reopened', () => {
    const corrected = stored({ status: 'resolved', resolution: 'corrected_document' });
    expect(mergeCheck(corrected, row('fail'))).toMatchObject({
      action: 'update',
      status: 'open',
      reopened: true,
    });
  });

  it('a field compared again after being dropped returns as a match', () => {
    expect(mergeCheck(stored({ result: 'pass', status: 'dismissed' }), row('pass', 18_040))).toMatchObject({
      action: 'update',
      result: 'pass',
      status: 'resolved',
    });
  });

  it('fingerprints ignore the order of documents', () => {
    const r = row('fail');
    expect(fingerprintOf([...r.values].reverse())).toBe(fingerprintOf(r.values));
  });
});

describe('mergeCheck: matches that stay matches', () => {
  it('keeps a resolved match resolved', () => {
    expect(mergeCheck(stored({ result: 'pass', status: 'resolved' }), row('pass', 18_040))).toMatchObject({
      action: 'update',
      result: 'pass',
      status: 'resolved',
      resolution: null,
    });
  });
  it('an accepted difference that now matches keeps its record', () => {
    expect(
      mergeCheck(stored({ status: 'resolved', resolution: 'accepted_difference' }), row('pass', 18_040)),
    ).toMatchObject({
      action: 'update',
      result: 'fail',
      status: 'resolved',
      resolution: 'accepted_difference',
    });
  });
});

describe('mergeCheck: review fixes', () => {
  it('a newer version without a usable value keeps the mismatch open (review H1)', () => {
    const open = stored({ docTypes: ['bill_of_lading', 'packing_list'] });
    const withoutBl = {
      ...row('pass'),
      values: row('pass').values.filter((v) => v.docType !== 'bill_of_lading'),
    };
    expect(mergeCheck(open, withoutBl)).toEqual({ action: 'keep' });
    expect(mergeCheck(open, row('pass', 18_040))).toMatchObject({ corrected: true });
  });

  it('a warning that becomes a hard mismatch is raised', () => {
    expect(mergeCheck(stored({ result: 'warn' }), row('fail'))).toMatchObject({ reopened: true });
  });

  it('an accepted row set aside and compared again unchanged shows as accepted', () => {
    expect(
      mergeCheck(stored({ status: 'dismissed', resolution: 'accepted_difference' }), row('fail')),
    ).toMatchObject({ action: 'update', status: 'resolved', resolution: 'accepted_difference' });
  });
});
