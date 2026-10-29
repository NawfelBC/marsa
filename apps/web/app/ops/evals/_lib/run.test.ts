import { describe, expect, it } from 'vitest';
import { failedFields, pct } from './run';

describe('eval run helpers', () => {
  it('lists the failed fields of failed cases only', () => {
    const rows = failedFields([
      {
        caseId: '033',
        passed: false,
        aiCallId: 'call-1',
        fieldResults: {
          classification: { passed: true, expected: 'a', actual: 'a' },
          references: { passed: false, expected: [], actual: ['1x40HC'] },
        },
      },
      { caseId: '034', passed: true, aiCallId: null, fieldResults: { x: { passed: false } } },
    ]);
    expect(rows).toEqual([
      {
        key: '033-references',
        caseId: '033',
        field: 'references',
        expected: '[]',
        actual: '["1x40HC"]',
        aiCallId: 'call-1',
      },
    ]);
  });
  it('rounds percentages to a tenth', () => {
    expect(pct(0.98361)).toBe('98.4%');
    expect(pct(1)).toBe('100%');
  });
});
