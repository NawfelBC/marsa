import { describe, expect, it } from 'vitest';
import { parseCustomerQuery } from './list-query';
import {
  balanceText,
  companyInitials,
  customerListPage,
  customerNote,
  lastShipmentText,
  listField,
  marginRuleText,
  matchesSearch,
  wonText,
  type CustomerNoteInput,
  type ListCustomer,
} from './view';

// Customer figures in words (02 §2.13).

describe('customer view', () => {
  it('writes balances per currency and hides zeros', () => {
    const balances = [
      { currency: 'AED', openMinor: 1_240_000, overdueMinor: 0 },
      { currency: 'USD', openMinor: 120_000, overdueMinor: 120_000 },
    ];
    expect(balanceText(balances, 'openMinor')).toBe('AED 12,400 · USD 1,200');
    expect(balanceText(balances, 'overdueMinor')).toBe('USD 1,200');
    expect(balanceText([], 'openMinor')).toBeNull();
  });

  it('counts the last shipment in local days', () => {
    const now = new Date('2026-10-27T05:46:00Z');
    expect(lastShipmentText(null, now, 'Asia/Dubai')).toBeNull();
    expect(lastShipmentText(new Date('2026-10-27T04:00:00Z'), now, 'Asia/Dubai')).toBe('Today');
    expect(lastShipmentText(new Date('2026-10-26T19:30:00Z'), now, 'Asia/Dubai')).toBe('Yesterday');
    expect(lastShipmentText(new Date('2026-10-15T08:00:00Z'), now, 'Asia/Dubai')).toBe('12 days ago');
  });

  it('searches the display name, city and country, ignoring case and accents', () => {
    const c = { name: 'Gulf Steel Works LLC', city: 'Jebel Ali Free Zone', country: 'AE' };
    expect(matchesSearch(c, 'steel')).toBe(true);
    expect(matchesSearch(c, 'JEBEL')).toBe(true);
    expect(matchesSearch(c, undefined)).toBe(true);
    expect(matchesSearch({ name: 'Café Résidence', city: null, country: null }, 'cafe res')).toBe(true);
    expect(matchesSearch(c, 'pearl')).toBe(false);
  });

  it('searches emails and contacts too ("Company, contact or email")', () => {
    const c = {
      name: 'Horizon Foods',
      city: null,
      country: null,
      emails: ['ops@horizonfoods.example'],
      contactsText: 'Daniel Costa daniel@horizonfoods.example',
    };
    expect(matchesSearch(c, 'daniel')).toBe(true);
    expect(matchesSearch(c, 'ops@horizon')).toBe(true);
    expect(matchesSearch(c, 'costa d')).toBe(true);
    expect(matchesSearch(c, 'zenith')).toBe(false);
  });

  it('describes margin rules', () => {
    const base = { mode: null, originCode: null, destinationCode: null, markupValue: 12, floorPercent: null };
    expect(marginRuleText({ ...base, scope: 'customer' })).toEqual({
      appliesTo: 'All their quotes',
      margin: '12%',
    });
    expect(marginRuleText({ ...base, scope: 'customer', mode: 'air', floorPercent: 10 })).toEqual({
      appliesTo: 'Air',
      margin: '12% · floor 10%',
    });
    expect(
      marginRuleText({ ...base, scope: 'lane', originCode: 'DXB', destinationCode: 'FRA' }).appliesTo,
    ).toBe('DXB → FRA');
  });

  it('reads list fields', () => {
    expect(listField(' a@x.ae, b@x.ae\nb@x.ae ,, ')).toEqual(['a@x.ae', 'b@x.ae']);
  });

  it('notes the one thing worth saying, blocking problems first', () => {
    const now = new Date('2026-10-27T05:46:00Z');
    const none: CustomerNoteInput = {
      shipment: null,
      quoteInProgress: null,
      followupDrafted: false,
      overdue: null,
      quiet: null,
    };
    const note = (c: Partial<CustomerNoteInput>) => customerNote({ ...none, ...c }, now, 'Asia/Dubai');
    const missing = { ref: 'KCS-10318', label: 'Invoice missing', tone: 'crit' as const, urgency: 1 };
    const waiting = { status: 'pending_approval', at: now };
    expect(note({})).toBeNull();
    expect(note({ shipment: missing, quoteInProgress: waiting })).toEqual({
      text: 'KCS-10318 invoice missing',
      tone: 'crit',
      rank: 1,
    });
    // A shipment waiting for an approval ranks below a quote waiting for one.
    const approval = { ref: 'KCS-10322', label: 'B/L weight mismatch', tone: 'warn' as const, urgency: 3 };
    expect(note({ shipment: approval, quoteInProgress: waiting })?.text).toBe('Quote awaiting approval');
    expect(note({ shipment: approval })?.text).toBe('KCS-10322 B/L weight mismatch');
    expect(note({ overdue: 'AED 4,200', quiet: { usually: '6 containers a month' } })).toEqual({
      text: 'AED 4,200 overdue',
      tone: 'warn',
      rank: 4,
    });
    expect(note({ quiet: { usually: '6 containers a month' } })?.text).toBe(
      'Gone quiet · usually 6 containers a month',
    );
    expect(note({ quoteInProgress: { status: 'needs_rates', at: now } })?.text).toBe(
      'Quote waiting for partner rates',
    );
    expect(note({ followupDrafted: true, quoteInProgress: { status: 'sent', at: now } })?.text).toBe(
      'Follow-up drafted',
    );
    expect(note({ quoteInProgress: { status: 'extracting', at: now } })?.text).toBe('Quote being priced');
    const sent = (iso: string) => note({ quoteInProgress: { status: 'sent', at: new Date(iso) } })?.text;
    expect(sent('2026-10-27T03:46:00Z')).toBe('Quote sent 2 h ago');
    expect(sent('2026-10-26T19:00:00Z')).toBe('Quote sent yesterday');
    expect(sent('2026-10-22T08:00:00Z')).toBe('Quote sent 5 days ago');
  });

  it('filters, counts each view under the filters, ranks noted rows first and pages', () => {
    const base: ListCustomer = {
      name: '',
      city: null,
      country: null,
      emails: [],
      contactsText: '',
      paymentTermsDays: 30,
      activeShipments: 0,
      marginRules: 0,
      balances: [],
      quiet: false,
      note: null,
    };
    const rows: ListCustomer[] = [
      {
        ...base,
        name: 'Zenith Electronics',
        activeShipments: 2,
        note: { text: 'x', tone: 'muted', rank: 9 },
      },
      { ...base, name: 'Al Fajr Building Materials', quiet: true, paymentTermsDays: 60 },
      {
        ...base,
        name: 'Al Noor Trading LLC',
        activeShipments: 1,
        marginRules: 1,
        note: { text: 'y', tone: 'crit', rank: 1 },
      },
      {
        ...base,
        name: 'Bluewave Textiles',
        paymentTermsDays: null,
        balances: [{ currency: 'AED', openMinor: 500, overdueMinor: 500 }],
      },
      { ...base, name: 'Desert Rose', balances: [{ currency: 'AED', openMinor: 900, overdueMinor: 0 }] },
    ];
    const page = (params: Record<string, string>, size = 10) =>
      customerListPage(rows, parseCustomerQuery(params), size);
    const all = page({});
    expect(all.rows.map((r) => r.name)).toEqual([
      'Al Noor Trading LLC',
      'Zenith Electronics',
      'Al Fajr Building Materials',
      'Bluewave Textiles',
      'Desert Rose',
    ]);
    expect(all.counts).toEqual({ all: 5, shipping: 2, quiet: 1, rules: 1 });
    expect(page({ view: 'shipping' }).rows.map((r) => r.name)).toEqual([
      'Al Noor Trading LLC',
      'Zenith Electronics',
    ]);
    expect(page({ view: 'quiet' }).total).toBe(1);
    expect(page({ terms: '60' }).rows.map((r) => r.name)).toEqual(['Al Fajr Building Materials']);
    expect(page({ terms: '0' }).rows.map((r) => r.name)).toEqual(['Bluewave Textiles']);
    expect(page({ balance: 'owing' }).total).toBe(2);
    expect(page({ balance: 'overdue' }).rows.map((r) => r.name)).toEqual(['Bluewave Textiles']);
    expect(page({ q: 'al ', view: 'shipping' }).counts).toEqual({ all: 2, shipping: 1, quiet: 1, rules: 1 });
    // Pages of two; a page past the end shows the last.
    expect(page({ page: '2' }, 2)).toMatchObject({ page: 2, pageCount: 3, total: 5 });
    expect(page({ page: '9' }, 2).rows.map((r) => r.name)).toEqual(['Desert Rose']);
  });

  it("writes the year's win rate", () => {
    expect(wonText(12, 31)).toBe('39%');
    expect(wonText(0, 0)).toBeNull();
  });

  it('reads the query from the URL and refuses junk', () => {
    expect(parseCustomerQuery({})).toEqual({
      view: 'all',
      filter: { search: undefined, terms: undefined, balance: undefined },
      page: 1,
    });
    expect(
      parseCustomerQuery({ view: 'quiet', terms: '45', balance: 'overdue', page: '3', q: ' noor ' }),
    ).toEqual({
      view: 'quiet',
      filter: { search: 'noor', terms: 45, balance: 'overdue' },
      page: 3,
    });
    expect(parseCustomerQuery({ view: 'x', terms: '-1', balance: 'all', page: '0' })).toMatchObject({
      view: 'all',
      filter: { terms: undefined, balance: undefined },
      page: 1,
    });
    expect(parseCustomerQuery({ terms: '4.5' }).filter.terms).toBeUndefined();
  });

  it('draws a company as two letters', () => {
    expect(companyInitials('Al Noor Trading')).toBe('AN');
    expect(companyInitials('Zenith Electronics')).toBe('ZE');
    expect(companyInitials('3M Gulf')).toBe('G');
    expect(companyInitials('')).toBe('?');
  });
});
