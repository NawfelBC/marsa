import { describe, expect, it } from 'vitest';
import {
  businessHoursBetween,
  CHASE_LIMITS,
  chaseSubject,
  chaseTone,
  inChaseWindow,
  missingDocumentsFlag,
  neededBy,
  planChases,
  requirementVerdict,
  responsibleParty,
  snoozeUntil,
  type ChaseCandidate,
  type ChaseClock,
  type ChaseRequirement,
  type ChaseShipment,
} from './chases';
import { zonedTime } from './time';

const TZ = 'Asia/Dubai';
const clock: ChaseClock = {
  timeZone: TZ,
  workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
  publicHolidays: ['2026-12-02'],
  workdayStart: '07:00',
  workdayEnd: '19:00',
};
const lead = { beforeEta: 72, beforeEtd: 48 };
// Tuesday 27 October 2026, 09:46 Dubai (the demo anchor).
const now = zonedTime('2026-10-27', '09:46', TZ);
const at = (date: string, time = '12:00') => zonedTime(date, time, TZ);

const shipment = (over: Partial<ChaseShipment> = {}): ChaseShipment => ({
  id: 's1',
  direction: 'import',
  etd: at('2026-10-20'),
  eta: at('2026-10-29', '06:00'),
  cancelled: false,
  ...over,
});
const requirement = (over: Partial<ChaseRequirement> = {}): ChaseRequirement => ({
  id: 'r1',
  shipmentId: 's1',
  docType: 'commercial_invoice',
  status: 'missing',
  dueAt: null,
  chaseCount: 0,
  lastChasedAt: null,
  openChase: false,
  lastReplyAt: null,
  snoozedUntil: null,
  ...over,
});

describe('responsibleParty (02 §3.3 step 1)', () => {
  it.each([
    ['commercial_invoice', 'export', false, 'shipper'],
    ['packing_list', 'import', false, 'shipper'],
    ['certificate_of_origin', 'import', true, 'partner_agent'],
    ['bill_of_lading', 'import', true, 'carrier'],
    ['arrival_notice', 'import', false, 'carrier'],
    ['delivery_order', 'export', false, 'carrier'],
    ['air_waybill', 'export', false, 'carrier'],
  ] as const)('%s on %s (agent %s) comes from the %s', (doc, direction, agent, party) => {
    expect(responsibleParty(doc, direction, agent)).toBe(party);
  });
});

describe('businessHoursBetween', () => {
  it('counts working hours only', () => {
    // Tuesday 09:00 → Wednesday 09:00: 10 h Tuesday + 2 h Wednesday.
    expect(businessHoursBetween(at('2026-10-27', '09:00'), at('2026-10-28', '09:00'), clock)).toBe(12);
    // Friday 17:00 → Monday 09:00: 2 h Friday + 2 h Monday (the weekend does not count).
    expect(businessHoursBetween(at('2026-10-30', '17:00'), at('2026-11-02', '09:00'), clock)).toBe(4);
    // A public holiday does not count.
    expect(businessHoursBetween(at('2026-12-01', '18:00'), at('2026-12-03', '08:00'), clock)).toBe(2);
    expect(businessHoursBetween(at('2026-10-28'), at('2026-10-27'), clock)).toBe(0);
    // Night hours do not count.
    expect(businessHoursBetween(at('2026-10-27', '20:00'), at('2026-10-28', '06:00'), clock)).toBe(0);
  });
});

