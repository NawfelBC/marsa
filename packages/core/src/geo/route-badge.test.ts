import { describe, expect, it } from 'vitest';
import { zonedTime } from '../time';
import type { StoredMilestone } from '../tracking/milestones';
import { nearDay, routeBadge, type RouteBadgeInput } from './route-badge';

const TZ = 'Asia/Dubai';
const now = zonedTime('2026-10-27', '09:46', TZ);
const at = (date: string, time = '12:00') => zonedTime(date, time, TZ);

const milestone = (
  kind: StoredMilestone['kind'],
  when: Date,
  place: [string, string],
  classifier: StoredMilestone['classifier'] = 'actual',
): StoredMilestone => ({
  kind,
  classifier,
  at: when,
  dateOnly: false,
  source: 'carrier_email',
  locationCode: place[0],
  locationName: place[1],
  containerNumber: null,
  vessel: null,
  voyage: null,
  flight: null,
  evidence: { quote: 'x' },
  receivedAt: when,
});

const base: RouteBadgeInput = {
  mode: 'sea_fcl',
  stage: 'in_transit',
  milestones: [],
  readyAt: null,
  etd: null,
  eta: null,
  atd: null,
  ata: null,
  originName: 'Ningbo',
  destinationName: 'Jebel Ali',
  destinationCode: 'AEJEA',
  currentLocation: null,
  now,
  timeZone: TZ,
};

