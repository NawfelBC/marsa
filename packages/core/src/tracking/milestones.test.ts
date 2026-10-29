import { describe, expect, it } from 'vitest';
import {
  AIR_TABLE,
  dedupKey,
  etaShiftHours,
  milestoneTitle,
  parseEventTime,
  preferred,
  ROAD_TABLE,
  SEA_TABLE,
  atPlace,
  shipmentUpdate,
  toMilestone,
  translateStatus,
  zoneOffsetMinutes,
  type SourceEvent,
  type StoredMilestone,
} from './milestones';

const ev = (over: Partial<SourceEvent>): SourceEvent => ({
  source: 'carrier_email',
  status: 'vessel_departed',
  classifier: 'actual',
  time: '2026-10-21T14:00:00Z',
  locationCode: 'CNNGB',
  locationName: 'Ningbo',
  containerNumber: null,
  vessel: 'MSC Aurora',
  voyage: 'FE243W',
  flight: null,
  evidence: { quote: 'Vessel MSC Aurora departed Ningbo on 21 Oct 2026 14:00' },
  ...over,
});

describe('translation tables (one per source)', () => {
  it.each([
    ['carrier_email', 'gate_in', 'gate_in'],
    ['carrier_email', 'loaded', 'loaded'],
    ['carrier_email', 'vessel_departed', 'departed'],
    ['carrier_email', 'transhipment', 'transhipped'],
    ['carrier_email', 'vessel_arrived', 'arrived'],
    ['carrier_email', 'eta_changed', 'arrived'],
    ['carrier_email', 'discharged', 'discharged'],
    ['carrier_email', 'gate_out', 'gate_out'],
    ['carrier_email', 'empty_returned', 'empty_returned'],
    ['carrier_email', 'other', null],
    ['carrier_email', 'not-a-status', null],
    ['airline_email', 'BKD', 'booked'],
    ['airline_email', 'RCS', 'gate_in'],
    ['airline_email', 'dep', 'departed'],
    ['airline_email', 'ARR', 'arrived'],
    ['airline_email', 'RCF', 'arrived'],
    ['airline_email', 'NFD', 'released'],
    ['airline_email', 'DLV', 'delivered'],
    ['airline_email', 'MAN', null],
    ['road_email', 'dispatched', 'departed'],
    ['road_email', 'border_crossed', null],
    ['road_email', 'delivered', 'delivered'],
    ['arrival_notice', 'arrived', 'arrived'],
    ['delivery_order', 'released', 'released'],
    ['delivery_order', 'arrived', null],
  ] as const)('%s %s → %s', (source, status, kind) => {
    expect(translateStatus(source, status)).toBe(kind);
  });

  it('every source status has an entry', () => {
    expect(Object.keys(SEA_TABLE)).toHaveLength(12);
    expect(Object.keys(AIR_TABLE)).toHaveLength(10);
    expect(Object.keys(ROAD_TABLE)).toHaveLength(6);
  });
});

describe('email to event', () => {
  it('a carrier departure becomes an actual departure with its evidence', () => {
    expect(toMilestone(ev({}))).toMatchObject({
      kind: 'departed',
      classifier: 'actual',
      at: new Date('2026-10-21T14:00:00Z'),
      dateOnly: false,
      locationCode: 'CNNGB',
      vessel: 'MSC Aurora',
      evidence: { quote: expect.stringContaining('departed Ningbo') },
    });
  });

  it('an ETA change is an estimate whatever the model said; a date-only time is marked', () => {
    const m = toMilestone(
      ev({ status: 'eta_changed', time: '2026-10-29', classifier: 'actual', locationCode: 'aejea' }),
    );
    expect(m).toMatchObject({
      kind: 'arrived',
      classifier: 'estimated',
      dateOnly: true,
      locationCode: 'AEJEA',
    });
  });

  it('a time without a zone is read in the tenant zone (Dubai, +4)', () => {
    expect(parseEventTime('2026-10-27T09:40', 240)?.at.toISOString()).toBe('2026-10-27T05:40:00.000Z');
    expect(parseEventTime('2026-10-27T09:40+04:00', 0)?.at.toISOString()).toBe('2026-10-27T05:40:00.000Z');
    expect(parseEventTime('2026-10-27 09:40', 240)?.at.toISOString()).toBe('2026-10-27T05:40:00.000Z');
  });

  it('refuses what is not a milestone or not a date, instead of guessing', () => {
    expect(toMilestone(ev({ status: 'other' }))).toBeNull();
    expect(toMilestone(ev({ time: 'next Tuesday' }))).toBeNull();
    expect(toMilestone(ev({ time: '2026-13-40' }))).toBeNull();
    expect(parseEventTime('29/10/2026', 0)).toBeNull();
  });

  it('normalises container and flight numbers', () => {
    expect(
      toMilestone(
        ev({ source: 'airline_email', status: 'DEP', containerNumber: 'mscu 661208-3', flight: 'ek 9 1 2' }),
      ),
    ).toMatchObject({ containerNumber: 'MSCU6612083', flight: 'EK912' });
  });
});

