import { describe, expect, it } from 'vitest';
import {
  canSeeShipment,
  conciergeRoute,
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
    ['a status question from the customer: drafted', {}, { route: 'draft', reason: null }],
    ['a greeting: drafted', { intent: 'greeting', referencedRefs: [] }, { route: 'draft', reason: null }],
    [
      'a booking: a person confirms it',
      { intent: 'booking_request', referencedRefs: [] },
      { route: 'handover', reason: 'Booking request: a colleague confirms it' },
    ],
    [
      'a price request: the Pricing Officer',
      { intent: 'quote_request', referencedRefs: [] },
      { route: 'pricing', reason: null },
    ],
    ['a complaint: a person', { intent: 'complaint' }, { route: 'handover', reason: 'Complaint' }],
    ['asks for a person', { intent: 'human_request' }, { route: 'handover', reason: 'Asked for a person' }],
    [
      'out of scope',
      { intent: 'other', referencedRefs: [] },
      { route: 'handover', reason: 'Outside what the assistant answers' },
    ],
    ['unsure what was meant', { confidence: 0.6 }, { route: 'handover', reason: 'Not sure what was asked' }],
    [
      'the model asks for a person',
      { aiHandover: true },
      { route: 'handover', reason: 'The assistant asked for a person' },
    ],
    [
      'an unknown number asks about a shipment',
      { verified: false, ownRefs: [] },
      { route: 'handover', reason: 'Unknown number asking about a shipment' },
    ],
    [
      'someone else’s shipment',
      { referencedRefs: ['KCS-10342'] },
      { route: 'handover', reason: 'Asked about a shipment that is not theirs' },
    ],
    [
      'an unknown number asking for a price: drafted for staff',
      { verified: false, intent: 'quote_request', referencedRefs: [], ownRefs: [] },
      { route: 'pricing', reason: null },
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
