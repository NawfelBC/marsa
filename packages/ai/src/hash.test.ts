import { describe, expect, it } from 'vitest';
import { embedFixtureKey } from '@marsa/db';
import { fixtureKey, normalizeForFixture, shiftAnswerDates } from './hash';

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

  it('hashes a date with its weekday as the date, so a reset on another weekday still matches', () => {
    const tuesday = { messageDate: '2026-10-27 (Tuesday)' };
    const thursday = { messageDate: '2026-11-26 (Thursday)' };
    const later = new Date('2026-11-26T05:46:00Z');
    expect(fixtureKey({ promptKey: 'k', promptVersion: 1, input: tuesday, anchor })).toBe(
      fixtureKey({ promptKey: 'k', promptVersion: 1, input: thursday, anchor: later }),
    );
    // Calendar dates count from the anchor's instant, as plain dates do (midnight is "anchor-1d").
    expect(normalizeForFixture(tuesday, anchor)).toEqual({ messageDate: '{{anchor-1d}}' });
    // The key before this rule, for recordings made before it.
    expect(normalizeForFixture(tuesday, anchor, true)).toEqual(tuesday);
    // Without an anchor (not a demo) nothing is rewritten.
    expect(normalizeForFixture(tuesday)).toEqual(tuesday);
  });

  it('dates written by code move with the anchor; what a customer or document wrote is hashed as is', () => {
    const later = new Date('2026-11-26T05:46:00Z');
    const before = { keyDate: 'arrives on Thursday 29 October', attachmentsText: 'Date 27 October 2026' };
    const after = { keyDate: 'arrives on Saturday 28 November', attachmentsText: 'Date 27 October 2026' };
    expect(fixtureKey({ promptKey: 'k', promptVersion: 1, input: before, anchor })).toBe(
      fixtureKey({ promptKey: 'k', promptVersion: 1, input: after, anchor: later }),
    );
    expect(normalizeForFixture(before, anchor)).toEqual({
      keyDate: 'arrives on {{day+2}}',
      attachmentsText: 'Date 27 October 2026',
    });
    expect(normalizeForFixture(before, anchor, true)).toEqual(before);
  });

  it('moves the dates of a recorded answer by whole days, leaving everything else', () => {
    const answer = {
      readyDate: { value: '2026-10-28', source: { quote: 'tomorrow' } },
      at: '2026-10-27T05:46:00.000Z',
      lines: [{ amount: 12.5, note: 'valid to 2026-10-31' }],
    };
    expect(shiftAnswerDates(answer, 30)).toEqual({
      readyDate: { value: '2026-11-27', source: { quote: 'tomorrow' } },
      at: '2026-11-26T05:46:00.000Z',
      lines: [{ amount: 12.5, note: 'valid to 2026-10-31' }],
    });
    expect(shiftAnswerDates(answer, 0)).toBe(answer);
    expect(shiftAnswerDates('2026-10-28', -30)).toBe('2026-09-28');
    // Text dates in a draft move too; an evidence quote keeps the source's words.
    expect(
      shiftAnswerDates(
        { body: 'Valid until Sat 31 Oct.', readyDate: { quote: 'ready 29 October', value: '2026-10-29' } },
        30,
        anchor,
      ),
    ).toEqual({
      body: 'Valid until Mon 30 Nov.',
      readyDate: { quote: 'ready 29 October', value: '2026-11-28' },
    });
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
