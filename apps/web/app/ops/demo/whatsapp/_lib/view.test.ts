import { describe, expect, it } from 'vitest';
import { briefCard, conversation } from './view';

const BRIEF = [
  'Good morning, Mr. Khalid',
  'Yesterday',
  '· 41 shipments moved, 3 delivered',
  '· 23 quote requests, median reply 12 min',
  '· 6 quotes won, AED 18,400 of business',
  '· 227 documents and invoices checked',
  '· AED 3,120 flagged on 2 supplier invoices',
  'Needs a decision today',
  '1. Al Majid quote, AED 5,816',
  '2. KCS-10318 invoice still missing, ship arrives Thursday',
].join('\n');

describe('the simulator conversation (09 §3.8)', () => {
  it('reads the brief back into the card of the mockup, the flagged line in amber', () => {
    const card = briefCard(BRIEF, 312_000);
    expect(card.greeting).toBe('Good morning, Mr. Khalid');
    expect(card.period).toBe('Yesterday');
    expect(card.figures).toHaveLength(5);
    expect(card.figures[4]).toEqual({ text: '· AED 3,120 flagged on 2 supplier invoices', warn: true });
    expect(card.decisions).toEqual([
      '1. Al Majid quote, AED 5,816',
      '2. KCS-10318 invoice still missing, ship arrives Thursday',
    ]);
    expect(card.quiet).toBeNull();
  });

  it('a quiet brief has no decisions and nothing flagged in amber when nothing was flagged', () => {
    const quiet = [...BRIEF.split('\n').slice(0, 7), 'Nothing needs your decision today.'].join('\n');
    const card = briefCard(quiet.replace('AED 3,120 flagged on 2', 'AED 0 flagged on 0'), 0);
    expect(card.decisionsTitle).toBeNull();
    expect(card.quiet).toBe('Nothing needs your decision today.');
    expect(card.figures.some((f) => f.warn)).toBe(false);
  });

  it('orders briefs and messages under day chips; the brief appears once', () => {
    const at = (iso: string) => new Date(iso);
    const items = conversation(
      [{ id: 'b1', sentAt: at('2026-10-27T03:30:00Z'), text: BRIEF, flaggedMinor: 0 }],
      [
        {
          id: 'm2',
          direction: 'outbound',
          externalId: 'sim:brief:b1:1:u',
          text: BRIEF,
          at: at('2026-10-27T03:30:00Z'),
        },
        {
          id: 'm3',
          direction: 'inbound',
          externalId: 'x',
          text: 'Approve the Al Majid quote',
          at: at('2026-10-27T03:41:00Z'),
        },
        { id: 'm1', direction: 'outbound', externalId: 'y', text: 'Earlier', at: at('2026-10-26T15:00:00Z') },
      ],
      'Asia/Dubai',
    );
    expect(items.map((i) => (i.kind === 'day' ? i.label : i.kind === 'brief' ? 'brief' : i.text))).toEqual([
      'Monday 26 Oct',
      'Earlier',
      'Tuesday 27 Oct',
      'brief',
      'Approve the Al Majid quote',
    ]);
    const reply = items.at(-1);
    expect(reply).toMatchObject({ kind: 'message', mine: true, time: '07:41' });
  });
});
