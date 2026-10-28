import { CREW_ROLE_KEYS } from '@marsa/core/crew';
import { describe, expect, it } from 'vitest';
import {
  assistLine,
  crewStatus,
  hiredLine,
  operatorLine,
  pitchSentence,
  roleLine,
  roleStats,
  rolesOfGroup,
  talkToOperatorHref,
  teaser,
  type CrewFigures,
} from './view';

// The Crew page's words, checked against 09 §1.5 Crew's card figures.

const DEMO: CrewFigures = {
  currency: 'AED',
  timeZone: 'Asia/Dubai',
  monthShort: 'Oct',
  linking: { linkedToday: 312, accuracyPercent: 99.1 },
  checked: { documents: 186, invoices: 41, mismatches: 4 },
  chasesToday: 9,
  documentsRecovered: 31,
  apFlaggedMonthMinor: 1_864_000,
  brief: {
    enabled: true,
    time: '07:30',
    sentAt: new Date('2026-10-27T03:30:00Z'),
    weeklyReportDay: 'mon',
  },
  quotesToday: 23,
  pricingUneditedPercent: 84,
  partners: { openRequests: 6, partnersAsked: 19, medianReplyMinutes: 160 },
  followupsToday: 5,
  wonAfterFollowup: 17,
  chats: { chats: 38, handedOver: 4 },
  money: { unbilledMinor: 0, shipmentsScanned: 0 },
  collections: { followedUpMinor: 0, collectedMinor: 0 },
  tenders: { openTenders: 0, lanesPriced: 0 },
  knowledge: { answered: 0, didntKnowPercent: null },
  unbilledHintMinor: 60_000,
};

const values = (role: Parameters<typeof roleStats>[0], f = DEMO) =>
  roleStats(role, f).map((s) => `${s.label}: ${s.value}`);

describe('crew card figures (09 §1.5 Crew)', () => {
  it.each([
    ['operations_coordinator', ['Today: 312 emails linked', 'Accuracy, 7 days: 99.1%']],
    ['documentation_officer', ['Today: 186 documents', 'Mismatches caught: 4']],
    ['shipment_controller', ['Today: 9 chases drafted', 'Documents recovered, 7 days: 31']],
    ['accounts_payable_officer', ['Today: 41 invoices', 'Flagged this month: AED 18,640']],
    ['chief_of_staff', ['Morning brief: Sent 07:30', 'Weekly report: Mondays']],
    ['pricing_officer', ['Today: 23 quotes drafted', 'Approved without edits: 84%']],
    ['procurement_officer', ['Open requests: 6 to 19 partners', 'Median partner reply: 2 h 40 min']],
    ['sales_coordinator', ['Follow-ups today: 5', 'Won after follow-up, Oct: 17 quotes']],
    ['customer_service_officer', ['Chats today: 38', 'Handed to staff: 4']],
  ] as const)('%s', (role, expected) => expect(values(role)).toEqual(expected));

  it('every role has two figures and a phone line', () => {
    for (const role of CREW_ROLE_KEYS) {
      expect(roleStats(role, DEMO)).toHaveLength(2);
      expect(roleLine(role, DEMO).length).toBeGreaterThan(10);
    }
  });

  it('the phone lines read as in the mockup', () => {
    expect(roleLine('operations_coordinator', DEMO)).toBe('312 emails linked today · 99.1% accuracy');
    expect(roleLine('procurement_officer', DEMO)).toBe('6 requests to 19 partners · median reply 2 h 40 min');
    expect(roleLine('chief_of_staff', DEMO)).toBe('Morning brief sent 07:30 · weekly report on Mondays');
  });

  it('a brief not sent yet is due at its time, and off when the brief is switched off', () => {
    const due = { ...DEMO, brief: { ...DEMO.brief, sentAt: null } };
    expect(values('chief_of_staff', due)[0]).toBe('Morning brief: Due 07:30');
    expect(values('chief_of_staff', { ...due, brief: { ...due.brief, enabled: false } })[0]).toBe(
      'Morning brief: Off',
    );
  });

  it('empty figures say so instead of inventing a number', () => {
    const empty: CrewFigures = {
      ...DEMO,
      linking: { linkedToday: 1, accuracyPercent: null },
      partners: { openRequests: 0, partnersAsked: 0, medianReplyMinutes: null },
      pricingUneditedPercent: null,
    };
    expect(values('operations_coordinator', empty)).toEqual(['Today: 1 email linked', 'Accuracy, 7 days: —']);
    expect(values('procurement_officer', empty)).toEqual(['Open requests: None', 'Median partner reply: —']);
    expect(values('pricing_officer', empty)[1]).toBe('Approved without edits: —');
    expect(values('knowledge_officer', empty)[1]).toBe('"Didn\'t know" rate: —');
  });

  it('the Full crew figures once hired', () => {
    const full: CrewFigures = {
      ...DEMO,
      money: { unbilledMinor: 60_000, shipmentsScanned: 48 },
      collections: { followedUpMinor: 4_210_000, collectedMinor: 1_200_000 },
      tenders: { openTenders: 1, lanesPriced: 150 },
      knowledge: { answered: 12, didntKnowPercent: 8 },
    };
    expect(values('cost_controller', full)).toEqual([
      'Unbilled found this month: AED 600',
      'Shipments scanned: 48',
    ]);
    expect(values('credit_controller', full)).toEqual([
      'Overdue followed up: AED 42,100',
      'Collected after reminder: AED 12,000',
    ]);
    expect(values('tender_analyst', full)).toEqual(['Open tenders: 1', 'Lanes priced, Oct: 150']);
    expect(values('knowledge_officer', full)).toEqual([
      'Questions answered, 7 days: 12',
      '"Didn\'t know" rate: 8%',
    ]);
  });
});