describe('duplicates and conflicts', () => {
  const m = toMilestone(ev({}))!;
  it('the same event reported twice has one key; a different hour, estimate or container does not', () => {
    const again = toMilestone(ev({ time: '2026-10-21T14:35:00Z', evidence: { quote: 'other email' } }))!;
    expect(dedupKey('s1', again)).toBe(dedupKey('s1', m));
    expect(dedupKey('s1', toMilestone(ev({ time: '2026-10-21T16:00:00Z' }))!)).not.toBe(dedupKey('s1', m));
    expect(dedupKey('s1', toMilestone(ev({ classifier: 'estimated' }))!)).not.toBe(dedupKey('s1', m));
    expect(dedupKey('s1', toMilestone(ev({ containerNumber: 'MSCU6612083' }))!)).not.toBe(dedupKey('s1', m));
    expect(dedupKey('s2', m)).not.toBe(dedupKey('s1', m));
  });

  it('a document wins over an email, then the newer report', () => {
    const email = { source: 'carrier_email' as const, receivedAt: new Date('2026-10-26T10:00:00Z') };
    const newerEmail = { source: 'carrier_email' as const, receivedAt: new Date('2026-10-27T10:00:00Z') };
    const notice = { source: 'arrival_notice' as const, receivedAt: new Date('2026-10-25T10:00:00Z') };
    expect(preferred([email, notice, newerEmail])).toBe(notice);
    expect(preferred([email, newerEmail])).toBe(newerEmail);
    expect(preferred([])).toBeNull();
  });
});

const stored = (over: Partial<SourceEvent>, receivedAt: string): StoredMilestone => ({
  ...toMilestone(ev(over))!,
  receivedAt: new Date(receivedAt),
});

describe('shipment dates and stage from milestones', () => {
  const route = { originCode: 'CNNGB', destinationCode: 'AEJEA' };
  const current = {
    stage: 'documents_pending' as const,
    etd: null,
    eta: new Date('2026-10-28T12:00:00Z'),
    atd: null,
    ata: null,
  };

  it('a departure sets ATD and moves the shipment into transit', () => {
    expect(shipmentUpdate(current, [stored({}, '2026-10-21T15:00:00Z')], route)).toEqual({
      atd: new Date('2026-10-21T14:00:00Z'),
      stage: 'in_transit',
    });
  });

  it('the newest estimate moves the ETA; an actual arrival sets ATA and stops estimating', () => {
    const est1 = stored(
      { status: 'eta_changed', time: '2026-10-29', locationCode: 'AEJEA' },
      '2026-10-24T08:00:00Z',
    );
    const est2 = stored(
      { status: 'eta_changed', time: '2026-10-30', locationCode: 'AEJEA' },
      '2026-10-26T08:00:00Z',
    );
    expect(shipmentUpdate({ ...current, stage: 'in_transit' }, [est1, est2], route)).toEqual({
      eta: new Date('2026-10-30T12:00:00Z'),
    });
    const arrived = stored(
      { status: 'vessel_arrived', time: '2026-10-29T05:40:00Z', locationCode: 'AEJEA' },
      '2026-10-29T06:00:00Z',
    );
    expect(shipmentUpdate({ ...current, stage: 'in_transit' }, [est1, est2, arrived], route)).toEqual({
      ata: new Date('2026-10-29T05:40:00Z'),
      stage: 'arrived',
    });
  });

  it('never moves the stage back, never past customs on an arrival, never out of closed', () => {
    const departed = stored({}, '2026-10-21T15:00:00Z');
    expect(shipmentUpdate({ ...current, stage: 'arrived' }, [departed], route).stage).toBeUndefined();
    const arrived = stored({ status: 'vessel_arrived', locationCode: 'AEJEA' }, '2026-10-29T06:00:00Z');
    expect(shipmentUpdate({ ...current, stage: 'customs' }, [arrived], route).stage).toBeUndefined();
    expect(shipmentUpdate({ ...current, stage: 'closed' }, [arrived], route).stage).toBeUndefined();
    const delivered = stored({ status: 'empty_returned', locationCode: 'AEJEA' }, '2026-11-02T06:00:00Z');
    expect(shipmentUpdate({ ...current, stage: 'customs' }, [delivered], route).stage).toBe('delivered');
  });

  it('a departure from a transhipment port is not the ATD', () => {
    const via = stored({ locationCode: 'SGSIN', locationName: 'Singapore' }, '2026-10-24T15:00:00Z');
    expect(shipmentUpdate(current, [via], route).atd).toBeUndefined();
  });

  it('a discharge at a transhipment port neither arrives the shipment nor counts as arrival (B181)', () => {
    const colombo = stored(
      { status: 'discharged', time: '2026-10-25T08:00:00Z', locationCode: 'LKCMB', locationName: 'Colombo' },
      '2026-10-25T09:00:00Z',
    );
    expect(shipmentUpdate({ ...current, stage: 'in_transit' }, [colombo], route)).toEqual({});
    // Named but not coded: the name decides; named nowhere: it counts.
    const byName = stored(
      {
        status: 'discharged',
        time: '2026-10-29T08:00:00Z',
        locationCode: null,
        locationName: 'Jebel Ali port',
      },
      '2026-10-29T09:00:00Z',
    );
    const destination = { ...route, destinationName: 'Jebel Ali' };
    expect(shipmentUpdate({ ...current, stage: 'in_transit' }, [byName], destination).stage).toBe('arrived');
    const nowhere = stored(
      { status: 'discharged', time: '2026-10-29T08:00:00Z', locationCode: null, locationName: null },
      '2026-10-29T09:00:00Z',
    );
    expect(shipmentUpdate({ ...current, stage: 'in_transit' }, [nowhere], destination).stage).toBe('arrived');
  });

  it('two reports of the same arrival: the arrival notice wins over an earlier email (§6.1)', () => {
    const email = stored(
      { status: 'vessel_arrived', time: '2026-10-26T05:00:00Z', locationCode: 'AEJEA' },
      '2026-10-26T06:00:00Z',
    );
    const notice = stored(
      { source: 'arrival_notice', status: 'arrived', time: '2026-10-27T05:00:00Z', locationCode: 'AEJEA' },
      '2026-10-27T06:00:00Z',
    );
    expect(shipmentUpdate({ ...current, stage: 'in_transit' }, [email, notice], route).ata).toEqual(
      new Date('2026-10-27T05:00:00Z'),
    );
  });

  it('atPlace: a different code never matches; a name decides without one', () => {
    const jea = { code: 'AEJEA', name: 'Jebel Ali' };
    expect(atPlace({ locationCode: 'AEJEA', locationName: null }, jea)).toBe(true);
    expect(atPlace({ locationCode: 'LKCMB', locationName: 'Jebel Ali' }, jea)).toBe(false);
    expect(atPlace({ locationCode: null, locationName: 'JEBEL ALI, AE' }, jea)).toBe(true);
    expect(atPlace({ locationCode: null, locationName: 'Salalah' }, jea)).toBe(false);
    expect(atPlace({ locationCode: null, locationName: null }, jea)).toBe(true);
  });

  it('ETA shift in hours', () => {
    expect(etaShiftHours(new Date('2026-10-29T12:00:00Z'), new Date('2026-10-30T18:00:00Z'))).toBe(30);
    expect(etaShiftHours(null, new Date())).toBeNull();
  });

  it('timeline words', () => {
    expect(
      milestoneTitle({
        kind: 'departed',
        classifier: 'actual',
        locationName: 'Ningbo',
        locationCode: 'CNNGB',
      }),
    ).toBe('Departed Ningbo');
    expect(
      milestoneTitle({ kind: 'arrived', classifier: 'estimated', locationName: null, locationCode: 'AEJEA' }),
    ).toBe('Arrives AEJEA');
  });
});

