import type { PricingRequest } from '@marsa/core/freight';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { describe, expect, it } from 'vitest';
import { chargeableFor } from './price-quote';

// The kilograms per-kg charges are priced on (B150): the chargeable kg by air, the gross kg by sea, never
// the W/M or the number of containers.

const base: PricingRequest = {
  mode: 'sea_fcl',
  originCode: 'AEJEA',
  destinationCode: 'INNSA',
  direction: 'export',
  incoterm: 'CIF',
  pieces: [],
  pieceCount: null,
  grossKg: 20_000,
  volumeCbm: null,
  readyDate: '2026-11-02',
  containers: [
    { type: '20GP', count: 2, unit: 'per_20' },
    { type: '40HC', count: 1, unit: 'per_40hc' },
  ],
};

describe('chargeableFor: the weight per-kg charges use', () => {
  it.each<
    [string, Partial<PricingRequest>, { qty: number; chargeableKg: number | null; chargeKg: number | null }]
  >([
    ['FCL: containers, gross kg', {}, { qty: 3, chargeableKg: null, chargeKg: 20_000 }],
    [
      'LCL: W/M, gross kg',
      { mode: 'sea_lcl', containers: [], grossKg: 3_000, volumeCbm: 0.8 },
      { qty: 3, chargeableKg: null, chargeKg: 3_000 },
    ],
    ['FCL without a weight: none', { grossKg: null }, { qty: 3, chargeableKg: null, chargeKg: null }],
    [
      'air: the chargeable kg',
      { mode: 'air', containers: [], grossKg: 420, pieces: [{ l: 120, w: 80, h: 100, qty: 3 }] },
      { qty: 480, chargeableKg: 480, chargeKg: 480 },
    ],
  ])('%s', (_name, over, expected) => {
    expect(chargeableFor({ ...base, ...over }, DEFAULT_RULES)).toMatchObject(expected);
  });
});
