import { describe, expect, it } from 'vitest';
import {
  briefPeriod,
  briefTemplate,
  renderBrief,
  replyTime,
  templateVariable,
  titleIsGrounded,
  type BriefFigures,
} from './brief';
import { zonedTime } from './time';

const TZ = 'Asia/Dubai';
const week = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
const at = (d: string, t = '07:30') => zonedTime(d, t, TZ);

describe('briefPeriod (D16)', () => {
  it('a normal day covers yesterday', () => {
    expect(briefPeriod(at('2026-10-26', '00:00'), at('2026-10-27'), TZ, [...week])).toEqual({
      start: at('2026-10-26', '00:00'),
      end: at('2026-10-27', '00:00'),
      label: 'Yesterday',
    });
  });
  it('Monday covers Friday to Sunday', () => {
    // Friday's brief covered Thursday; its period ended Friday 00:00.
    expect(briefPeriod(at('2026-10-23', '00:00'), at('2026-10-26'), TZ, [...week]).label).toBe(
      'Since Friday',
    );
    // The first brief ever, on a Monday, starts at the previous working day.
    expect(briefPeriod(null, at('2026-10-26'), TZ, [...week])).toMatchObject({
      start: at('2026-10-23', '00:00'),
      label: 'Since Friday',
    });
    expect(briefPeriod(null, at('2026-10-27'), TZ, [...week]).label).toBe('Yesterday');
  });
  it('never more than 7 days, never empty', () => {
    expect(briefPeriod(at('2026-09-01'), at('2026-10-27'), TZ, [...week]).start).toEqual(
      at('2026-10-20', '00:00'),
    );
    expect(briefPeriod(at('2026-10-27', '00:00'), at('2026-10-27'), TZ, [...week]).label).toBe('Yesterday');
    expect(briefPeriod(null, at('2026-10-27'), TZ, []).label).toBe('Yesterday');
  });
});

describe('template variables (D25)', () => {
  it('are one line, no tabs, no long runs of spaces, never empty, capped', () => {
    expect(templateVariable('Al Majid\nquote,\tAED   5,816')).toBe('Al Majid quote, AED 5,816');
    expect(templateVariable('   ')).toBe('—');
    // Never half a number: the cut falls on a space.
    expect(templateVariable('Gulf Line Haulage invoice INV-20931 is over by AED 2,150', 50)).toBe(
      'Gulf Line Haulage invoice INV-20931 is over by…',
    );
    expect(templateVariable('x'.repeat(80), 10)).toBe('xxxxxxxxx…');
  });
  it('reply times read as the mockup', () => {
    expect([replyTime(720), replyTime(12_000), replyTime(7200), replyTime(10), replyTime(null)]).toEqual([
      '12 min',
      '3 h 20 min',
      '2 h',
      '1 min',
      '—',
    ]);
  });
  it('the number guard: digits in a title must be in its facts', () => {
    expect(titleIsGrounded('Al Majid quote, AED 5,816', 'Q-1194 for Al Majid Trading, AED 5,816')).toBe(true);
    expect(titleIsGrounded('Al Majid quote, AED 5,861', 'Q-1194 for Al Majid Trading, AED 5,816')).toBe(
      false,
    );
    expect(titleIsGrounded('Desert Logistics invoice has no tax number', 'INV-5521, Desert Logistics')).toBe(
      true,
    );
  });
});

describe('briefTemplate (02 §3.5)', () => {
  const figures: BriefFigures = {
    shipmentsMoved: 41,
    delivered: 3,
    quoteRequests: 23,
    medianFirstReplySeconds: 720,
    quotesWon: 6,
    wonValueMinor: 1_840_000,
    checked: 227,
    flaggedMinor: 312_000,
    flaggedInvoices: 2,
  };
  const period = { start: at('2026-10-26', '00:00'), end: at('2026-10-27', '00:00'), label: 'Yesterday' };

  it('renders the mockup brief', () => {
    const t = briefTemplate({
      salutation: 'Mr. Khalid',
      period,
      figures,
      currency: 'AED',
      decisions: [
        { facts: 'Q-1194 for Al Majid Trading, AED 5,816', title: 'Al Majid quote, AED 5,816' },
        {
          facts: 'KCS-10318: commercial invoice missing, arrives Thursday 29 Oct',
          title: 'KCS-10318 invoice still missing, ship arrives Thursday',
        },
        {
          facts: 'INV-5521 from Desert Logistics: no TRN',
          title: 'Desert Logistics invoice has no tax number',
        },
      ],
    });
    expect(t.template).toBe('marsa_morning_brief');
    expect(renderBrief(t)).toBe(
      [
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
        '3. Desert Logistics invoice has no tax number',
      ].join('\n'),
    );
  });

  it('a title with a number not in its facts falls back to the facts; one decision uses the one-line template', () => {
    const t = briefTemplate({
      salutation: 'Mr. Khalid',
      period,
      figures,
      currency: 'AED',
      decisions: [{ facts: 'Q-1194 for Al Majid Trading, AED 5,816', title: 'Al Majid quote, AED 9,999' }],
    });
    expect(t.params.slice(11)).toEqual(['Q-1194 for Al Majid Trading, AED 5,816']);
    expect(t.template).toBe('marsa_morning_brief_1');
    expect(renderBrief(t)).toMatch(/1\. Q-1194 for Al Majid Trading, AED 5,816$/);
  });

  it('nothing pending uses the quiet template', () => {
    const t = briefTemplate({ salutation: 'Mr. Khalid', period, figures, currency: 'AED', decisions: [] });
    expect(t.template).toBe('marsa_morning_brief_quiet');
    expect(t.params).toHaveLength(11);
    expect(renderBrief(t)).toContain('Nothing needs your decision today.');
  });
});