describe('zone offset', () => {
  it.each([
    ['Asia/Dubai', 240],
    ['UTC', 0],
    ['Asia/Kolkata', 330],
  ])('%s → %i', (zone, minutes) => {
    expect(zoneOffsetMinutes(new Date('2026-10-27T05:46:30Z'), zone)).toBe(minutes);
  });
});

describe('milestone words and keys in their less common forms', () => {
  it('titles for estimates, expected events and a place-less report', () => {
    const base = { locationCode: null, locationName: 'Jebel Ali' };
    expect(milestoneTitle({ ...base, kind: 'arrived', classifier: 'estimated' })).toBe('Arrives Jebel Ali');
    expect(milestoneTitle({ ...base, kind: 'departed', classifier: 'estimated' })).toMatch(/^Departs /);
    expect(milestoneTitle({ ...base, kind: 'discharged', classifier: 'estimated' })).toMatch(
      /\(expected\) Jebel Ali$/,
    );
    expect(
      milestoneTitle({ kind: 'delivered', classifier: 'actual', locationCode: null, locationName: null }),
    ).not.toMatch(/ $/);
  });

  it('dedup by name without a code, by day for a date, and with no place at all', () => {
    const m = {
      kind: 'arrived' as const,
      classifier: 'actual' as const,
      at: new Date('2026-10-27T12:00:00Z'),
      dateOnly: true,
      containerNumber: null,
      locationCode: null,
      locationName: 'Jebel Ali',
    };
    expect(dedupKey('s', m)).toBe('s|-|arrived|actual|JEBEL ALI|2026-10-27');
    expect(dedupKey('s', { ...m, locationName: null })).toBe('s|-|arrived|actual|-|2026-10-27');
  });

  it('status tables per source; unknown statuses and unreadable times are not milestones', () => {
    expect(translateStatus('road_email', 'nonsense')).toBeNull();
    expect(translateStatus('delivery_order', 'released')).toBe('released');
    expect(translateStatus('delivery_order', 'other')).toBeNull();
    expect(translateStatus('arrival_notice', 'departed')).toBeNull();
    expect(toMilestone(ev({ status: 'nonsense' }))).toBeNull();
    expect(toMilestone(ev({ time: 'next week' }))).toBeNull();
    expect(toMilestone(ev({ time: '2026-13-45' }))).toBeNull();
  });
});