describe('route badge: where the shipment is on its line, and the words either side', () => {
  it('KCS-10318: sailed 12 Oct, arrives Thu 29, placed by the schedule between (never "live")', () => {
    const atd = at('2026-10-12', '18:00');
    const eta = at('2026-10-29', '06:00');
    const b = routeBadge({ ...base, etd: atd, atd, eta });
    expect(b).toMatchObject({ glyph: 'ship', from: 'Sailed 12 Oct', to: 'Arrives Thu 29', booked: true });
    expect(b.progress).toBeCloseTo((now.getTime() - atd.getTime()) / (eta.getTime() - atd.getTime()), 5);
    expect(b.estimated).toBe(true);
    expect(b.title).toMatch(/estimated position$/);
    expect(b.title).not.toMatch(/live/i);
  });

  it('a departure milestone places it even without an ATD on the shipment', () => {
    const dep = milestone('departed', at('2026-10-21', '06:00'), ['CNNGB', 'Ningbo']);
    const b = routeBadge({ ...base, milestones: [dep], etd: at('2026-10-20'), eta: at('2026-10-30') });
    expect(b.from).toBe('Sailed Wed 21');
    expect(b.title).toBe('Departed Ningbo 21 Oct · estimated position');
    expect(b.progress).toBeGreaterThan(0);
  });

  it('KCS-10342: gated in for loading, sails Fri 30, at the start of the line', () => {
    const gateIn = milestone('gate_in', at('2026-10-26', '16:00'), ['AEJEA', 'Jebel Ali']);
    const b = routeBadge({
      ...base,
      stage: 'documents_pending',
      originName: 'Jebel Ali',
      destinationName: 'Mundra',
      destinationCode: 'INMUN',
      milestones: [gateIn],
      etd: at('2026-10-30', '18:00'),
      eta: at('2026-11-04', '08:00'),
    });
    expect(b).toMatchObject({ from: 'Loading', to: 'Sails Fri 30', progress: 0, estimated: false });
  });

  it('booked, nothing reported yet: "Booked"', () => {
    const b = routeBadge({ ...base, stage: 'booked', etd: at('2026-11-05'), eta: at('2026-11-14') });
    expect(b).toMatchObject({ from: 'Booked', to: 'Sails 5 Nov', progress: 0 });
  });

  it('an estimated gate-in is not a fact: still "Booked"', () => {
    const planned = milestone('gate_in', at('2026-10-28'), ['AEJEA', 'Jebel Ali'], 'estimated');
    const b = routeBadge({ ...base, stage: 'booked', milestones: [planned], etd: at('2026-10-30') });
    expect(b.from).toBe('Booked');
  });

  it('KCS-10377: an air quote, ready Thu 29, not booked yet (a dashed line, the plane at the start)', () => {
    const b = routeBadge({
      ...base,
      mode: 'air',
      stage: 'quoted',
      originName: 'Dubai',
      destinationName: 'Frankfurt',
      destinationCode: 'DEFRA',
      readyAt: at('2026-10-29', '09:00'),
    });
    expect(b).toMatchObject({
      glyph: 'plane',
      from: 'Ready Thu 29',
      to: 'Not booked yet',
      booked: false,
      progress: 0,
      estimated: false,
    });
  });

  it('a quote with no ready date', () => {
    expect(routeBadge({ ...base, stage: 'quoted' }).from).toBe('Quoted');
  });

  it('KCS-10291: a truck that left and stands at the Batha border (the place, not an arrival time)', () => {
    const atd = at('2026-10-26', '06:30');
    const b = routeBadge({
      ...base,
      mode: 'road',
      stage: 'customs',
      originName: 'Jebel Ali',
      destinationName: 'Riyadh',
      destinationCode: 'SARUH',
      etd: at('2026-10-26', '06:00'),
      atd,
      eta: at('2026-10-28', '18:00'),
      currentLocation: 'Batha border',
    });
    expect(b).toMatchObject({ glyph: 'truck', from: 'Left Mon 26', to: 'At Batha border' });
    expect(b.progress).toBeGreaterThan(0);
    expect(b.progress).toBeLessThan(1);
  });

  it('a transhipment reported on the way reads "At Salalah"', () => {
    const atd = at('2026-10-14');
    const b = routeBadge({
      ...base,
      atd,
      etd: atd,
      eta: at('2026-11-02'),
      milestones: [
        milestone('departed', atd, ['CNNGB', 'Ningbo']),
        milestone('transhipped', at('2026-10-24'), ['OMSLL', 'Salalah']),
      ],
    });
    expect(b.to).toBe('At Salalah');
  });

  it('arrived at the destination: the end of the line', () => {
    const b = routeBadge({
      ...base,
      stage: 'arrived',
      atd: at('2026-10-10'),
      eta: at('2026-10-26'),
      ata: at('2026-10-26', '07:10'),
    });
    expect(b).toMatchObject({ to: 'Arrived Mon 26', progress: 1, estimated: false });
  });

  it('ETD passed with no departure reported: still at the start, the date said as planned', () => {
    const b = routeBadge({ ...base, stage: 'booked', etd: at('2026-10-17'), eta: at('2026-10-27', '08:00') });
    expect(b).toMatchObject({ progress: 0, estimated: false, from: 'Booked', to: 'Was due to leave 17 Oct' });
  });

  it('in transit with no departure time: the schedule estimate, clamped, says so', () => {
    const b = routeBadge({ ...base, etd: at('2026-10-17'), eta: at('2026-11-06') });
    expect(b.progress).toBeCloseTo((now.getTime() - at('2026-10-17').getTime()) / (20 * 86_400_000), 2);
    expect(b).toMatchObject({ estimated: true, from: 'Under way', to: 'Arrives 6 Nov' });
    expect(b.title).toBe('Estimated from the schedule · no departure reported');
  });

  it('an ETA gone by with no arrival reported reads "Was due", never "Arrives"', () => {
    const atd = at('2026-10-10');
    const b = routeBadge({ ...base, atd, etd: atd, eta: at('2026-10-26') });
    expect(b).toMatchObject({ to: 'Was due Mon 26', progress: 1 });
  });

  it('a stop it has left again is not where it is: departed Salalah after the transhipment', () => {
    const atd = at('2026-10-12');
    const b = routeBadge({
      ...base,
      etd: atd,
      eta: at('2026-11-02'),
      milestones: [
        milestone('departed', atd, ['CNNGB', 'Ningbo']),
        milestone('transhipped', at('2026-10-18'), ['OMSLL', 'Salalah']),
        milestone('departed', at('2026-10-20'), ['OMSLL', 'Salalah']),
      ],
    });
    expect(b).toMatchObject({ from: 'Sailed 12 Oct', to: 'Arrives Mon 2' });
  });

  it('a stage that says arrived is the end of the line, even with no arrival time', () => {
    const b = routeBadge({ ...base, stage: 'delivered', atd: at('2026-10-10'), eta: at('2026-10-20') });
    expect(b).toMatchObject({ progress: 1, to: 'Arrived', estimated: false });
    expect(
      routeBadge({
        ...base,
        stage: 'customs',
        mode: 'road',
        atd: at('2026-10-26'),
        eta: at('2026-10-28'),
        currentLocation: 'Batha border',
      }).to,
    ).toBe('At Batha border');
  });

  it('progress is always between 0 and 1 and departed with no ETA sits at the start', () => {
    const b = routeBadge({ ...base, atd: at('2026-10-20'), etd: at('2026-10-20') });
    expect(b).toMatchObject({ progress: 0, to: 'Arrival not known' });
  });

  it.each([
    ['2026-10-29', 'Thu 29'],
    ['2026-10-21', 'Wed 21'],
    ['2026-10-20', '20 Oct'],
    ['2026-11-02', 'Mon 2'],
    ['2026-11-03', '3 Nov'],
  ])('%s reads %s: by weekday within the week either side of today', (date, words) =>
    expect(nearDay(at(date), now, TZ)).toBe(words),
  );
});
