import { describe, expect, it } from 'vitest';
import {
  phoneKey,
  type CopyType,
  decideCopies,
  requestedCopies,
  type ShipmentDocument,
  canSeeShipment,
  conciergeRoute,
  customerUpdateTemplate,
  documentShareable,
  isOptOut,
  outsideOfficeHours,
  readyToAnswer,
  withinSessionWindow,
} from './concierge';

const now = new Date('2026-10-27T05:46:00Z'); // Tuesday 09:46 Dubai

describe('what a customer may see (02 §3.9 step 3)', () => {
  const shipment = { customerId: 'horizon', shipperId: 'santos-exporter', consigneeId: 'horizon' };
  it.each([
    ['the customer', 'horizon', true],
    ['the shipper', 'santos-exporter', true],
    ['another company', 'al-majid', false],
    ['an unknown number', null, false],
  ] as const)('%s', (_name, org, allowed) => {
    expect(canSeeShipment(org, shipment)).toBe(allowed);
  });

  it.each([
    ['customer_invoice', false, 'send'],
    ['bill_of_lading', false, 'send'],
    ['bill_of_lading', true, 'no'],
    ['delivery_order', false, 'status_only'],
    ['commercial_invoice', false, 'no'],
    ['supplier_invoice', false, 'no'],
  ] as const)('%s (draft %s) → %s', (docType, isDraft, verdict) => {
    expect(documentShareable({ docType, isDraft })).toBe(verdict);
  });
});

describe('who answers (02 §3.9 step 6)', () => {
  const base = {
    intent: 'shipment_status' as const,
    confidence: 0.93,
    aiHandover: false,
    verified: true,
    referencedRefs: ['KCS-10301'],
    ownRefs: ['KCS-10301', 'KCS-10288'],
  };
  it.each<[string, Partial<Parameters<typeof conciergeRoute>[0]>, ReturnType<typeof conciergeRoute>]>([
    ['a status question from the customer: drafted', {}, { route: 'draft', reason: null, aiWords: true }],
    [
      'a greeting: drafted',
      { intent: 'greeting', referencedRefs: [] },
      { route: 'draft', reason: null, aiWords: true },
    ],
    [
      'a booking: a person confirms it',
      { intent: 'booking_request', referencedRefs: [] },
      { route: 'handover', reason: 'Booking request: a colleague confirms it', aiWords: false },
    ],
    [
      'a price request: the Pricing Officer',
      { intent: 'quote_request', referencedRefs: [] },
      { route: 'pricing', reason: null, aiWords: true },
    ],
    [
      'a complaint: a person',
      { intent: 'complaint' },
      { route: 'handover', reason: 'Complaint', aiWords: true },
    ],
    [
      'asks for a person',
      { intent: 'human_request' },
      { route: 'handover', reason: 'Asked for a person', aiWords: true },
    ],
    [
      'out of scope',
      { intent: 'other', referencedRefs: [] },
      { route: 'handover', reason: 'Outside what the assistant answers', aiWords: false },
    ],
    [
      'unsure what was meant',
      { confidence: 0.6 },
      { route: 'handover', reason: 'Not sure what was asked', aiWords: false },
    ],
    [
      'the model asks for a person',
      { aiHandover: true },
      { route: 'handover', reason: 'The assistant asked for a person', aiWords: true },
    ],
    [
      'an unknown number asks about a shipment',
      { verified: false, ownRefs: [] },
      { route: 'handover', reason: 'Unknown number asking about a shipment', aiWords: false },
    ],
    [
      'someone else’s shipment',
      { referencedRefs: ['KCS-10342'] },
      { route: 'handover', reason: 'Asked about a shipment that is not theirs', aiWords: false },
    ],
    [
      'an unknown number asking for a price: drafted for staff',
      { verified: false, intent: 'quote_request', referencedRefs: [], ownRefs: [] },
      { route: 'pricing', reason: null, aiWords: true },
    ],
    [
      'a complaint from an unknown number: code’s holding words',
      { intent: 'complaint', verified: false, ownRefs: [] },
      { route: 'handover', reason: 'Complaint', aiWords: false },
    ],
    [
      'a complaint naming someone else’s shipment: code’s holding words',
      { intent: 'complaint', referencedRefs: ['KCS-10342'] },
      { route: 'handover', reason: 'Complaint', aiWords: false },
    ],
  ])('%s', (_name, over, expected) => {
    expect(conciergeRoute({ ...base, ...over })).toEqual(expected);
  });
});

describe('WhatsApp manners', () => {
  it('waits for 20 seconds of quiet before answering a burst', () => {
    expect(readyToAnswer(new Date(now.getTime() - 5_000), now)).toBe(false);
    expect(readyToAnswer(new Date(now.getTime() - 21_000), now)).toBe(true);
  });

  it('free text only within 24 hours of the customer’s last message', () => {
    expect(withinSessionWindow(new Date(now.getTime() - 23 * 3_600_000), now)).toBe(true);
    expect(withinSessionWindow(new Date(now.getTime() - 25 * 3_600_000), now)).toBe(false);
    expect(withinSessionWindow(null, now)).toBe(false);
  });

  it.each([
    ['STOP', true],
    ['stop.', true],
    ['Unsubscribe', true],
    ['إلغاء', true],
    ['please stop the truck at gate 3', false],
    ['where is my container', false],
  ])('"%s" is an opt-out: %s', (text, optOut) => {
    expect(isOptOut(text)).toBe(optOut);
  });

  it('office hours in the tenant’s calendar', () => {
    const cal = {
      timeZone: 'Asia/Dubai',
      workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'] as Array<'mon' | 'tue' | 'wed' | 'thu' | 'fri'>,
      publicHolidays: [],
      workdayStart: '08:00',
      workdayEnd: '18:00',
    };
    expect(outsideOfficeHours(now, cal)).toBe(false);
    expect(outsideOfficeHours(new Date('2026-10-27T15:30:00Z'), cal)).toBe(true); // 19:30
    expect(outsideOfficeHours(new Date('2026-10-31T06:00:00Z'), cal)).toBe(true); // Saturday
  });
});

