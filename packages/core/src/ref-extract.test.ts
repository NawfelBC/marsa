import { describe, expect, it } from 'vitest';
import {
  bookingTokens,
  chooseShipment,
  extractReferences,
  normalizeDigits,
  normalizeRefKey,
  stripQuotedHistory,
  type RefKind,
} from './ref-extract';

// 02 §3.1 step 5 and its edge cases: every parser, valid and invalid, deterministic.

const refs = (text: string, prefix = 'KCS') =>
  extractReferences(text, { tenantPrefix: prefix }).map((c) => `${c.kind}:${c.value}${c.keyword ? '*' : ''}`);

describe('normalisation', () => {
  it.each([
    ['٠١٢٣٤٥٦٧٨٩', '0123456789'],
    ['۱۲۳', '123'],
    ['KCS-١٠٣١٨', 'KCS-10318'],
  ])('normalizeDigits(%s)', (input, out) => expect(normalizeDigits(input)).toBe(out));

  it.each([
    ['mscu 661208-3', 'MSCU6612083'],
    ['176-1234 5675', '17612345675'],
    ['Kcs-10318', 'KCS10318'],
  ])('normalizeRefKey(%s)', (input, out) => expect(normalizeRefKey(input)).toBe(out));
});

describe('tenant shipment refs', () => {
  it.each([
    ['Re: KCS-10318 documents', ['shipment_ref:KCS10318']],
    ['job kcs 10318 and KCS10342', ['shipment_ref:KCS10318', 'shipment_ref:KCS10342']],
    ['KCS-123 is too short, KCS-1234567 too long', []],
    ['ABCKCS-10318 is inside a word', []],
  ])('%s', (text, expected) =>
    expect(refs(text).filter((r) => r.startsWith('shipment_ref'))).toEqual(expected),
  );

  it('uses the tenant prefix only', () =>
    expect(refs('KCS-10318', 'GLX')).not.toContain('shipment_ref:KCS10318'));
});

describe('container numbers (ISO 6346 check digit)', () => {
  it.each([
    ['Container MSCU6612083 arrives', ['container:MSCU6612083']],
    ['MSCU 661208 3 and msku4821930', ['container:MSCU6612083', 'container:MSKU4821930']],
    ['CSQU3054383', ['container:CSQU3054383']],
    // The mockup numbers fail the check digit (02 §3.1 acceptance): never matched.
    ['MSCU 6612084', []],
    ['MSKU 4821937', []],
    ['MSCX6612083 has category X', []],
  ])('%s', (text, expected) => expect(refs(text).filter((r) => r.startsWith('container'))).toEqual(expected));
});

describe('air waybills (mod 7)', () => {
  it.each([
    ['AWB 176-1234 5675', ['awb:17612345675']],
    ['awb 17612345675', ['awb:17612345675']],
    ['AWB 176-1234 5676 is a typo', []],
    ['call +971 4 123 4567', []],
  ])('%s', (text, expected) => expect(refs(text).filter((r) => r.startsWith('awb'))).toEqual(expected));
});

describe('bills of lading (keyword or stored value)', () => {
  it.each([
    ['B/L MEDU7724519 issued', ['bl:MEDU7724519*']],
    ['Bill of Lading: MAEU245678901', ['bl:MAEU245678901*']],
    ['HBL No. KHLC2210045', ['bl:KHLC2210045*']],
    ['Please see MEDU7724519 attached', ['bl:MEDU7724519']],
    ['ABCDEFGHIJ has no digit', []],
    ['MSCU6612083 is a container, not a B/L', []],
  ])('%s', (text, expected) => expect(refs(text).filter((r) => r.startsWith('bl'))).toEqual(expected));

  it('never takes the tenant ref for a B/L', () =>
    expect(refs('KCSX10318 KCS10318')).not.toContain('bl:KCS10318'));
});

describe('booking numbers (keyword)', () => {
  it.each([
    ['Booking no: 254781903', ['booking:254781903*']],
    ['BKG# EBKG0451122', ['booking:EBKG0451122*']],
    ['confirm booking 98AB7712', ['booking:98AB7712*']],
    ['reference 254781903 without keyword', []],
  ])('%s', (text, expected) => expect(refs(text).filter((r) => r.startsWith('booking'))).toEqual(expected));

  it('lists booking-like tokens for stored-value matching', () =>
    expect(bookingTokens('Ref 254781903 / ABCDEF / ok123456')).toEqual(['254781903', 'OK123456']));
});

describe('quotes and custom patterns', () => {
  it('finds quote numbers', () =>
    expect(refs('About Q-1194 and q-1182')).toEqual(['quote:Q1194', 'quote:Q1182']));

  it('applies tenant patterns with their strength, and skips invalid ones', () => {
    const found = extractReferences('Job JOB/2026/0042 confirmed', {
      tenantPrefix: 'KCS',
      customPatterns: [
        { name: 'legacy job', regex: '\\bJOB/(\\d{4}/\\d{4})\\b', strength: 45 },
        { name: 'broken', regex: '([', strength: 10 },
      ],
    });
    expect(found).toEqual([
      expect.objectContaining({ kind: 'custom', value: '20260042', strength: 45, patternName: 'legacy job' }),
    ]);
  });

  it('keeps the first occurrence of a repeated reference', () =>
    expect(refs('KCS-10318 … KCS 10318 … kcs10318')).toEqual(['shipment_ref:KCS10318']));

  it('reads Arabic-Indic digits (edge case 5)', () =>
    expect(refs('الشحنة KCS-١٠٣١٨ الحاوية MSCU٦٦١٢٠٨٣')).toEqual([
      'shipment_ref:KCS10318',
      'container:MSCU6612083',
    ]));
});