describe('when to chase', () => {
  it('a document is needed by its own due time, else arrival (import) or departure (export)', () => {
    expect(neededBy(requirement({ dueAt: at('2026-10-28') }), shipment())).toEqual(at('2026-10-28'));
    expect(neededBy(requirement(), shipment())).toEqual(at('2026-10-29', '06:00'));
    expect(neededBy(requirement(), shipment({ direction: 'export', etd: at('2026-10-30') }))).toEqual(
      at('2026-10-30'),
    );
    expect(neededBy(requirement(), shipment({ direction: 'export', etd: null }))).toEqual(
      at('2026-10-29', '06:00'),
    );
  });

  it('chases inside the lead time: 72 h before arrival, 48 h before departure', () => {
    expect(inChaseWindow(requirement(), shipment(), lead, now)).toBe(true);
    expect(inChaseWindow(requirement(), shipment({ eta: at('2026-11-05') }), lead, now)).toBe(false);
    expect(
      inChaseWindow(
        requirement(),
        shipment({ direction: 'export', etd: at('2026-10-29', '08:00') }),
        lead,
        now,
      ),
    ).toBe(true);
    expect(
      inChaseWindow(
        requirement(),
        shipment({ direction: 'export', etd: at('2026-10-30', '12:00') }),
        lead,
        now,
      ),
    ).toBe(false);
    expect(inChaseWindow(requirement(), shipment({ eta: null }), lead, now)).toBe(false);
  });

  it('not long past: a document needed over 14 days ago is no longer chased (a pilot entering old shipments)', () => {
    expect(inChaseWindow(requirement(), shipment({ eta: at('2026-10-20') }), lead, now)).toBe(true);
    expect(inChaseWindow(requirement(), shipment({ eta: at('2026-10-12') }), lead, now)).toBe(false);
  });

  it.each<[string, Partial<ChaseRequirement>, Partial<ChaseShipment>, string]>([
    ['first chase', {}, {}, 'chase:1'],
    ['received', { status: 'received' }, {}, 'not_missing'],
    ['delivered shipment', {}, { delivered: true }, 'delivered'],
    ['waived', { status: 'waived' }, {}, 'not_missing'],
    ['cancelled shipment', {}, { cancelled: true }, 'cancelled'],
    ['not yet due', {}, { eta: at('2026-11-10') }, 'not_due'],
    ['no date at all', {}, { eta: null, etd: null }, 'no_due_date'],
    ['a chase is waiting for approval', { openChase: true }, {}, 'open_chase'],
    ['promised for later', { snoozedUntil: at('2026-10-28') }, {}, 'snoozed'],
    [
      'second chase after 24 business hours',
      { chaseCount: 1, lastChasedAt: at('2026-10-23', '09:00') },
      {},
      'chase:2',
    ],
    ['too soon after the first', { chaseCount: 1, lastChasedAt: at('2026-10-26', '15:00') }, {}, 'too_soon'],
    [
      'a reply restarts the wait',
      { chaseCount: 1, lastChasedAt: at('2026-10-22', '08:00'), lastReplyAt: at('2026-10-27', '08:00') },
      {},
      'too_soon',
    ],
    [
      'an older reply does not',
      { chaseCount: 1, lastChasedAt: at('2026-10-22', '08:00'), lastReplyAt: at('2026-10-21', '08:00') },
      {},
      'chase:2',
    ],
    ['third chase is urgent', { chaseCount: 2, lastChasedAt: at('2026-10-22') }, {}, 'chase:3'],
    [
      'after three chases a person takes over',
      { chaseCount: 3, lastChasedAt: at('2026-10-22') },
      {},
      'escalate',
    ],
  ])('%s', (_name, r, s, expected) => {
    const v = requirementVerdict(requirement(r), shipment(s), lead, clock, now);
    const text = v.kind === 'chase' ? `chase:${v.chaseNumber}` : v.kind === 'skip' ? v.reason : 'escalate';
    expect(text).toBe(expected);
  });

  it('the tone escalates politely', () => {
    expect([1, 2, 3].map(chaseTone)).toEqual(['polite', 'firm', 'urgent']);
  });
});

