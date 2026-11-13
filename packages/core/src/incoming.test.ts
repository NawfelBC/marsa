import { describe, expect, it } from 'vitest';
import { incomingCard, type IncomingApproval, type IncomingInput, type IncomingTask } from './incoming';

const STORED = '2026-11-14T06:00:00.000Z';
const SOON = '2026-11-14T06:01:00.000Z';
const LATER = '2026-11-14T06:20:00.000Z';

const msg = (over: Partial<IncomingInput['message']> = {}): IncomingInput['message'] => ({
  id: 'm1',
  channel: 'email',
  fromName: 'Layla Haddad',
  fromAddress: 'layla.haddad@gmail.com',
  subject: 'Quote please: 2 pallets Jebel Ali to Riyadh',
  attachments: [],
  status: 'processed',
  classification: 'quote_request',
  ignoredReason: null,
  storedAt: STORED,
  simulated: false,
  forwardedBy: null,
  ...over,
});
const task = (over: Partial<IncomingTask>): IncomingTask => ({
  roleKey: 'operations_coordinator',
  kind: 'message.process',
  status: 'done',
  title: 'New email',
  summary: null,
  startedAt: STORED,
  finishedAt: SOON,
  ...over,
});
const approval = (over: Partial<IncomingApproval>): IncomingApproval => ({
  id: 'a1',
  kind: 'send_quote',
  status: 'pending',
  title: 'Quote Q-1201',
  amountMinor: 581_600,
  currency: 'AED',
  ...over,
});
const quote = (
  over: Partial<NonNullable<IncomingInput['quote']>> = {},
): NonNullable<IncomingInput['quote']> => ({
  id: 'q1',
  number: 'Q-1201',
  status: 'pending_approval',
  handedToPersonReason: null,
  route: 'Jebel Ali → Riyadh',
  ...over,
});
const input = (over: Partial<IncomingInput> = {}): IncomingInput => ({
  message: msg(),
  tasks: [task({})],
  quote: null,
  rateRequest: null,
  approvals: [],
  now: SOON,
  ...over,
});
const pricing = task({ roleKey: 'pricing_officer', kind: 'quote.draft', title: 'Q-1201' });

describe('incomingCard: the path', () => {
  it('just stored: waiting to be read', () => {
    const card = incomingCard(
      input({
        message: msg({ status: 'new', classification: null, attachments: ['rfq.pdf', 'packing.xlsx'] }),
        tasks: [],
      }),
    );
    expect(card.steps).toEqual([
      { key: 'stored', label: 'Stored with 2 attachments', state: 'done' },
      { key: 'read', label: 'Waiting to be read', state: 'waiting' },
    ]);
    expect(card.result).toEqual({ tone: 'working', label: 'Just arrived', detail: null, href: null });
    expect(card.attachments).toEqual(['rfq.pdf', 'packing.xlsx']);
  });

  it('being read', () => {
    const card = incomingCard(
      input({
        message: msg({ status: 'new', classification: null }),
        tasks: [task({ status: 'running', finishedAt: null })],
      }),
    );
    expect(card.steps[1]).toEqual({ key: 'read', label: 'Reading now', state: 'working' });
    expect(card.result.label).toBe('Reading now');
  });

  it('a failed read says so and that it tries again', () => {
    const card = incomingCard(
      input({ message: msg({ status: 'new', classification: null }), tasks: [task({ status: 'failed' })] }),
    );
    expect(card.steps[1]).toEqual({ key: 'read', label: 'Reading failed · trying again', state: 'failed' });
  });

  it('classified and handed to pricing, quote not yet there', () => {
    const card = incomingCard(input());
    expect(card.steps.map((s) => [s.label, s.state])).toEqual([
      ['Stored', 'done'],
      ['Read by the Operations Coordinator', 'done'],
      ['Read as quote request', 'done'],
      ['Handed to the Pricing Officer', 'waiting'],
    ]);
    expect(card.result).toEqual({ tone: 'working', label: 'Handing to pricing', detail: null, href: null });
  });

  it('handed to whoever actually took it', () => {
    const card = incomingCard(
      input({
        message: msg({ classification: 'customer_query' }),
        tasks: [
          task({}),
          task({ roleKey: 'customer_service_officer', kind: 'whatsapp.answer', summary: 'Answered' }),
        ],
      }),
    );
    expect(card.steps.at(-1)).toEqual({
      key: 'handed',
      label: 'Handed to the Customer Service Officer',
      state: 'done',
    });
    expect(card.result).toEqual({ tone: 'ok', label: 'Filed', detail: 'Answered', href: '/app/inbox/m1' });
  });

  it('unsure classification is said plainly', () => {
    const card = incomingCard(input({ message: msg({ classification: 'other', status: 'needs_review' }) }));
    expect(card.steps[2]!.label).toBe('Not sure what it is');
    expect(card.result).toEqual({
      tone: 'warn',
      label: 'Left for a person in Inbox',
      detail: null,
      href: '/app/inbox/m1',
    });
  });

  it('set aside with its reason', () => {
    const card = incomingCard(
      input({
        message: msg({ status: 'ignored', classification: 'marketing', ignoredReason: 'newsletter' }),
      }),
    );
    expect(card.steps.map((s) => s.label)).toEqual([
      'Stored',
      'Read by the Operations Coordinator',
      'Set aside · newsletter',
    ]);
    expect(card.result).toMatchObject({ tone: 'muted', label: 'Set aside', detail: 'newsletter' });
  });

  it('falls back on the sender’s address and a missing subject', () => {
    const card = incomingCard(input({ message: msg({ fromName: '  ', subject: null }) }));
    expect([card.from, card.subject]).toEqual(['layla.haddad@gmail.com', '(no subject)']);
    const wa = incomingCard(input({ message: msg({ channel: 'whatsapp', subject: null }) }));
    expect(wa.subject).toBe('WhatsApp message');
  });
});

