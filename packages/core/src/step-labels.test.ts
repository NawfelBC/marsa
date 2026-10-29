import { describe, expect, it } from 'vitest';
import {
  chargeableLabel,
  checksLabel,
  fieldsMatchLabel,
  foundCargoLabel,
  invoiceGapLabel,
  invoiceSumLabel,
  linkedLabel,
  matchingLabel,
  mismatchLabel,
  quoteReadyLabel,
  ratesLabel,
  readingLabel,
  requirementsLabel,
} from './step-labels';

describe('step labels (the Live page and replay words, from validated data)', () => {
  it('reads the design examples', () => {
    expect(readingLabel('email', 'Hassan Al Majid')).toBe('Reading email from Hassan Al Majid');
    expect(readingLabel('whatsapp', null)).toBe('Reading the WhatsApp message');
    expect(
      foundCargoLabel({
        pieces: 3,
        packageType: 'Pallets',
        dimensions: [{ l: 120, w: 80, h: 100, unit: 'cm' }],
        grossKg: 420,
        readyDay: 'Thu',
      }),
    ).toBe('Found: 3 pallets · 120×80×100 cm · 420 kg · ready Thu');
    expect(chargeableLabel(480, '3 × 120×80×100 ÷ 6,000')).toBe(
      'Chargeable weight 480 kg (3 × 120×80×100 ÷ 6,000)',
    );
    expect(ratesLabel({ sheet: 'Air rate sheet Oct v3', from: 'DXB', to: 'FRA', options: 2 })).toBe(
      'Air rate sheet Oct v3 · DXB → FRA · 2 options',
    );
    expect(
      checksLabel([
        { result: 'pass' },
        { result: 'pass' },
        { result: 'pass' },
        { result: 'pass', kind: 'margin_floor' },
      ]),
    ).toBe('4 checks passed · margin above floor');
    expect(quoteReadyLabel(581600, 'AED')).toBe('Quote ready · AED 5,816');
    expect(matchingLabel(['packing list', 'commercial invoice'])).toBe(
      'Matching against packing list and commercial invoice',
    );
    expect(fieldsMatchLabel(11, 12)).toBe('11 of 12 fields match');
    expect(
      mismatchLabel(
        'Gross weight',
        { doc: 'B/L', value: '18,400 kg' },
        { doc: 'packing list', value: '18,040 kg' },
      ),
    ).toBe('Gross weight: B/L 18,400 kg vs packing list 18,040 kg');
    expect(invoiceSumLabel(317000, 15850, 332850, 'AED')).toBe('Lines 3,170.00 + VAT 158.50 = 3,328.50');
    expect(invoiceGapLabel(547850, 215000, 'AED')).toBe('Printed total 5,478.50 · AED 2,150 too high');
    expect(linkedLabel('KCS-10318', 'Al Noor Trading')).toBe('Linked to KCS-10318 · Al Noor Trading');
    expect(requirementsLabel(7, 'customs')).toBe('Checking the 7 documents customs needs');
  });

  it('leaves out what is not known instead of guessing', () => {
    expect(
      foundCargoLabel({ pieces: null, packageType: null, dimensions: [], grossKg: 420, readyDay: null }),
    ).toBe('Found: 420 kg');
    expect(
      foundCargoLabel({ pieces: null, packageType: null, dimensions: [], grossKg: null, readyDay: null }),
    ).toBe('Found: the request');
    expect(chargeableLabel(null, 'per container')).toBe('Priced by per container');
    expect(chargeableLabel(480, '3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable')).toBe(
      'Chargeable weight 480 kg (3 × 120×80×100 cm ÷ 6,000)',
    );
    expect(checksLabel([{ result: 'pass' }, { result: 'warn', kind: 'margin_floor' }])).toBe(
      '1 of 2 checks passed · margin below floor',
    );
    expect(fieldsMatchLabel(6, 6)).toBe('All 6 fields match');
    expect(invoiceGapLabel(100000, 0, 'AED')).toBe('Printed total 1,000.00 · matches its lines');
    expect(linkedLabel('KCS-1', null)).toBe('Linked to KCS-1');
    expect(
      foundCargoLabel({ pieces: 1, packageType: 'carton', dimensions: [], grossKg: null, readyDay: null }),
    ).toBe('Found: 1 carton');
  });
});