describe('crew page', () => {
  it('groups follow the packages: five Core, four Growth, four Full', () => {
    expect(rolesOfGroup('core')).toHaveLength(5);
    expect(rolesOfGroup('growth')).toHaveLength(4);
    expect(rolesOfGroup('full')).toEqual([
      'cost_controller',
      'credit_controller',
      'tender_analyst',
      'knowledge_officer',
    ]);
  });

  it('status: outside the package or disabled is not hired; off is paused; a failed job needs attention', () => {
    const none = new Set<never>();
    const row = { roleKey: 'pricing_officer', enabled: true, mode: 'normal' } as const;
    expect(crewStatus('pricing_officer', { package: 'core', row, attention: none })).toBe('not_hired');
    expect(
      crewStatus('pricing_officer', { package: 'growth', row: { ...row, enabled: false }, attention: none }),
    ).toBe('not_hired');
    expect(crewStatus('pricing_officer', { package: 'growth', row: undefined, attention: none })).toBe(
      'not_hired',
    );
    expect(
      crewStatus('pricing_officer', { package: 'growth', row: { ...row, mode: 'off' }, attention: none }),
    ).toBe('paused');
    expect(
      crewStatus('pricing_officer', { package: 'growth', row, attention: new Set(['pricing_officer']) }),
    ).toBe('attention');
    expect(
      crewStatus('pricing_officer', {
        package: 'growth',
        row: { ...row, mode: 'draft_only' },
        attention: none,
      }),
    ).toBe('working');
    // Scheduled crew are hired but not "working" (B35); a failure still needs attention.
    const cos = { roleKey: 'chief_of_staff', enabled: true, mode: 'normal' } as const;
    expect(crewStatus('chief_of_staff', { package: 'core', row: cos, attention: none })).toBe('scheduled');
    expect(
      crewStatus('chief_of_staff', { package: 'core', row: cos, attention: new Set(['chief_of_staff']) }),
    ).toBe('attention');
    expect(
      crewStatus('chief_of_staff', { package: 'core', row: { ...cos, mode: 'off' }, attention: none }),
    ).toBe('paused');
  });

  it('the phone header says how many are hired and how many work today, as Mission Control counts', () => {
    expect(hiredLine(9, 8)).toBe('crew members hired · 8 working today');
    expect(hiredLine(1, 1)).toBe('crew member hired · 1 working today');
    expect(hiredLine(9, 0)).toBe('crew members hired');
  });

  it('the header counts the crew that assist', () => {
    expect(assistLine(9)).toBe(
      'Nine crew members assist your teams today. Each one learns from every correction your staff make.',
    );
    expect(assistLine(1)).toMatch(/^One crew member assists/);
    expect(assistLine(0)).toMatch(/^No crew member/);
  });

  it('the operator card uses the first name, and the role alone when no operator is named', () => {
    expect(operatorLine('Nawfel Bacha')).toEqual({ line: 'Nawfel · your Marsa operator', initials: 'NB' });
    expect(operatorLine(undefined)).toEqual({ line: 'Your Marsa operator', initials: 'M' });
  });

  it('talking to the operator opens WhatsApp only when there is a support number', () => {
    expect(talkToOperatorHref(undefined, 'Kanzara')).toBeNull();
    expect(talkToOperatorHref('+971558077451', 'Kanzara Cargo')).toMatch(
      /^https:\/\/wa\.me\/971558077451\?text=Hello%2C%20this%20is%20Kanzara%20Cargo/,
    );
  });

  it('a pitch reads as a sentence on the phone', () => {
    expect(pitchSentence('credit_controller')).toBe('Reminds customers about overdue invoices');
  });

  it('only the Cost Controller has a teaser, and only with something spotted', () => {
    expect(teaser('cost_controller', DEMO)).toBe('Already spotted AED 600 this week through your invoices.');
    expect(teaser('cost_controller', DEMO, true)).toBe('Already spotted AED 600 this week');
    expect(teaser('cost_controller', { ...DEMO, unbilledHintMinor: 0 })).toBeNull();
    expect(teaser('tender_analyst', DEMO)).toBeNull();
  });
});
