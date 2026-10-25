import { describe, expect, it } from 'vitest';
import { postValidate } from './hooks';

const input = {
  message: {
    subject: 'Where is my cargo?',
    summary: null,
    from: { address: 'a@b.ae', name: null },
    references: [],
  },
  candidates: [
    {
      shipmentId: 's1',
      ref: 'KCS-10318',
      customer: 'Al Noor',
      route: 'Ningbo → Jebel Ali',
      mode: 'sea_fcl',
      eta: '2026-10-29',
      keyRefs: [],
    },
  ],
};

describe('message.link_shipment post-check (06 §10)', () => {
  it('keeps a candidate', () => {
    const r = postValidate(
      'message.link_shipment',
      { shipmentId: 's1', confidence: 0.9, reason: 'Same customer and route' },
      input,
      new Date(),
    );
    expect(r).toEqual({
      ok: true,
      data: { shipmentId: 's1', confidence: 0.9, reason: 'Same customer and route' },
      confidence: 0.9,
    });
  });

  it('turns an id outside the candidates into null with zero confidence', () => {
    const r = postValidate(
      'message.link_shipment',
      { shipmentId: 's9', confidence: 0.95, reason: 'Guess' },
      input,
      new Date(),
    );
    expect(r).toMatchObject({ ok: true, data: { shipmentId: null }, confidence: 0 });
  });

  it('keeps an honest "none"', () => {
    const r = postValidate(
      'message.link_shipment',
      { shipmentId: null, confidence: 0.8, reason: 'No match' },
      input,
      new Date(),
    );
    expect(r).toMatchObject({ ok: true, data: { shipmentId: null }, confidence: 0.8 });
  });
});
