import { describe, expect, it } from 'vitest';
import {
  chargeableLabel,
  checksLabel,
  classifiedLabel,
  fieldsMatchLabel,
  foundCargoLabel,
  invoiceGapLabel,
  invoiceSumLabel,
  linkedLabel,
  matchingLabel,
  mismatchLabel,
  newMessageLabel,
  newMessageTitle,
  packagesText,
  quoteReadyLabel,
  ratesLabel,
  readingLabel,
  referencesLabel,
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

describe('every label also reads right with less to go on', () => {
  it('reading and new-message words for WhatsApp, without a sender or subject', () => {
    expect(readingLabel('whatsapp', null)).toBe('Reading the WhatsApp message');
    expect(readingLabel('email', null)).toBe('Reading the email');
    expect(newMessageTitle('whatsapp', null, null, 0)).toBe('WhatsApp');
    expect(newMessageTitle('email', 'MSC', null, 2)).toBe('Email from MSC · 2 attachments');
    expect(newMessageLabel('whatsapp', null, null)).toBe('New WhatsApp message');
  });

  it('cargo found: several sizes, containers, missing facts, nothing at all', () => {
    expect(
      foundCargoLabel({
        pieces: null,
        packageType: null,
        dimensions: [
          { l: 1, w: 1, h: 1, unit: null },
          { l: 2, w: 2, h: 2, unit: 'cm' },
        ],
        containers: [{ count: 2, type: '40HC' }],
        grossKg: null,
        readyDay: null,
      }),
    ).toBe('Found: 2 × 40HC · 2 sizes');
    expect(
      foundCargoLabel({
        pieces: 1,
        packageType: null,
        dimensions: [{ l: 1, w: 2, h: 3, unit: null }],
        grossKg: 5,
        readyDay: null,
      }),
    ).toBe('Found: 1 piece · 1×2×3 cm · 5 kg');
    expect(
      foundCargoLabel({ pieces: null, packageType: null, dimensions: [], grossKg: null, readyDay: null }),
    ).toBe('Found: the request');
    expect(packagesText(null, 'pallets')).toBeNull();
  });

  it('priced without a weight, a sheet without a name, checks that need a person', () => {
    expect(chargeableLabel(null, 'per container = AED 2,300')).toBe('Priced by per container');
    expect(ratesLabel({ sheet: null, from: 'JEA', to: 'MBA', options: 1 })).toBe(
      'Rate sheet · JEA → MBA · 1 option',
    );
    expect(checksLabel([{ result: 'pass' }, { result: 'fail', kind: 'margin_floor' }])).toBe(
      '1 of 2 checks passed · margin below floor',
    );
    expect(checksLabel([{ result: 'pass' }])).toBe('1 check passed');
  });

  it('matching, all fields, invoice gaps both ways, references beyond three, unsure reads', () => {
    expect(matchingLabel([])).toBe('Reading the fields');
    expect(matchingLabel(['packing list'])).toBe('Matching against packing list');
    expect(fieldsMatchLabel(12, 12)).toBe('All 12 fields match');
    expect(invoiceGapLabel(100_000, 0, 'AED')).toBe('Printed total 1,000.00 · matches its lines');
    expect(invoiceGapLabel(100_000, -5_000, 'AED')).toBe('Printed total 1,000.00 · AED 50 too low');
    expect(referencesLabel(['A', 'B', 'C', 'D', 'E'])).toBe('Found A, B, C and 2 more');
    expect(classifiedLabel('quote request', false)).toBe('Not sure what it is · a person will look');
  });
});