describe('planChases (02 §3.3 step 2)', () => {
  const candidate = (
    id: string,
    contact: string | null,
    over: Partial<ChaseRequirement> = {},
    s = shipment(),
  ): ChaseCandidate => ({
    requirement: requirement({ id, shipmentId: s.id, ...over }),
    shipment: s,
    contactKey: contact,
  });

  it('combines a contact’s missing documents into one chase, across shipments', () => {
    const plan = planChases(
      [
        candidate('ci', 'chen@ningbo'),
        candidate('pl', 'chen@ningbo', { docType: 'packing_list' }),
        candidate(
          'co',
          'chen@ningbo',
          { docType: 'certificate_of_origin' },
          shipment({ id: 's2', eta: at('2026-10-28') }),
        ),
      ],
      { lead, clock, now, sentToday: new Map() },
    );
    expect(plan.chases).toHaveLength(1);
    expect(plan.chases[0]!.items.map((i) => i.requirementId)).toEqual(['ci', 'pl', 'co']);
    expect(plan.chases[0]!.neededBy).toEqual(at('2026-10-28'));
  });

  it('never more than two chases a day per contact; the most urgent go first', () => {
    const plan = planChases([candidate('a', 'x@y')], {
      lead,
      clock,
      now,
      sentToday: new Map([['x@y', 2]]),
    });
    expect(plan).toEqual({ chases: [], escalate: [], heldBack: ['a'] });
  });

  it('property: whatever the candidates, no contact passes two chases a day', () => {
    // Deterministic pseudo-random candidates over 4 contacts and 6 shipments.
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let run = 0; run < 200; run++) {
      const sentToday = new Map<string, number>([['c0', rand(3)]]);
      const before = new Map(sentToday);
      const cs = Array.from({ length: 1 + rand(12) }, (_, i) =>
        candidate(
          `r${i}`,
          rand(5) === 0 ? null : `c${rand(4)}`,
          { chaseCount: rand(3) },
          shipment({
            id: `s${rand(6)}`,
            eta: at('2026-10-28', `${String(6 + rand(12)).padStart(2, '0')}:00`),
          }),
        ),
      );
      const plan = planChases(cs, { lead, clock, now, sentToday });
      const perContact = new Map<string, number>();
      for (const c of plan.chases)
        if (c.contactKey) perContact.set(c.contactKey, (perContact.get(c.contactKey) ?? 0) + 1);
      for (const [contact, n] of perContact) {
        expect(n + (before.get(contact) ?? 0)).toBeLessThanOrEqual(CHASE_LIMITS.perContactPerDay);
      }
      // Each requirement is chased, held back or escalated at most once.
      const ids = [
        ...plan.chases.flatMap((c) => c.items.map((i) => i.requirementId)),
        ...plan.heldBack,
        ...plan.escalate,
      ];
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('a party without an address still gets a chase (to add a recipient); escalations are listed', () => {
    const plan = planChases(
      [candidate('a', null), candidate('b', 'x@y', { chaseCount: 3, lastChasedAt: at('2026-10-20') })],
      { lead, clock, now, sentToday: new Map() },
    );
    expect(plan.chases.map((c) => c.contactKey)).toEqual([null]);
    expect(plan.escalate).toEqual(['b']);
  });

  it('the firmest chase number of the group sets the tone', () => {
    const plan = planChases(
      [candidate('a', 'x@y'), candidate('b', 'x@y', { chaseCount: 1, lastChasedAt: at('2026-10-21') })],
      { lead, clock, now, sentToday: new Map() },
    );
    expect(plan.chases[0]!.chaseNumber).toBe(2);
  });
});

describe('missingDocumentsFlag (02 §3.3 step 6)', () => {
  it('blocked within 48 h, attention within the lead time, else ok', () => {
    expect(missingDocumentsFlag([{ dueAt: null }], shipment(), lead, now)).toBe('blocked');
    expect(
      missingDocumentsFlag([{ dueAt: null }], shipment({ eta: at('2026-10-30', '06:00') }), lead, now),
    ).toBe('attention');
    expect(missingDocumentsFlag([{ dueAt: null }], shipment({ eta: at('2026-11-15') }), lead, now)).toBe(
      'ok',
    );
    expect(missingDocumentsFlag([{ dueAt: null }], shipment({ eta: null, etd: null }), lead, now)).toBe('ok');
    expect(missingDocumentsFlag([], shipment(), lead, now)).toBe('ok');
  });
});

describe('chaseSubject', () => {
  it.each<[string, string, string[], string]>([
    [
      'kept as written',
      'KCS-10318: signed commercial invoice needed',
      ['KCS-10318'],
      'KCS-10318: signed commercial invoice needed',
    ],
    [
      'another spelling counts',
      'Invoice for kcs 10318 please',
      ['KCS-10318'],
      'Invoice for kcs 10318 please',
    ],
    [
      'dropped ref goes in front',
      'Signed commercial invoice needed',
      ['KCS-10318'],
      'KCS-10318: Signed commercial invoice needed',
    ],
    ['a longer number is not the ref', 'KCS-103181 invoice', ['KCS-10318'], 'KCS-10318: KCS-103181 invoice'],
    [
      'only the missing ones are added',
      'KCS-10318 and more: documents needed',
      ['KCS-10318', 'KCS-10342'],
      'KCS-10342: KCS-10318 and more: documents needed',
    ],
    ['each ref once', 'Documents needed', ['KCS-10318', 'KCS-10318'], 'KCS-10318: Documents needed'],
    ['an empty subject becomes the refs', '  ', ['KCS-10318', 'KCS-10342'], 'KCS-10318, KCS-10342'],
    [
      'an Arabic subject keeps its text',
      'مطلوب الفاتورة التجارية',
      ['KCS-10318'],
      'KCS-10318: مطلوب الفاتورة التجارية',
    ],
  ])('%s', (_name, subject, refs, expected) => {
    expect(chaseSubject(subject, refs)).toBe(expected);
  });
});

describe('snoozeUntil', () => {
  it('waits until after the promised day, else 24 hours', () => {
    expect(snoozeUntil('2026-10-28', now, TZ)).toEqual(zonedTime('2026-10-29', '00:00', TZ));
    expect(snoozeUntil(null, now, TZ)).toEqual(new Date(now.getTime() + 24 * 3_600_000));
    expect(snoozeUntil('2026-10-01', now, TZ)).toEqual(new Date(now.getTime() + 24 * 3_600_000));
    expect(snoozeUntil('soon', now, TZ)).toEqual(new Date(now.getTime() + 24 * 3_600_000));
  });
});
