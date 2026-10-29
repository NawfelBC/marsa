import { CREW_ROLE_KEYS } from '@marsa/core/crew';
import { describe, expect, it } from 'vitest';
import {
  assistLine,
  crewStatus,
  hiredLine,
  operatorLine,
  pitchSentence,
  roleFigures,
  roleLine,
  rolesOfGroup,
  talkToOperatorHref,
  unbilledHint,
  type CrewFigures,
} from './view';

// The Crew page's words, checked against 09 §1.5 Crew's figures and design/screens/Crew.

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

const values = (role: Parameters<typeof roleFigures>[0], f = DEMO) => {
  const { today, record } = roleFigures(role, f);
  return [`${today.value} ${today.label}`, `${record.value} ${record.label}`];
};

describe('crew figures (09 §1.5 Crew)', () => {
  it.each([
    ['operations_coordinator', ['312 emails linked', '99.1% accuracy, 7 days']],
    ['documentation_officer', ['186 documents checked', '4 mismatches caught today']],
    ['shipment_controller', ['9 chases drafted', '31 documents recovered, 7 days']],
    ['accounts_payable_officer', ['41 invoices checked', 'AED 18,640 flagged this month']],
    ['chief_of_staff', ['07:30 morning brief sent', 'Mondays weekly report']],
    ['pricing_officer', ['23 quotes drafted', '84% approved without edits']],
    ['procurement_officer', ['6 open requests to 19 partners', '2 h 40 min median partner reply']],
    ['sales_coordinator', ['5 follow-ups', '17 quotes won after follow-up, Oct']],
    ['customer_service_officer', ['38 chats', '4 handed to staff today']],
  ] as const)('%s', (role, expected) => expect(values(role)).toEqual(expected));

  it('every role has two figures and a phone line', () => {
    for (const role of CREW_ROLE_KEYS) {
      const { today, record } = roleFigures(role, DEMO);
      expect(today.value && today.label && record.value && record.label).toBeTruthy();
      expect(roleLine(role, DEMO).length).toBeGreaterThan(10);
    }
  });

  it('the phone lines read as in the design', () => {
    expect(roleLine('operations_coordinator', DEMO)).toBe('312 emails linked today');
    expect(roleLine('documentation_officer', DEMO)).toBe('186 documents · 4 mismatches');
    expect(roleLine('procurement_officer', DEMO)).toBe('6 open requests to 19 partners');
    expect(roleLine('chief_of_staff', DEMO)).toBe('Morning brief sent 07:30');
    expect(roleLine('customer_service_officer', DEMO)).toBe('38 chats · 4 handed to staff');
  });

  it('a brief not sent yet is due at its time, and off when the brief is switched off', () => {
    const due = { ...DEMO, brief: { ...DEMO.brief, sentAt: null } };
    expect(values('chief_of_staff', due)[0]).toBe('07:30 morning brief due');
    expect(roleLine('chief_of_staff', due)).toBe('Morning brief due 07:30');
    const off = { ...due, brief: { ...due.brief, enabled: false } };
    expect(values('chief_of_staff', off)[0]).toBe('Off morning brief');
    expect(roleLine('chief_of_staff', off)).toBe('Morning brief off');
  });

  it('empty figures say so instead of inventing a number, and one reads singular', () => {
    const empty: CrewFigures = {
      ...DEMO,
      linking: { linkedToday: 1, accuracyPercent: null },
      partners: { openRequests: 0, partnersAsked: 0, medianReplyMinutes: null },
      pricingUneditedPercent: null,
    };
    expect(values('operations_coordinator', empty)).toEqual(['1 email linked', '— accuracy, 7 days']);
    expect(values('procurement_officer', empty)).toEqual(['None open requests', '— median partner reply']);
    expect(roleLine('procurement_officer', empty)).toBe('No open requests');
    expect(values('pricing_officer', empty)[1]).toBe('— approved without edits');
    expect(values('knowledge_officer', empty)[1]).toBe('— "didn\'t know" rate');
    const one = { ...DEMO, partners: { openRequests: 1, partnersAsked: 1, medianReplyMinutes: 30 } };
    expect(values('procurement_officer', one)[0]).toBe('1 open request to 1 partner');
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
      'AED 600 unbilled found this month',
      '48 shipments scanned',
    ]);
    expect(values('credit_controller', full)).toEqual([
      'AED 42,100 overdue followed up',
      'AED 12,000 collected after reminder',
    ]);
    expect(values('tender_analyst', full)).toEqual(['1 open tender', '150 lanes priced, Oct']);
    expect(values('knowledge_officer', full)).toEqual([
      '12 questions answered, 7 days',
      '8% "didn\'t know" rate',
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

  it('the phone says how many are hired and how many work today, as Home counts', () => {
    expect(hiredLine(9, 8)).toBe('9 crew members · 8 working today');
    expect(hiredLine(1, 1)).toBe('1 crew member · 1 working today');
    expect(hiredLine(9, 0)).toBe('9 crew members');
  });

  it('the header counts the crew that assist', () => {
    expect(assistLine(9)).toBe(
      '9 crew members assist your teams. Each one learns from every correction your staff make.',
    );
    expect(assistLine(1)).toMatch(/^1 crew member assists/);
    expect(assistLine(0)).toMatch(/^No crew member/);
  });

  it('the operator line uses the first name and the review day, and the role when no one is named', () => {
    expect(operatorLine('Nawfel Bacha', 'thu')).toBe('Supervised by Nawfel · quality review on Thursdays');
    expect(operatorLine(undefined, 'mon')).toBe(
      'Supervised by your Marsa operator · quality review on Mondays',
    );
  });

  it('talking to the operator opens WhatsApp only when there is a support number', () => {
    expect(talkToOperatorHref(undefined, 'Kanzara')).toBeNull();
    expect(talkToOperatorHref('+971558077451', 'Kanzara Cargo')).toMatch(
      /^https:\/\/wa\.me\/971558077451\?text=Hello%2C%20this%20is%20Kanzara%20Cargo/,
    );
  });

  it('a pitch reads as a sentence', () => {
    expect(pitchSentence('credit_controller')).toBe('Reminds customers about overdue invoices');
  });

  it('only the Cost Controller has a hint, and only with something spotted', () => {
    expect(unbilledHint('cost_controller', DEMO)).toBe('AED 600');
    expect(unbilledHint('cost_controller', { ...DEMO, unbilledHintMinor: 0 })).toBeNull();
    expect(unbilledHint('tender_analyst', DEMO)).toBeNull();
  });
});
