import type { pipelineRepo } from '@marsa/db';
import { describe, expect, it } from 'vitest';
import {
  cardView,
  deltaText,
  localDaysBetween,
  quietRow,
  quoteTimeline,
  speedBarWidth,
  updatedText,
} from './view';

const now = new Date('2026-10-27T05:46:00Z');
const card = (over: Partial<pipelineRepo.PipelineCard>): pipelineRepo.PipelineCard => ({
  id: 'q1',
  number: 'Q-1194',
  status: 'pending_approval',
  customerId: 'c1',
  customerName: 'Al Majid Trading LLC',
  mode: 'air',
  originCode: 'AEDXB',
  originName: 'Dubai',
  destinationCode: 'DEFRA',
  destinationName: 'Frankfurt',
  cargo: {},
  chargeableWeightKg: 480,
  options: [
    { totalMinor: 669_200, currency: 'AED' },
    { totalMinor: 581_600, currency: 'AED', recommended: true },
  ],
  selectedOptionIndex: null,
  sentAt: null,
  outcomeAt: null,
  outcomeReason: null,
  followupCount: 0,
  handedToPersonReason: null,
  followupDrafted: false,
  customerReply: null,
  partnerRates: null,
  pendingApprovalId: 'a1',
  createdAt: new Date('2026-10-27T01:06:00Z'),
  ...over,
});

describe('quote rows (design/screens/Quotes)', () => {
  it('Al Majid: waiting for approval, opens the approval', () => {
    expect(cardView(card({}), now, 'Asia/Dubai', 'AE')).toMatchObject({
      href: '/app/approvals/a1',
      column: 'drafted',
      state: { label: 'Waiting for approval', tone: 'accent' },
      stateLine: 'Waiting for approval',
      title: 'Al Majid Trading',
      sub: 'Q-1194 · 480 kg',
      lane: 'Q-1194 · Air · DXB → FRA · 480 kg',
      route: 'Dubai → Frankfurt',
      mode: 'Air',
      amount: 'AED 5,816',
      handledBy: 'Pricing Officer',
      updated: '4 h ago',
    });
  });

  it('Horizon Foods: no amount yet, the partner rates line instead', () => {
    const v = cardView(
      card({
        customerName: 'Horizon Foods',
        mode: 'sea_fcl',
        originCode: 'AEJEA',
        originName: 'Jebel Ali',
        destinationCode: 'KENBO',
        destinationName: 'Nairobi',
        cargo: { doorDelivery: true },
        chargeableWeightKg: null,
        options: [],
        partnerRates: { replied: 3, asked: 4 },
      }),
      now,
      'Asia/Dubai',
      'AE',
    );
    expect(v).toMatchObject({
      lane: 'Q-1194 · Sea · Jebel Ali → Nairobi door',
      route: 'Jebel Ali → Nairobi door',
      amount: null,
      stateLine: 'Waiting for partner rates · 3 of 4 rates in',
      handledBy: 'Procurement Officer',
      // Its pending draft does not wait on you yet: the row opens the quote.
      href: '/app/quotes/q1',
    });
  });

  it('a quote without a decision opens its own page; the gross weight stands in', () => {
    const v = cardView(
      card({
        pendingApprovalId: null,
        status: 'sent',
        chargeableWeightKg: null,
        cargo: { grossWeightKg: 1150 },
      }),
      now,
      'Asia/Dubai',
      'AE',
    );
    expect(v.href).toBe('/app/quotes/q1');
    expect(v.sub).toBe('Q-1194 · 1.2 t');
    expect(cardView(card({ customerName: null }), now, 'Asia/Dubai', 'AE').title).toBe('Customer to confirm');
  });

  it('when a row last moved: minutes today, then yesterday, then the date', () => {
    expect(updatedText(new Date('2026-10-27T05:42:00Z'), now, 'Asia/Dubai')).toBe('4 min ago');
    // 23:00 in Dubai the day before is "Yesterday" though under 24 hours ago.
    expect(updatedText(new Date('2026-10-26T19:00:00Z'), now, 'Asia/Dubai')).toBe('Yesterday');
    expect(updatedText(new Date('2026-10-21T08:00:00Z'), now, 'Asia/Dubai')).toBe('21 Oct');
    const followed = cardView(
      card({ status: 'sent', sentAt: new Date('2026-10-23T03:46:00Z'), followupDrafted: true }),
      now,
      'Asia/Dubai',
      'AE',
    );
    expect(followed).toMatchObject({
      column: 'followed_up',
      stateLine: 'Follow-up drafted · No reply in 4 days',
      handledBy: 'Sales Coordinator',
      href: '/app/approvals/a1',
    });
  });

  it('speed bars and deltas', () => {
    expect([speedBarWidth(34, 34), speedBarWidth(22, 34), speedBarWidth(11, 34)]).toEqual([100, 65, 32]);
    expect([speedBarWidth(null, 34), speedBarWidth(10, null), speedBarWidth(0, 0)]).toEqual([0, 0, 0]);
    expect(deltaText(9, '%', 'September')).toBe('+9% vs September');
    expect(deltaText(-3, ' points', 'last week')).toBe('−3 points vs last week');
    expect(deltaText(0, '%', 'September')).toBe('±0% vs September');
    expect(deltaText(null, '%', 'September')).toBeNull();
  });
});