describe('stripQuotedHistory', () => {
  it.each([
    [
      'Thanks, see attached.\n\nOn Mon, 26 Oct 2026 at 10:00, Sana <s@x.in> wrote:\n> KCS-10342 docs',
      'Thanks, see attached.',
    ],
    ['New booking KCS-10401\n-----Original Message-----\nFrom: x\nKCS-10318', 'New booking KCS-10401'],
    ['Hi\nFrom: Ops <ops@x.ae>\nSent: Monday\nOld KCS-10318', 'Hi'],
    ['Line one\n> quoted\nLine two', 'Line one\nLine two'],
    ['No history here', 'No history here'],
  ])('%#', (body, expected) => expect(stripQuotedHistory(body)).toBe(expected));

  it('keeps the forwarded email, without its headers, and still drops its reply history (edge case 3)', () => {
    const body = [
      'Team, customer request below, please price today.',
      '',
      '---------- Forwarded message ----------',
      'From: Li Wei <liwei@orientfurniture.ae>',
      'Date: Mon, 26 Oct 2026',
      'Subject: Rates for 3x40HC Qingdao',
      'To: Faisal <faisal@kcs.ae>',
      '',
      'Dear Faisal, please quote 3 x 40HC from Qingdao to Jebel Ali.',
      '',
      'On Sun, 25 Oct 2026, Faisal wrote:',
      '> Happy to help, send me the details.',
    ].join('\n');
    expect(stripQuotedHistory(body)).toBe(
      'Team, customer request below, please price today.\n\nDear Faisal, please quote 3 x 40HC from Qingdao to Jebel Ali.',
    );
  });

  it('reads an Outlook forward when the subject says so; the same block in a reply is history', () => {
    const body =
      'FYI\n________________________________\nFrom: MSC <an@msc.com>\nSent: Monday\nSubject: Arrival notice\n\nContainer MSCU6612083 arrives 29 Oct.';
    expect(stripQuotedHistory(body, { subject: 'FW: Arrival notice' })).toBe(
      'FYI\nContainer MSCU6612083 arrives 29 Oct.',
    );
    expect(stripQuotedHistory(body, { subject: 'RE: Arrival notice' })).toBe(
      'FYI\n________________________________',
    );
  });

  it('keeps nested forwards: the request three levels down still counts', () => {
    const body = [
      'pls handle',
      '---------- Forwarded message ----------',
      'From: Sales',
      'see below',
      '---------- Forwarded message ----------',
      'From: Customer <c@x.ae>',
      'Subject: RFQ',
      '',
      'Please quote 1x20GP Ningbo to Jebel Ali.',
    ].join('\n');
    expect(stripQuotedHistory(body)).toBe('pls handle\nsee below\nPlease quote 1x20GP Ningbo to Jebel Ali.');
  });
});

describe('chooseShipment (02 §3.1 step 5)', () => {
  const hit = (kind: RefKind, strength: number, ...shipmentIds: string[]) => ({
    kind,
    strength,
    shipmentIds,
  });

  it('links when every reference names the same shipment', () =>
    expect(chooseShipment([hit('container', 40, 's1'), hit('bl', 30, 's1')])).toEqual({
      decision: 'link',
      shipmentId: 's1',
      kind: 'container',
      alsoMentioned: [],
    }));

  it('the strongest reference wins; the others are "also mentioned" (edge case 2)', () =>
    expect(chooseShipment([hit('awb', 20, 's2'), hit('shipment_ref', 50, 's1')])).toEqual({
      decision: 'link',
      shipmentId: 's1',
      kind: 'shipment_ref',
      alsoMentioned: ['s2'],
    }));

  it('is ambiguous when the strongest kind names several shipments', () =>
    expect(chooseShipment([hit('booking', 10, 's1', 's2')])).toEqual({
      decision: 'ambiguous',
      candidates: ['s1', 's2'],
    }));

  it('ignores quotes (strength 0) and unmatched references', () => {
    expect(chooseShipment([hit('quote', 0, 's1')])).toEqual({ decision: 'none' });
    expect(chooseShipment([hit('container', 40)])).toEqual({ decision: 'none' });
  });
});

describe('review fixes (B52)', () => {
  it('drops Arabic Outlook reply history', () =>
    expect(
      stripQuotedHistory('شكراً، تم الاستلام\nمن: خالد\nتاريخ الإرسال: الأحد\nالحاوية MSCU6612083'),
    ).toBe('شكراً، تم الاستلام'));

  it('a tenant pattern matching the empty string yields nothing', () =>
    expect(
      extractReferences('Hello there', {
        tenantPrefix: 'KCS',
        customPatterns: [{ name: 'bad', regex: 'x*', strength: 5 }],
      }),
    ).toEqual([]));

  it('caps booking-like tokens', () => {
    const text = Array.from({ length: 500 }, (_, i) => `AB${String(i).padStart(6, '0')}`).join(' ');
    expect(bookingTokens(text)).toHaveLength(200);
  });
});