describe('incomingCard: the result', () => {
  const cases: Array<{
    name: string;
    over: Partial<IncomingInput>;
    want: Partial<ReturnType<typeof incomingCard>['result']>;
  }> = [
    {
      name: 'a priced draft, with the code-computed total',
      over: { tasks: [task({}), pricing], quote: quote(), approvals: [approval({})] },
      want: {
        tone: 'ok',
        label: 'Priced draft ready for review',
        detail: 'Q-1201 · Jebel Ali → Riyadh · AED 5,816',
        href: '/app/approvals/a1',
      },
    },
    {
      name: 'supplier requests drafted',
      over: {
        quote: quote({ status: 'needs_rates' }),
        rateRequest: { id: 'r1', ref: 'RR-1001', status: 'drafted', suppliers: 3 },
        approvals: [approval({ id: 'a2', kind: 'send_rate_requests', title: 'Ask 3 suppliers' })],
      },
      want: {
        tone: 'accent',
        label: 'Supplier requests drafted for review',
        detail: 'RR-1001 · 3 suppliers · Jebel Ali → Riyadh',
        href: '/app/approvals/a2',
      },
    },
    {
      name: 'suppliers asked once the batch went',
      over: {
        quote: quote({ status: 'needs_rates' }),
        rateRequest: { id: 'r1', ref: 'RR-1001', status: 'sent', suppliers: 1 },
        approvals: [approval({ id: 'a2', kind: 'send_rate_requests', status: 'executed' })],
      },
      want: {
        tone: 'accent',
        label: 'Suppliers asked',
        detail: 'RR-1001 · 1 supplier · Jebel Ali → Riyadh',
        href: '/app/quotes/q1',
      },
    },
    {
      name: 'the customer asked for missing details',
      over: {
        quote: quote({ status: 'draft' }),
        approvals: [approval({ id: 'a3', kind: 'send_email', title: 'Ask for the weight' })],
      },
      want: { tone: 'accent', label: 'Customer asked for the missing details', href: '/app/approvals/a3' },
    },
    {
      name: 'handed to a person with the reason',
      over: {
        quote: quote({
          status: 'draft',
          handedToPersonReason: 'Fewer than two suppliers set up for Almaty → Jebel Ali (KZ)',
        }),
      },
      want: {
        tone: 'warn',
        label: 'Handed to a person',
        detail: 'Fewer than two suppliers set up for Almaty → Jebel Ali (KZ) · Q-1201',
        href: '/app/quotes/q1',
      },
    },
    {
      name: 'pricing’s note on a quote waiting for suppliers is not a hand-over',
      over: { quote: quote({ status: 'needs_rates', handedToPersonReason: 'No rate for this lane' }) },
      want: { tone: 'working', label: 'Finding suppliers to ask' },
    },
    {
      name: 'a rate sheet to import',
      over: {
        message: msg({ classification: 'document_submission' }),
        approvals: [
          approval({ id: 'a4', kind: 'import_rate_sheet', title: 'Gulfline air rates Nov.xlsx · 42 rates' }),
        ],
      },
      want: { tone: 'accent', label: 'Import this rate sheet?', href: '/app/approvals/a4' },
    },
    {
      name: 'which shipment',
      over: {
        message: msg({ classification: 'booking' }),
        approvals: [approval({ id: 'a5', kind: 'link_message' })],
      },
      want: { label: 'Asked you which shipment it is about', href: '/app/approvals/a5' },
    },
    {
      name: 'a failed crew task is never silent',
      over: { quote: quote({ status: 'pricing' }), tasks: [task({}), { ...pricing, status: 'failed' }] },
      want: {
        tone: 'crit',
        label: 'Could not finish · a person takes over',
        detail: 'Q-1201',
        href: '/app/quotes/q1',
      },
    },
    {
      name: 'pricing now',
      over: { quote: quote({ status: 'pricing' }), tasks: [task({}), { ...pricing, status: 'running' }] },
      want: { tone: 'working', label: 'Pricing now' },
    },
    {
      name: 'a draft quote while the Pricing Officer still works is not final',
      over: {
        quote: quote({ status: 'draft' }),
        tasks: [task({}), { ...pricing, status: 'running', finishedAt: null }],
      },
      want: { tone: 'working', label: 'Pricing now', detail: 'Q-1201 · Jebel Ali → Riyadh' },
    },
    {
      name: 'a quote sent',
      over: { quote: quote({ status: 'sent' }), approvals: [approval({ status: 'executed' })] },
      want: { tone: 'ok', label: 'Quote sent' },
    },
    {
      name: 'stuck after ten minutes',
      over: { now: LATER },
      want: {
        tone: 'crit',
        label: 'Stuck for over 10 minutes · a person takes over',
        detail: 'Last state: handing to pricing',
        href: '/app/inbox/m1',
      },
    },
    {
      name: 'a rejected draft is not shown as waiting',
      over: { quote: quote({ status: 'draft' }), approvals: [approval({ status: 'rejected' })] },
      want: { tone: 'warn', label: 'Draft left for a person' },
    },
  ];
  for (const c of cases)
    it(c.name, () => {
      expect(incomingCard(input(c.over)).result).toMatchObject(c.want);
    });
});
