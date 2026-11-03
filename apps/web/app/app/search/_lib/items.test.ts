import { describe, expect, it } from 'vitest';
import { searchItems, type RawResults } from './items';

const raw: RawResults = {
  shipments: [
    {
      id: 's1',
      ref: 'KCS-10342',
      mode: 'sea_fcl',
      originName: 'Shanghai',
      destinationName: 'Jebel Ali',
      customerName: 'Al Majid Trading',
    },
  ],
  quotes: [
    {
      id: 'q1',
      number: 'Q-1194',
      status: 'pending_approval',
      originName: null,
      destinationName: null,
      customerName: 'Al Majid Trading',
    },
  ],
  invoices: [
    {
      id: 'i1',
      invoiceNumber: 'INV-20931',
      totalMinor: 1_234_500,
      currency: 'AED',
      status: 'flagged',
      supplierName: 'Gulf Line Haulage',
    },
  ],
  organizations: [
    { id: 'o1', name: 'Al Majid Trading', kind: 'customer', roles: ['customer'] },
    { id: 'o2', name: 'Gulf Line Haulage', kind: 'supplier', roles: ['supplier'] },
  ],
  messages: [
    {
      id: 'm1',
      subject: null,
      fromName: null,
      fromAddress: '+971501234567',
      channel: 'whatsapp',
      receivedAt: null,
    },
  ],
};

describe('search items', () => {
  it('each result says what it is and where it leads', () => {
    expect(searchItems(raw, { quotes: true }).map((i) => [i.group, i.title, i.detail, i.href])).toEqual([
      [
        'shipments',
        'KCS-10342',
        'Shanghai → Jebel Ali · Sea FCL · Al Majid Trading',
        '/app/shipments/KCS-10342',
      ],
      ['quotes', 'Q-1194', 'Al Majid Trading', '/app/quotes/q1'],
      ['invoices', 'INV-20931', 'Gulf Line Haulage · AED 12,345', '/app/invoices/i1'],
      ['organizations', 'Al Majid Trading', 'Customer', '/app/customers/o1'],
      ['organizations', 'Gulf Line Haulage', 'Supplier', null],
      ['messages', 'WhatsApp message', '+971501234567 · WhatsApp', '/app/inbox/m1'],
    ]);
  });

  it('each record says where it stands, in its own list’s words', () => {
    const states = new Map([['s1', { label: 'Quote awaiting approval', tone: 'accent' as const }]]);
    expect(searchItems(raw, { quotes: true, shipmentStates: states }).map((i) => i.status ?? null)).toEqual([
      // A state waiting for a decision keeps its meaning; the kit's STATUS_COLOUR makes it orange (D11).
      { label: 'Quote awaiting approval', tone: 'accent', dot: true },
      { label: 'Waiting for approval', tone: 'muted', dot: false },
      { label: 'Needs review', tone: 'warn', dot: true },
      null,
      null,
      null,
    ]);
    // Without its state a shipment shows none (never a guess).
    expect(searchItems(raw, { quotes: true })[0]?.status).toBeUndefined();
  });

  it('no quotes without the Pricing Officer', () => {
    expect(searchItems(raw, { quotes: false }).some((i) => i.group === 'quotes')).toBe(false);
  });
});