describe('the quote timeline (02 §2.9)', () => {
  const tz = 'Asia/Dubai';
  const base = {
    status: 'pending_approval' as const,
    requestReceivedAt: new Date('2026-10-27T05:06:00Z'),
    sentAt: null,
    firstReplySeconds: null,
    followupCount: 0,
    lastFollowupAt: null,
    outcomeAt: null,
    outcomeReason: null,
  };
  const draft = {
    kind: 'send_quote',
    status: 'pending',
    edited: false,
    createdAt: new Date('2026-10-27T05:07:00Z'),
    decidedAt: null,
    decidedByName: null,
  };

  it('Q-1194: requested and drafted, waiting for approval', () => {
    expect(quoteTimeline(base, [draft], tz)).toEqual([
      { id: 'requested', title: 'Requested', meta: '27 Oct, 09:06', state: 'done' },
      { id: 'drafted', title: 'Drafted by the Pricing Officer', meta: '27 Oct, 09:07', state: 'done' },
      { id: 'approved', title: 'Waiting for approval', meta: null, state: 'now' },
      { id: 'sent', title: 'Sent', meta: null, state: 'todo' },
      { id: 'followed_up', title: 'Followed up', meta: null, state: 'todo' },
      { id: 'outcome', title: 'Won or lost', meta: null, state: 'todo' },
    ]);
  });

  it('sent after an edited approval, followed up twice, then lost on price', () => {
    const items = quoteTimeline(
      {
        ...base,
        status: 'lost',
        sentAt: new Date('2026-10-20T06:00:00Z'),
        firstReplySeconds: 840,
        followupCount: 2,
        lastFollowupAt: new Date('2026-10-24T06:00:00Z'),
        outcomeAt: new Date('2026-10-25T06:00:00Z'),
        outcomeReason: 'price',
      },
      [
        {
          ...draft,
          status: 'executed',
          edited: true,
          decidedAt: new Date('2026-10-20T05:59:00Z'),
          decidedByName: 'Faisal Rahman',
        },
      ],
      tz,
    );
    expect(items.map((i) => [i.title, i.meta, i.state])).toEqual([
      ['Requested', '27 Oct, 09:06', 'done'],
      ['Drafted by the Pricing Officer', '27 Oct, 09:07', 'done'],
      ['Approved with edits by Faisal Rahman', '20 Oct, 09:59', 'done'],
      ['Sent', '20 Oct, 10:00 · first reply 14 min', 'done'],
      ['Followed up 2 times', 'last 24 Oct, 10:00', 'done'],
      ['Lost on price', '25 Oct, 10:00', 'done'],
    ]);
  });

  it('details missing: the question to the customer waits for approval, then the customer', () => {
    const ask = { ...draft, kind: 'send_email' };
    const asking = quoteTimeline({ ...base, status: 'draft' }, [ask], tz);
    expect(asking.map((i) => [i.title, i.state]).slice(0, 3)).toEqual([
      ['Requested', 'done'],
      ['Question for the customer, waiting for approval', 'now'],
      ['Waiting for approval', 'todo'],
    ]);
    const sent = { ...ask, status: 'executed', decidedAt: new Date('2026-10-27T05:10:00Z') };
    const waiting = quoteTimeline({ ...base, status: 'draft' }, [sent], tz);
    expect(waiting.map((i) => [i.title, i.meta, i.state]).slice(0, 3)).toEqual([
      ['Requested', '27 Oct, 09:06', 'done'],
      ['Asked the customer for the missing details', '27 Oct, 09:10', 'done'],
      ['Waiting for the customer’s details', null, 'now'],
    ]);
  });

  it('waiting for partner rates; a follow-up drafted; won; rejected; expired', () => {
    expect(quoteTimeline({ ...base, status: 'needs_rates' }, [], tz)[1]).toMatchObject({
      title: 'Waiting for partner rates',
      state: 'now',
    });
    const followup = { ...draft, kind: 'send_followup', createdAt: new Date('2026-10-27T05:00:00Z') };
    const sent = {
      ...base,
      status: 'sent' as const,
      sentAt: new Date('2026-10-25T05:10:00Z'),
      firstReplySeconds: 600,
    };
    expect(quoteTimeline(sent, [{ ...draft, status: 'executed' }, followup], tz)[4]).toMatchObject({
      title: 'Follow-up drafted',
      state: 'now',
    });
    expect(
      quoteTimeline({ ...sent, status: 'won', outcomeAt: new Date('2026-10-26T05:10:00Z') }, [], tz)[5],
    ).toMatchObject({ title: 'Won', state: 'done' });
    expect(
      quoteTimeline({ ...sent, status: 'won', outcomeAt: new Date('2026-10-26T05:10:00Z') }, [], tz)[4],
    ).toMatchObject({ title: 'Not followed up', state: 'done' });
    expect(
      quoteTimeline(
        base,
        [
          {
            ...draft,
            status: 'rejected',
            decidedByName: 'Reema Haddad',
            decidedAt: new Date('2026-10-27T05:20:00Z'),
          },
        ],
        tz,
      )[2],
    ).toMatchObject({ title: 'Rejected by Reema Haddad', state: 'done' });
    expect(
      quoteTimeline({ ...sent, status: 'expired', outcomeAt: new Date('2026-11-01T05:10:00Z') }, [], tz)[5],
    ).toMatchObject({ title: 'Expired without an answer', state: 'done' });
  });
});

