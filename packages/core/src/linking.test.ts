import { describe, expect, it } from 'vitest';
import { aiRefKind, decideCodeLink, isShipmentRelated, replyToIds } from './linking';
import { aiThresholds, confidenceBand } from './thresholds';

// 02 §3.1 steps 4–5 and edge case 3; 06 §8.3.

describe('decideCodeLink', () => {
  it('a reference link wins, even over a thread that names another shipment (edge case 3)', () => {
    expect(
      decideCodeLink('s-old', {
        decision: 'link',
        shipmentId: 's-new',
        kind: 'shipment_ref',
        alsoMentioned: [],
      }),
    ).toEqual({
      kind: 'link',
      shipmentId: 's-new',
      method: 'reference_match',
      confidence: 0.97,
      alsoMentioned: [],
    });
  });

  it('inherits the thread when no reference decides', () =>
    expect(decideCodeLink('s1', { decision: 'none' })).toEqual({
      kind: 'link',
      shipmentId: 's1',
      method: 'thread',
      confidence: 0.98,
      alsoMentioned: [],
    }));

  it('the thread settles a tie it is part of; otherwise a person chooses', () => {
    expect(decideCodeLink('s2', { decision: 'ambiguous', candidates: ['s1', 's2'] })).toMatchObject({
      kind: 'link',
      shipmentId: 's2',
      method: 'thread',
      alsoMentioned: ['s1'],
    });
    expect(decideCodeLink('s9', { decision: 'ambiguous', candidates: ['s1', 's2'] })).toEqual({
      kind: 'ambiguous',
      candidates: ['s1', 's2'],
    });
  });

  it('nothing found is nothing', () =>
    expect(decideCodeLink(null, { decision: 'none' })).toEqual({ kind: 'none' }));
});

describe('helpers', () => {
  it.each([
    ['shipment_update', true],
    ['document_submission', true],
    ['quote_request', false],
    ['marketing', false],
  ] as const)('isShipmentRelated(%s)', (c, expected) => expect(isShipmentRelated(c)).toBe(expected));

  it('maps reference kinds to the AI schema', () => {
    expect(aiRefKind('shipment_ref')).toBe('job_ref');
    expect(aiRefKind('bl')).toBe('mbl');
    expect(aiRefKind('container')).toBe('container');
    expect(aiRefKind('custom')).toBe('other');
  });

  it('reads In-Reply-To and References', () =>
    expect(
      replyToIds({ 'In-Reply-To': '<a@x>', References: '<root@x> <a@x>\r\n <b@x>', Subject: 'x' }),
    ).toEqual(['<a@x>', '<root@x>', '<b@x>']));
});

describe('thresholds (06 §8.3)', () => {
  it.each([
    [0.85, 'accepted'],
    [0.849, 'review'],
    [0.6, 'review'],
    [0.59, 'unused'],
  ] as const)('confidenceBand(%s)', (c, band) => expect(confidenceBand(c)).toBe(band));

  it('takes valid tenant overrides only', () =>
    expect(aiThresholds({ accepted: 0.9, review: 'x', classification: 2 })).toEqual({
      accepted: 0.9,
      review: 0.6,
      classification: 0.7,
    }));
});
