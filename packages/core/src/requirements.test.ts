import { describe, expect, it } from 'vitest';
import { generateRequirements, type RequirementFacts } from './requirements';

const base: RequirementFacts = {
  mode: 'sea_fcl',
  direction: 'import',
  stage: 'in_transit',
  isInsured: true,
  isRegulated: false,
  weBookedMainFreight: false,
  requiresCertificateOfOrigin: true,
  originCode: 'CNNGB',
  bookedAt: new Date('2026-10-02T06:00:00Z'),
  etd: new Date('2026-10-12T14:00:00Z'),
  eta: new Date('2026-10-29T02:00:00Z'),
  ata: null,
};

describe('generateRequirements (03 §8, D26)', () => {
  it('KCS-10318 (CIF, insured, CoO customer): 6 at sea, the delivery order joins at arrival', () => {
    const rows = generateRequirements(base);
    expect(rows.map((r) => r.docType).sort()).toEqual(
      [
        'arrival_notice',
        'bill_of_lading',
        'certificate_of_origin',
        'commercial_invoice',
        'insurance_certificate',
        'packing_list',
      ].sort(),
    );
    const invoice = rows.find((r) => r.docType === 'commercial_invoice')!;
    expect(invoice.dueAt).toEqual(new Date('2026-10-26T02:00:00Z')); // 3 days before ETA
    const arrived = generateRequirements({
      ...base,
      stage: 'arrived',
      ata: new Date('2026-10-29T04:00:00Z'),
    });
    expect(arrived.map((r) => r.docType)).toContain('delivery_order');
  });

  it('adds the booking confirmation only when we booked the main freight', () => {
    expect(generateRequirements(base).some((r) => r.docType === 'booking_confirmation')).toBe(false);
    expect(
      generateRequirements({ ...base, weBookedMainFreight: true }).some(
        (r) => r.docType === 'booking_confirmation',
      ),
    ).toBe(true);
  });

  it('leaves due dates empty when the anchor date is unknown, and follows exports for cross-trade', () => {
    const rows = generateRequirements({ ...base, direction: 'cross_trade', etd: null, stage: 'booked' });
    expect(rows.find((r) => r.docType === 'commercial_invoice')?.dueAt).toBeNull();
    expect(rows.some((r) => r.docType === 'shipping_instructions')).toBe(true);
  });

  it('switches regulated and GCC-origin rows by facts', () => {
    const road = generateRequirements({ ...base, mode: 'road', direction: 'export', originCode: 'AEJEA' });
    expect(road.some((r) => r.docType === 'certificate_of_origin')).toBe(true);
    const roadNonGcc = generateRequirements({
      ...base,
      mode: 'road',
      direction: 'export',
      originCode: 'TRIST',
    });
    expect(roadNonGcc.some((r) => r.docType === 'certificate_of_origin')).toBe(false);
    const air = generateRequirements({
      ...base,
      mode: 'air',
      direction: 'export',
      isRegulated: true,
      originCode: null,
    });
    expect(road.length).toBeGreaterThan(0);
    expect(air.some((r) => r.docType === 'permit')).toBe(true);
    const notRegulated = generateRequirements({
      ...base,
      mode: 'air',
      direction: 'export',
      isRegulated: false,
    });
    expect(notRegulated.some((r) => r.docType === 'permit')).toBe(false);
  });
});