describe('after the 24-hour window', () => {
  it('a reply goes out in the approved template, on one line', () => {
    expect(
      customerUpdateTemplate('Kanzara Cargo Services', 'Hello Daniel,\n\nKCS-10301 arrives Monday.\n', 'en'),
    ).toEqual({
      name: 'marsa_customer_update',
      language: 'en',
      params: ['Kanzara Cargo Services', 'Hello Daniel, · KCS-10301 arrives Monday.'],
      rendered:
        'Hello, this is Kanzara Cargo Services with an update: Hello Daniel, · KCS-10301 arrives Monday.',
    });
    expect(customerUpdateTemplate('Kanzara', 'x'.repeat(1500), 'ar').params[1]).toHaveLength(1000);
  });
});

describe('document copies (02 §3.9 step 3)', () => {
  it.each<[string, CopyType[]]>([
    ['Can you send me the invoice for KCS-10301?', ['customer_invoice']],
    ['Please share the B/L', ['bill_of_lading']],
    ['bl copy please', ['bill_of_lading']],
    ['Bill of lading and invoice', ['customer_invoice', 'bill_of_lading']],
    ['Is the DO ready?', ['delivery_order']],
    ['delivery order status?', ['delivery_order']],
    ['ارسل لي الفاتورة', ['customer_invoice']],
    ['ابغى البوليصة', ['bill_of_lading']],
    ['هل إذن التسليم جاهز؟', ['delivery_order']],
    ['send me the documents', []],
    ['Please send the commercial invoice for KCS-10342', []],
    ['commercial invoice and your invoice please', ['customer_invoice']],
    ['ارسل الفاتورة التجارية', []],
    ['Do you open on Saturday?', []],
  ])('%s', (text, expected) => {
    expect(requestedCopies(text)).toEqual(expected);
  });

  const customer = { isCustomer: true };
  const doc = (over: Partial<ShipmentDocument>): ShipmentDocument => ({
    docType: 'customer_invoice',
    isDraft: false,
    superseded: false,
    fileId: 'f1',
    filename: 'invoice.pdf',
    soleOnFile: true,
    createdAt: new Date('2026-10-20T08:00:00Z'),
    ...over,
  });

  it('attaches the latest current copy that is alone in its file', () => {
    const docs = [
      doc({ fileId: 'old', createdAt: new Date('2026-10-01T08:00:00Z') }),
      doc({ fileId: 'new', filename: 'invoice-2.pdf' }),
      doc({ fileId: 'replaced', superseded: true, createdAt: new Date('2026-10-25T08:00:00Z') }),
    ];
    expect(decideCopies(['customer_invoice'], docs, customer)).toEqual([
      { docType: 'customer_invoice', outcome: 'attach', fileId: 'new', filename: 'invoice-2.pdf' },
    ]);
  });

  it('never sends a draft B/L, nor a copy bundled with other papers', () => {
    expect(
      decideCopies(['bill_of_lading'], [doc({ docType: 'bill_of_lading', isDraft: true })], customer),
    ).toEqual([{ docType: 'bill_of_lading', outcome: 'not_yet' }]);
    expect(
      decideCopies(['bill_of_lading'], [doc({ docType: 'bill_of_lading', soleOnFile: false })], customer),
    ).toEqual([{ docType: 'bill_of_lading', outcome: 'person' }]);
    expect(decideCopies(['customer_invoice'], [], customer)).toEqual([
      { docType: 'customer_invoice', outcome: 'person' },
    ]);
  });

  it('our invoice goes only to the customer we billed, not the shipper or consignee', () => {
    expect(decideCopies(['customer_invoice'], [doc({})], { isCustomer: false })).toEqual([
      { docType: 'customer_invoice', outcome: 'person' },
    ]);
    expect(
      decideCopies(['bill_of_lading'], [doc({ docType: 'bill_of_lading' })], { isCustomer: false })[0]
        ?.outcome,
    ).toBe('attach');
  });

  it('answers the delivery order by its status only', () => {
    expect(decideCopies(['delivery_order'], [doc({ docType: 'delivery_order' })], customer)).toEqual([
      { docType: 'delivery_order', outcome: 'issued' },
    ]);
    expect(decideCopies(['delivery_order'], [], customer)).toEqual([
      { docType: 'delivery_order', outcome: 'not_yet' },
    ]);
  });
});

describe('phone numbers', () => {
  it.each<[string, string | null]>([
    ['+971 50 123 4567', '971501234567'],
    ['00971501234567', '971501234567'],
    ['050 123 4567', '971501234567'],
    ['971501234567', '971501234567'],
    ['+44 7700 900123', '447700900123'],
    ['12345', null],
  ])('%s', (raw, key) => {
    expect(phoneKey(raw, '971')).toBe(key);
  });
});
