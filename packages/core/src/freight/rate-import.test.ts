import { describe, expect, it } from 'vitest';
import { headerSignature, parseRateRows, proposeMapping, templateFits } from './rate-import';

const AIR_HEADERS = [
  'Origin',
  'Destination',
  'Via',
  'Carrier',
  'Transit days',
  'Currency',
  'MIN',
  '-45',
  '+45',
  '+100',
  '+300',
  '+500',
  '+1000',
  'FSC',
  'SSC',
  'Valid from',
  'Valid to',
];
const sheet = {
  mode: 'air' as const,
  currency: 'AED',
  validFrom: '2026-10-01',
  validTo: '2026-10-31',
  headerRow: 1,
};

describe('rate sheet import (02 §2.11.2)', () => {
  it('proposes the mapping of a Format A air sheet', () => {
    expect(proposeMapping(AIR_HEADERS)).toEqual({
      0: 'origin',
      1: 'destination',
      2: 'via',
      3: 'carrier',
      4: 'transitDays',
      5: 'currency',
      6: 'min',
      7: 'break:0',
      8: 'break:45',
      9: 'break:100',
      10: 'break:300',
      11: 'break:500',
      12: 'break:1000',
      13: 'fsc',
      14: 'ssc',
      15: 'validFrom',
      16: 'validTo',
    });
  });

  it('container columns and unknown headers', () => {
    expect(proposeMapping(['POL', 'POD', "20'", "40'", '40HC', 'Remarks'])).toEqual({
      0: 'origin',
      1: 'destination',
      2: 'per_20',
      3: 'per_40',
      4: 'per_40hc',
      5: null,
    });
    // A header used twice keeps its first column.
    expect(proposeMapping(['Origin', 'From'])).toEqual({ 0: 'origin', 1: null });
  });

  it('tariff notation: a plain "45" or "100" header is the band from that weight, not the normal rate', () => {
    expect(proposeMapping(['Origin', 'Destination', 'M', 'N', '45', '100', '300'])).toMatchObject({
      3: 'break:0',
      4: 'break:45',
      5: 'break:100',
      6: 'break:300',
    });
    // Container sizes keep their own meaning.
    expect(proposeMapping(['POL', 'POD', '20', '40'])).toMatchObject({ 2: 'per_20', 3: 'per_40' });
  });

  it('the signature ignores case and punctuation', () => {
    expect(headerSignature(['Origin ', 'Dest.', '+45 kg'])).toBe(
      headerSignature(['origin', 'DEST', '+45 KG']),
    );
  });

  it('a saved template is not applied when a blank column shifts the mapped ones', () => {
    const saved = { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'per_40', 4: 'per_40hc' } as const;
    expect(templateFits(['POL', 'POD', '20GP', '40GP', '40HC'], saved)).toBe(true);
    // Same signature (blanks are not part of it), but 20GP now sits in column 3.
    expect(headerSignature(['POL', 'POD', '', '20GP', '40GP', '40HC'])).toBe(
      headerSignature(['POL', 'POD', '20GP', '40GP', '40HC']),
    );
    expect(templateFits(['POL', 'POD', '', '20GP', '40GP', '40HC'], saved)).toBe(false);
    // A blank column after the last mapped one moves nothing.
    expect(templateFits(['POL', 'POD', '20GP', '40GP', '40HC', ''], saved)).toBe(true);
  });

  it('parses the Q-1194 rows into rates with surcharges', () => {
    const r = parseRateRows(
      [
        [
          'DXB',
          'FRA',
          'direct',
          'Lufthansa Cargo',
          '1',
          'AED',
          '350',
          '15.80',
          '12.40',
          '10.60',
          '9.20',
          '8.90',
          '8.40',
          '1.85',
          '0.45',
          '',
          '',
        ],
        [
          'DXB',
          'FRA',
          'Doha',
          'Qatar Airways Cargo',
          '2',
          'AED',
          '300',
          '13.90',
          '10.80',
          '8.90',
          '7.60',
          '7.35',
          '6.95',
          '1.85',
          '0.45',
          '2026-10-01',
          '2026-10-31',
        ],
      ],
      proposeMapping(AIR_HEADERS),
      sheet,
    );
    expect(r.errors).toEqual([]);
    expect(r.lanes).toBe(1);
    expect(r.rates[0]).toMatchObject({
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      viaCode: null,
      routing: 'direct',
      unit: 'per_kg',
      minChargeMinor: 35_000,
      breaks: [
        { minQty: 0, priceMinor: 1580 },
        { minQty: 45, priceMinor: 1240 },
        { minQty: 100, priceMinor: 1060 },
        { minQty: 300, priceMinor: 920 },
        { minQty: 500, priceMinor: 890 },
        { minQty: 1000, priceMinor: 840 },
      ],
      surcharges: [
        { code: 'FSC', basis: 'per_kg', amountMinor: 185 },
        { code: 'SSC', basis: 'per_kg', amountMinor: 45 },
      ],
    });
    expect(r.rates[1]).toMatchObject({
      viaCode: 'QADOH',
      routing: 'via Doha',
      service: 'transshipment',
      transitDays: 2,
    });
  });

  it('reports bad rows with their spreadsheet row number and keeps the rest', () => {
    const r = parseRateRows(
      [
        ['Atlantis', 'FRA', '', '', '', '', '', '', '', '', '9.20', '', '', '', '', '', ''],
        ['DXB', 'FRA', '', '', '', 'XX', '', '', '', '', '9.20', '', '', '', '', '', ''],
        ['DXB', 'FRA', '', '', '', '', '', '', '', '', '-1', '', '', '', '', '', ''],
        ['DXB', 'FRA', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
        ['DXB', 'FRA', '', '', '', '', '', '', '8.00', '', '9.20', '', '', '', '', '', ''],
        ['DXB', 'FRA', '', '', '', '', '', '', '', '', '9.20', '', '', '', '', '2026-11-30', '2026-11-01'],
        ['DXB', 'LHR', '', '', '', '', '', '', '', '', '7.10', '', '', '', '', '01/10/2026', '31/10/2026'],
        ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ],
      proposeMapping(AIR_HEADERS),
      sheet,
    );
    expect(r.errors).toEqual([
      { row: 3, message: 'Unknown place: Atlantis' },
      { row: 4, message: 'Unknown currency: XX' },
      { row: 5, message: 'Price not a positive number at +300' },
      { row: 6, message: 'No price on this row' },
      { row: 7, message: 'Weight-break prices must not rise with the weight' },
      { row: 8, message: 'Valid to is before valid from' },
    ]);
    expect(r.rates.map((x) => [x.destinationCode, x.validFrom, x.validTo])).toEqual([
      ['GBLHR', '2026-10-01', '2026-10-31'],
    ]);
  });

  it('FCL: one rate per container size, in the row currency', () => {
    const r = parseRateRows(
      [['Shanghai', 'Jebel Ali', '1,450', '2,320', '2,436', 'USD']],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'per_40', 4: 'per_40hc', 5: 'currency' },
      { ...sheet, mode: 'sea_fcl', currency: 'AED' },
    );
    expect(r.rates.map((x) => [x.unit, x.breaks[0]!.priceMinor, x.currency])).toEqual([
      ['per_20', 145_000, 'USD'],
      ['per_40', 232_000, 'USD'],
      ['per_40hc', 243_600, 'USD'],
    ]);
  });

  it('LCL per W/M, prefixed amounts, empty and broken cells', () => {
    expect(proposeMapping(['From', 'To', 'N', '+45 kg', 'Days'])).toEqual({
      0: 'origin',
      1: 'destination',
      2: 'break:0',
      3: 'break:45',
      4: 'transitDays',
    });
    const mapping = {
      0: 'origin',
      1: 'destination',
      2: 'break:0',
      3: 'break:45',
      4: 'transitDays',
      5: 'min',
      6: 'fsc',
    } as const;
    const r = parseRateRows(
      [
        ['Shanghai', 'Jebel Ali', 'USD 42', '-', 'about a week', 'n/a', ''],
        ['Shanghai', '', '40', '', '', '', ''],
        ['Shanghai', 'Jebel Ali', 'abc', '', '', '', ''],
      ],
      mapping,
      { ...sheet, mode: 'sea_lcl' },
    );
    expect(r.rates).toHaveLength(1);
    expect(r.rates[0]).toMatchObject({
      unit: 'per_wm',
      // "USD 42" on a sheet set to AED is USD: the code written on the price wins over the form.
      currency: 'USD',
      breaks: [{ minQty: 0, priceMinor: 4200 }],
      transitDays: null,
      minChargeMinor: null,
      surcharges: [],
    });
    expect(r.errors).toEqual([
      { row: 4, message: 'Unknown place: (empty)' },
      { row: 5, message: 'Price not a positive number at +0' },
    ]);
  });

  it('a container price that is not a number fails the row', () => {
    const r = parseRateRows(
      [['Shanghai', 'Jebel Ali', 'TBA', '2,320']],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'per_40' },
      { ...sheet, mode: 'sea_fcl' },
    );
    expect(r.rates).toEqual([]);
    expect(r.errors).toEqual([{ row: 3, message: 'Price not a positive number (20)' }]);
  });

  it('a 0 price means "not offered": the cell is skipped, never stored as a price', () => {
    const air = parseRateRows(
      [['DXB', 'FRA', 'USD', '250', '12.50', '10.20', '9.80', '8.50', '0', '0']],
      {
        0: 'origin',
        1: 'destination',
        2: 'currency',
        3: 'min',
        4: 'break:0',
        5: 'break:45',
        6: 'break:100',
        7: 'break:300',
        8: 'break:500',
        9: 'break:1000',
      },
      sheet,
    );
    expect(air.errors).toEqual([]);
    expect(air.rates[0]!.breaks.map((b) => b.minQty)).toEqual([0, 45, 100, 300]);
    const fcl = parseRateRows(
      [['Shanghai', 'Jebel Ali', '0', '2,320', 'USD']],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'per_40', 4: 'currency' },
      { ...sheet, mode: 'sea_fcl' },
    );
    expect(fcl.errors).toEqual([]);
    expect(fcl.rates.map((x) => x.unit)).toEqual(['per_40']);
    const none = parseRateRows(
      [['Shanghai', 'Jebel Ali', '0', '0']],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'per_40' },
      { ...sheet, mode: 'sea_fcl' },
    );
    expect(none.errors).toEqual([{ row: 3, message: 'No price on this row' }]);
  });

  it('a currency in the price headers must match the sheet: USD prices are never stored as AED', () => {
    const headers = ['POL', 'POD', '20GP (USD)', '40GP (USD)'];
    const map = { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'per_40' } as const;
    const rows = [['Shanghai', 'Jebel Ali', '1,200', '2,100']];
    const wrong = parseRateRows(rows, map, { ...sheet, mode: 'sea_fcl', currency: 'AED', headers });
    expect(wrong.rates).toEqual([]);
    expect(wrong.errors).toEqual([
      {
        row: 2,
        message: "The price columns say USD, but the sheet's currency is AED. Choose USD and import again",
      },
    ]);
    const right = parseRateRows(rows, map, { ...sheet, mode: 'sea_fcl', currency: 'USD', headers });
    expect(right.rates.map((r) => r.currency)).toEqual(['USD', 'USD']);
    // "All in" is not the Albanian lek.
    expect(
      parseRateRows(rows, map, {
        ...sheet,
        mode: 'sea_fcl',
        headers: ['POL', 'POD', '20GP all in', '40GP all in'],
      }).errors,
    ).toEqual([]);
  });

  it('a currency written on a price is kept; one that contradicts its row fails the row', () => {
    const r = parseRateRows(
      [
        ['Shanghai', 'Jebel Ali', 'EUR 1,200', ''],
        ['Ningbo', 'Jebel Ali', 'EUR 1,300', 'USD'],
        ['Qingdao', 'Jebel Ali', 'EUR 1,400', ''],
      ],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'currency' },
      { ...sheet, mode: 'sea_fcl', currency: 'USD' },
    );
    expect(r.rates.map((x) => [x.breaks[0]!.priceMinor, x.currency])).toEqual([
      [120_000, 'EUR'],
      [140_000, 'EUR'],
    ]);
    expect(r.errors).toEqual([{ row: 4, message: 'Price EUR 1,300 is not in the row currency (USD)' }]);
    const mixed = parseRateRows(
      [['Shanghai', 'Jebel Ali', 'EUR 1,200', 'USD 2,000']],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'per_40' },
      { ...sheet, mode: 'sea_fcl', currency: 'USD' },
    );
    expect(mixed.errors).toEqual([
      { row: 3, message: 'Prices on this row are in EUR and USD: one currency per row' },
    ]);
  });

  it('LCL: a "Rate per W/M" column keeps the sheet\'s minimum charge', () => {
    const r = parseRateRows(
      [['Jebel Ali', 'Mombasa', '45', '120']],
      { 0: 'origin', 1: 'destination', 2: 'per_wm', 3: 'min' },
      { ...sheet, mode: 'sea_lcl', currency: 'USD' },
    );
    expect(r.errors).toEqual([]);
    expect(r.rates[0]).toMatchObject({ unit: 'per_wm', minChargeMinor: 12_000 });
  });

  it('a date column written month/day is read month/day on every row, not only where the day is over 12', () => {
    const r = parseRateRows(
      [
        ['Shanghai', 'Jebel Ali', '1200', '11/30/2026'],
        ['Ningbo', 'Jebel Ali', '1300', '11/12/2026'],
      ],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'validTo' },
      { ...sheet, mode: 'sea_fcl', currency: 'USD', validTo: '2026-12-31' },
    );
    expect(r.rates.map((x) => x.validTo)).toEqual(['2026-11-30', '2026-11-12']);
    // The Gulf's day/month stays the default when nothing in the column says otherwise.
    const gulf = parseRateRows(
      [['Ningbo', 'Jebel Ali', '1300', '11/12/2026']],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'validTo' },
      { ...sheet, mode: 'sea_fcl', currency: 'USD', validTo: '2026-12-31' },
    );
    expect(gulf.rates[0]!.validTo).toBe('2026-12-11');
  });

  it("a price column that does not fit the sheet's mode refuses the import (an FCL sheet left on Air)", () => {
    const r = parseRateRows(
      [['CNSHA', 'AEJEA', '1200', '2100']],
      { 0: 'origin', 1: 'destination', 2: 'per_20', 3: 'per_40' },
      { ...sheet, mode: 'air', currency: 'USD' },
    );
    expect(r.rates).toEqual([]);
    expect(r.errors).toEqual([
      {
        row: 2,
        message: "A 20' column is not an Air price: choose the sheet's mode (Sea FCL?) and import again",
      },
    ]);
  });

  it('M9 review: real row numbers, decimal commas, dates, currencies, minimums and surcharge units', () => {
    const map = {
      0: 'origin',
      1: 'destination',
      2: 'break:0',
      3: 'validTo',
      4: 'currency',
      5: 'min',
      6: 'fsc',
    } as const;
    const rows = [
      ['DXB', 'FRA', '9,20', '', '', '', ''],
      ['DXB', 'LHR', '1,450.50', '12/31/2026', '', '', ''],
      ['DXB', 'CDG', '9.10', '31/13/2026', '', '', ''],
      ['DXB', 'AMS', '9.10', '', 'TBA', '', ''],
      ['DXB', 'BRU', '9.10', '', '', '-50', ''],
      ['DXB', 'MAD', '9.10', '', 'KWD', '', 'x'],
    ];
    const r = parseRateRows(rows, map, { ...sheet, rowNumbers: [3, 5, 6, 7, 8, 9] });
    expect(r.errors).toEqual([
      { row: 3, message: 'Price not a positive number at +0' },
      { row: 6, message: 'Date not understood: 31/13/2026' },
      { row: 7, message: 'Unknown currency: TBA' },
      { row: 8, message: 'Minimum charge is not a positive number' },
      { row: 9, message: 'Fuel surcharge is not a number' },
    ]);
    expect(r.rates[0]).toMatchObject({
      destinationCode: 'GBLHR',
      validTo: '2026-12-31',
      breaks: [{ priceMinor: 145_050 }],
    });
    // A semicolon file: the comma is the decimal point; KWD has three decimals; LCL surcharges per W/M.
    const eu = parseRateRows([['Jebel Ali', 'Mombasa', '9,20', '', 'KWD', '', '0,5']], map, {
      ...sheet,
      mode: 'sea_lcl',
      decimalComma: true,
    });
    expect(eu.errors).toEqual([]);
    expect(eu.rates[0]).toMatchObject({
      currency: 'KWD',
      breaks: [{ minQty: 0, priceMinor: 9200 }],
      surcharges: [{ code: 'FSC', basis: 'per_wm', amountMinor: 500 }],
    });
  });
});

