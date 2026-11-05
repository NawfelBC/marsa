import { describe, expect, it } from 'vitest';
import { embedFixtureKey } from '@marsa/db';
import { fixtureKey, normalizeForFixture, shiftAnswerDates, shiftWrittenDates } from './hash';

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
    expect(normalizeForFixture(input, anchor)).toEqual({ eta: '{{day+2}}', ready: '{{anchor+1d}}' });
    // Before the calendar-day rule (recordings made earlier are found by this key).
    expect(normalizeForFixture(input, anchor, true)).toEqual({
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

  it('moves only the dates in what a customer or document wrote, for the templated-email key', () => {
    const input = {
      bodyText: 'Cargo ready: Sun 29 Nov, valid until 24 December 2026',
      attachments: [{ pageText: 'Valid until Thu 24 Dec' }],
      keyDate: 'Sun 29 Nov',
      ready: '2026-11-29',
    };
    expect(shiftWrittenDates(input, -28, new Date('2026-11-24T05:46:00Z'))).toEqual({
      bodyText: 'Cargo ready: Sun 1 Nov, valid until 26 November 2026',
      attachments: [{ pageText: 'Valid until Thu 26 Nov' }],
      keyDate: 'Sun 29 Nov',
      ready: '2026-11-29',
    });
    // ISO dates inside code's text move too; a value that is a date alone is already anchor-relative.
    expect(
      shiftWrittenDates(
        {
          cargo: '2 × 20ft, paint, ready 2026-11-29',
          ready: '2026-11-29',
          messageDate: '2026-11-23 (Monday)',
        },
        -28,
        new Date('2026-11-24T05:46:00Z'),
      ),
    ).toEqual({
      cargo: '2 × 20ft, paint, ready 2026-11-01',
      ready: '2026-11-29',
      messageDate: '2026-11-23 (Monday)',
    });
    expect(shiftWrittenDates(input, 0, anchor)).toBe(input);
  });

  it('hashes clock words as a placeholder, so a demo run at another time of day finds the draft', () => {
    const at = (deadline: string) =>
      fixtureKey({ promptKey: 'k', promptVersion: 1, input: { deadline, partner: 'x' }, anchor });
    expect(at('13:47 Dubai time today')).toBe(at('07:31 Dubai time tomorrow'));
    expect(at('13:47 Dubai time today')).toBe(at('13:00 بتوقيت دبي غداً'));
    expect(normalizeForFixture({ deadline: '13:47 Dubai time today' }, anchor)).toEqual({
      deadline: '{{deadline}}',
    });
    // Recordings made before keep their key (found by the legacy key).
    expect(normalizeForFixture({ deadline: '13:47 Dubai time today' }, anchor, true)).toEqual({
      deadline: '13:47 Dubai time today',
    });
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

  it('a reset at another time of day hashes the same', () => {
    const at0946 = { eta: '2026-10-28T04:00:00.000Z' };
    const at1530 = new Date('2026-10-27T11:30:00Z');
    expect(fixtureKey({ promptKey: 'k', promptVersion: 1, input: at0946, anchor })).toBe(
      fixtureKey({ promptKey: 'k', promptVersion: 1, input: at0946, anchor: at1530 }),
    );
  });

  it('an extracted date stays as the document says; a relative one moves', () => {
    const answer = {
      invoiceDate: { value: '2026-10-27', confidence: 0.9, source: { quote: 'Date 27/10/2026' } },
      readyDate: { value: '2026-10-28', confidence: 0.9, source: { quote: 'ready tomorrow' } },
    };
    expect(shiftAnswerDates(answer, 30, anchor)).toEqual({
      invoiceDate: answer.invoiceDate,
      readyDate: { value: '2026-11-27', confidence: 0.9, source: { quote: 'ready tomorrow' } },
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

describe('a rate request reference is a counter (B252)', () => {
  it('"[RR-1002]" and "[RR-1004]" give the same key', () => {
    const a = normalizeForFixture({ subject: 'RE: [RR-1002] Rate request' });
    const b = normalizeForFixture({ subject: 'RE: [RR-1004] Rate request' });
    expect(a).toEqual(b);
    expect(a).toEqual({ subject: 'RE: [RR-n] Rate request' });
  });
});

describe('attachment sizes (M16)', () => {
  it('are not part of the key: a file rendered with the day’s dates keeps its recording', () => {
    const at = (sizeBytes: number) => ({ attachments: [{ filename: 'offer.xlsx', sizeBytes }] });
    const key = (input: unknown, keepSizes = false) =>
      fixtureKey({ promptKey: 'message.classify', promptVersion: 1, input, keepSizes });
    expect(key(at(6808))).toBe(key(at(6811)));
    // The key recordings made before M16 were stored under still has them.
    expect(key(at(6808), true)).not.toBe(key(at(6811), true));
  });
});