describe('customers gone quiet rows (02 §3.8)', () => {
  const checkin = {
    id: 'c1',
    tenantId: 't',
    organizationId: 'o1',
    name: 'Al Fajr Building Materials LLC',
    perMonth: 6,
    usually: '6 containers / month',
    usualLane: 'Shanghai → Jebel Ali',
    lastShipmentAt: new Date('2026-08-30T04:30:00Z'),
    daysSinceLast: 58,
    lostVolume: 'high' as const,
    draft: { subject: 'Checking in', body: 'Dear Mr. Saeed', language: 'ar' as const, to: 'p@alfajr.ae' },
    status: 'suggested' as const,
    snoozedUntil: null,
    approvalId: null,
    createdAt: new Date('2026-10-26T01:35:00Z'),
    updatedAt: new Date('2026-10-26T01:35:00Z'),
  };
  const now = new Date('2026-10-27T05:46:00Z');

  it('counts local calendar days and shows the mockup chips', () => {
    expect(quietRow(checkin, now, 'Asia/Dubai')).toMatchObject({
      name: 'Al Fajr Building Materials',
      lastShipment: '58 days ago',
      lostVolume: { label: 'High', tone: 'crit' },
      ready: true,
    });
  });

  it('a check-in without a contact email is not ready', () => {
    expect(quietRow({ ...checkin, draft: { ...checkin.draft, to: null } }, now, 'Asia/Dubai').ready).toBe(
      false,
    );
  });

  it('a shipment late last night is yesterday, not today', () => {
    expect(localDaysBetween(new Date('2026-10-26T19:30:00Z'), now, 'Asia/Dubai')).toBe(1);
    expect(localDaysBetween(new Date('2026-10-26T20:30:00Z'), now, 'Asia/Dubai')).toBe(0);
  });
});
