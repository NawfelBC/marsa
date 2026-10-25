import { describe, expect, it } from 'vitest';
import { fieldDiff } from './diff';

describe('fieldDiff', () => {
  it('marks changed, added, removed and unchanged leaves', () => {
    const rows = fieldDiff(
      {
        classification: 'quote_request',
        confidence: 0.9,
        references: [{ kind: 'mbl', value: 'X' }],
        notes: null,
      },
      { classification: 'booking', confidence: 0.9, references: [], urgency: 'low' },
    );
    expect(Object.fromEntries(rows.map((r) => [r.path, r.state]))).toEqual({
      classification: 'changed',
      confidence: 'same',
      'references.0.kind': 'removed',
      'references.0.value': 'removed',
      notes: 'removed',
      references: 'added',
      urgency: 'added',
    });
    expect(rows.find((r) => r.path === 'classification')).toMatchObject({
      before: '"quote_request"',
      after: '"booking"',
    });
  });

  it('handles scalars and missing sides', () => {
    expect(fieldDiff('a', 'a')).toEqual([{ path: '(root)', before: '"a"', after: '"a"', state: 'same' }]);
    expect(
      fieldDiff(null, { x: 1 })
        .map((r) => r.state)
        .sort(),
    ).toEqual(['added', 'removed']);
  });
});
