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
        'Al Majid Trading · Sea FCL · Shanghai → Jebel Ali',
        '/app/shipments/KCS-10342',
      ],
      ['quotes', 'Q-1194', 'Al Majid Trading · pending approval', '/app/quotes/q1'],
      ['invoices', 'INV-20931', 'Gulf Line Haulage · AED 12,345', '/app/invoices/i1'],
      ['organizations', 'Al Majid Trading', 'Customer', '/app/customers/o1'],
      ['organizations', 'Gulf Line Haulage', 'Supplier', null],
      ['messages', 'WhatsApp message', '+971501234567 · WhatsApp', '/app/inbox/m1'],
    ]);
  });

  it('no quotes without the Pricing Officer', () => {
    expect(searchItems(raw, { quotes: false }).some((i) => i.group === 'quotes')).toBe(false);
  });
});
