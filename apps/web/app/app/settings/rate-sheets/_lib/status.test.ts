import { describe, expect, it } from 'vitest';
import { sheetStatus, validityText } from './status';

describe("a rate sheet's state", () => {
  const today = '2026-11-05';
  it.each([
    [{ status: 'active', validTo: null }, 'Current'],
    [{ status: 'active', validTo: '2026-11-13' }, 'Current'],
    [{ status: 'active', validTo: '2026-11-12' }, 'Renew soon'],
    [{ status: 'active', validTo: '2026-11-05' }, 'Renew soon'],
    [{ status: 'active', validTo: '2026-11-04' }, 'Expired'],
    [{ status: 'expired', validTo: null }, 'Expired'],
    [{ status: 'importing', validTo: null }, 'Importing'],
    [{ status: 'failed', validTo: null }, 'Failed'],
  ] as const)('%o → %s', (sheet, text) => {
    expect(sheetStatus(sheet, today).text).toBe(text);
  });

  it('validity in words', () => {
    expect(validityText({ validFrom: '2026-10-10', validTo: '2026-11-11' })).toBe('10 Oct to 11 Nov');
    expect(validityText({ validFrom: null, validTo: '2026-11-11' })).toBe('To 11 Nov');
    expect(validityText({ validFrom: '2026-10-01', validTo: null })).toBe('No expiry');
  });
});
