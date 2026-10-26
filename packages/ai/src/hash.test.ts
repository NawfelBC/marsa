import { describe, expect, it } from 'vitest';
import { embedFixtureKey } from '@marsa/db';
import { fixtureKey, normalizeForFixture } from './hash';

const anchor = new Date('2026-10-27T05:46:00Z');

describe('fixture keys (06 §4, D21)', () => {
  it('ignores key order, volatile fields and whitespace in long text', () => {
    const a = { b: 1, a: 'x', traceId: 't1', body: `hello   ${'word '.repeat(20)}` };
    const b = { a: 'x', b: 1, traceId: 't2', body: `hello ${'word '.repeat(20)}` };
    expect(fixtureKey({ promptKey: 'k', promptVersion: 1, input: a })).toBe(
      fixtureKey({ promptKey: 'k', promptVersion: 1, input: b }),
    );
  });

  it('writes dates relative to the anchor so a shifted demo hashes the same', () => {
    const input = { eta: '2026-10-29T02:00:00.000Z', ready: '2026-10-29' };
    const shifted = { eta: '2026-11-28T02:00:00.000Z', ready: '2026-11-28' };
    const shiftedAnchor = new Date('2026-11-26T05:46:00Z');
    expect(fixtureKey({ promptKey: 'k', promptVersion: 1, input, anchor })).toBe(
      fixtureKey({ promptKey: 'k', promptVersion: 1, input: shifted, anchor: shiftedAnchor }),
    );
    expect(normalizeForFixture(input, anchor)).toEqual({
      eta: '{{anchor+1d +1214m}}',
      ready: '{{anchor+1d}}',
    });
    expect(normalizeForFixture(new Date('2026-10-27T05:46:00Z'), anchor)).toBe('{{anchor}}');
  });

  it('changes with the prompt version and the files', () => {
    const base = { promptKey: 'k', promptVersion: 1, input: {} };
    expect(fixtureKey(base)).not.toBe(fixtureKey({ ...base, promptVersion: 2 }));
    expect(fixtureKey({ ...base, fileShas: ['b', 'a'] })).toBe(fixtureKey({ ...base, fileShas: ['a', 'b'] }));
    expect(fixtureKey({ ...base, fileShas: ['a'] })).not.toBe(fixtureKey(base));
  });
});

describe('the embedding recording key', () => {
  it('core computes the same key as fixtureKey (the demo seed reads recorded vectors with it)', () => {
    for (const [text, taskType] of [
      ['Batha border', 'query'],
      [
        '# Hazardous cargo\nEvery   dangerous goods (DG) shipment to Saudi Arabia needs the shipper DG declaration and more text',
        'document',
      ],
    ] as const)
      expect(embedFixtureKey(text, taskType, 768)).toBe(
        fixtureKey({ promptKey: 'embed', promptVersion: 1, input: { text, dimensions: 768, taskType } }),
      );
  });
});