describe('a dot before three digits (B157)', () => {
  const map = { 0: 'origin', 1: 'destination', 2: 'per_40', 3: 'currency' } as const;
  const fcl = { ...sheet, mode: 'sea_fcl' as const };

  it.each<[string, string, boolean, number | string]>([
    // 1.45 or 1,450? A person confirms.
    ['1.450', 'USD', false, 'Price 1.450 is unclear: 1,450 or 1.45? Write it as 1450 or 1.45'],
    // Three decimals are normal in KWD.
    ['1.450', 'KWD', false, 1_450],
    // A semicolon file writes thousands with a dot.
    ['1.450', 'USD', true, 145_000],
    ['0.125', 'USD', false, 13],
    ['1,450', 'USD', false, 145_000],
    ['1.45', 'USD', false, 145],
  ])('%s %s (decimal comma %s)', (price, currency, decimalComma, expected) => {
    const r = parseRateRows([['Jebel Ali', 'Mombasa', price, currency]], map, { ...fcl, decimalComma });
    if (typeof expected === 'string') expect(r.errors).toEqual([{ row: 3, message: expected }]);
    else expect(r.rates[0]?.breaks[0]?.priceMinor).toBe(expected);
  });
});

describe('proposeMapping with unit notes in headers', () => {
  it('maps LCL, minimum and surcharge headers that carry a unit', () => {
    expect(
      proposeMapping([
        'POL',
        'POD',
        'Rate per W/M',
        'Min charge (W/M)',
        'Fuel surcharge /kg',
        'Security /kg',
        'Min charge (AED)',
      ]),
    ).toEqual({ 0: 'origin', 1: 'destination', 2: 'per_wm', 3: 'min', 4: 'fsc', 5: 'ssc', 6: null });
  });
});

describe('proposeMapping for sea fuel surcharges', () => {
  it('reads BAF and bunker columns as the fuel surcharge', () => {
    expect(proposeMapping(['POL', 'POD', '40HC', 'BAF (per box)'])).toEqual({
      0: 'origin',
      1: 'destination',
      2: 'per_40hc',
      3: 'fsc',
    });
    expect(proposeMapping(['Bunker surcharge'])).toEqual({ 0: 'fsc' });
  });
});
